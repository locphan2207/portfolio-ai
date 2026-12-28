import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  createFirebaseTokenVerifier,
  requireOwnerAuth,
  type TokenVerifier,
} from './auth.js';
import {
  ChatService,
  ChatServiceError,
  VertexModelClient,
  type ModelClient,
} from './chat.js';
import { loadConfig, type AppConfig } from './config.js';
import {
  buildDailyMetricsReport,
  DailyDigestService,
  GmailSmtpMailer,
  type DigestMailer,
} from './digest.js';
import {
  ChatRateLimiter,
  extractClientIp,
  isSameOriginRequest,
} from './rate-limit.js';
import {
  DATE_KEY_REGEX,
  DisabledSessionStore,
  FirestoreSessionStore,
  formatDateKey,
  UUID_V4_REGEX,
  type AdminSessionFilter,
  type SessionStore,
} from './store.js';

export interface CreateAppOptions {
  config?: AppConfig;
  modelClient?: ModelClient;
  store?: SessionStore;
  digestMailer?: DigestMailer;
  rateLimiter?: ChatRateLimiter;
  verifyToken?: TokenVerifier;
  systemInstruction?: string;
}

const PatchSessionSchema = z.object({
  read: z.boolean(),
});

function hasValidCronSecret(req: Request, expectedSecret: string | null): boolean {
  if (!expectedSecret) return false;
  const authHeader = req.get('authorization') ?? '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const headerSecret = (req.get('x-cron-secret') ?? '').trim();
  const provided = bearer || headerSecret;
  if (!provided) return false;

  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedSecret, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const CANONICAL_HOST = 'loc-phan.com';
const WWW_HOST = `www.${CANONICAL_HOST}`;

const ROOT_VERSIONED_ASSETS = [
  'styles.css',
  'sound-engine.js',
  'dots-engine.js',
  'chat-client.js',
] as const;

const NO_CACHE_EXTENSIONS = new Set(['.html', '.css', '.js']);

function buildVersionedIndexHtml(publicDir: string): string | null {
  const indexPath = path.join(publicDir, 'index.html');
  let html: string;
  try {
    html = fs.readFileSync(indexPath, 'utf8');
  } catch {
    return null;
  }

  for (const asset of ROOT_VERSIONED_ASSETS) {
    const assetPath = path.join(publicDir, asset);
    try {
      const content = fs.readFileSync(assetPath);
      const hash = crypto.createHash('sha256').update(content).digest('hex').slice(0, 8);
      const escapedAsset = asset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      html = html.replace(
        new RegExp(`(["'])/${escapedAsset}\\1`, 'g'),
        `$1/${asset}?v=${hash}$1`,
      );
    } catch {
      // Minimal test fixtures may omit root assets; leave reference untouched.
    }
  }

  return html;
}

const ROOT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const STATIC_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const ADMIN_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://www.gstatic.com https://apis.google.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://apis.google.com https://*.firebaseapp.com",
  "frame-src https://*.firebaseapp.com https://accounts.google.com https://apis.google.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function getContentSecurityPolicy(rawPath: string): string {
  const reqPath = rawPath.toLowerCase();
  if (reqPath === '/admin' || reqPath === '/admin/' || reqPath === '/admin.html') {
    return ADMIN_CSP;
  }
  if (reqPath === '/static' || reqPath.startsWith('/static/')) {
    return STATIC_CSP;
  }
  return ROOT_CSP;
}

function getRequestHostname(req: Request): string {
  const xfh = req.headers['x-forwarded-host'];
  const rawXfh = Array.isArray(xfh) ? xfh[0] : xfh;
  const rawHeader = rawXfh?.trim() ? rawXfh : req.headers.host || '';
  const firstHost = rawHeader.split(',')[0]?.trim().toLowerCase() ?? '';
  return firstHost.replace(/:\d+$/, '');
}

export function createApp(options: CreateAppOptions = {}): Express {
  const config = options.config ?? loadConfig();
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', true);

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', getContentSecurityPolicy(req.path));
    next();
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      (req.method === 'GET' || req.method === 'HEAD') &&
      req.path !== '/api/health' &&
      getRequestHostname(req) === WWW_HOST
    ) {
      const targetPath = req.originalUrl.startsWith('/') ? req.originalUrl : `/${req.originalUrl}`;
      res.redirect(301, `https://${CANONICAL_HOST}${targetPath}`);
      return;
    }
    next();
  });

  app.use(express.json({ limit: '48kb' }));

  const store: SessionStore =
    options.store ??
    (config.projectId
      ? new FirestoreSessionStore(config.projectId, config.firestoreDatabaseId)
      : new DisabledSessionStore());

  const modelClient: ModelClient = options.modelClient ?? new VertexModelClient(config);
  const digestMailer: DigestMailer =
    options.digestMailer ?? new GmailSmtpMailer(config.gmailUser, config.gmailAppPassword);
  const digestService = new DailyDigestService(store, digestMailer);
  const rateLimiter =
    options.rateLimiter ?? new ChatRateLimiter({ dailyLimit: config.dailyChatLimit });
  const chatService = new ChatService(config, modelClient, store, options.systemInstruction);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      aiConfigured: modelClient.configured,
      storeConfigured: store.enabled,
      digestConfigured: digestMailer.configured && Boolean(config.cronSecret),
    });
  });

  app.get('/api/public-config', (_req: Request, res: Response) => {
    if (!config.firebaseWebConfig) {
      res.json({ configured: false });
      return;
    }
    const { apiKey, authDomain, projectId, appId } = config.firebaseWebConfig;
    res.json({
      configured: true,
      firebase: { apiKey, authDomain, projectId, appId },
    });
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: 'Cross-origin chat requests are not allowed.' });
      return;
    }

    const limitResult = rateLimiter.checkAndRecord(extractClientIp(req));
    if (!limitResult.allowed) {
      if (limitResult.retryAfterSeconds) {
        res.setHeader('Retry-After', String(limitResult.retryAfterSeconds));
      }
      if (limitResult.reason === 'daily_cap') {
        res.status(503).json({
          error:
            "Today's chat budget has been reached. You can still reach Loc directly at locphan2207@gmail.com.",
        });
        return;
      }
      res.status(429).json({
        error: 'Too many messages right now — please wait a moment and try again.',
      });
      return;
    }

    try {
      const result = await chatService.handleChat(req.body);
      res.json(result);
    } catch (err) {
      if (err instanceof ChatServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error('Chat endpoint error:', err);
      res.status(502).json({
        error:
          "Something went wrong reaching the AI right now. Please try again or email Loc at locphan2207@gmail.com.",
      });
    }
  });

  app.post('/api/note', async (req: Request, res: Response) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: 'Cross-origin note requests are not allowed.' });
      return;
    }

    const limitResult = rateLimiter.checkAndRecord(extractClientIp(req));
    if (!limitResult.allowed) {
      if (limitResult.retryAfterSeconds) {
        res.setHeader('Retry-After', String(limitResult.retryAfterSeconds));
      }
      if (limitResult.reason === 'daily_cap') {
        res.status(503).json({
          error:
            "Today's inbox limit has been reached. You can still reach Loc directly at locphan2207@gmail.com.",
        });
        return;
      }
      res.status(429).json({
        error: 'Too many messages right now — please wait a moment and try again.',
      });
      return;
    }

    try {
      const result = await chatService.handleNote(req.body);
      res.json(result);
    } catch (err) {
      if (err instanceof ChatServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error('Note endpoint error:', err);
      res.status(502).json({
        error:
          'Could not save your note right now. Please try again or email Loc at locphan2207@gmail.com.',
      });
    }
  });

  const verifyToken: TokenVerifier =
    options.verifyToken ??
    (config.projectId
      ? createFirebaseTokenVerifier(config.projectId)
      : async () => {
          throw new Error('Firebase Auth is not configured.');
        });

  const ownerAuth = requireOwnerAuth({
    adminEmail: config.adminEmail,
    verifyToken,
  });

  app.get('/api/admin/sessions', ownerAuth, async (req: Request, res: Response) => {
    if (!store.enabled) {
      res.status(503).json({ error: 'Session store is not configured yet.' });
      return;
    }

    const rawSentiment =
      req.query.kind === 'notes'
        ? 'notes'
        : typeof req.query.sentiment === 'string'
          ? req.query.sentiment
          : 'all';
    const validSentiments = new Set(['all', 'positive', 'negative', 'mixed', 'notes']);
    const sentiment = validSentiments.has(rawSentiment)
      ? (rawSentiment as AdminSessionFilter)
      : 'all';
    const unreadOnly = req.query.unreadOnly === 'true' || req.query.unreadOnly === '1';

    try {
      const sessions = await store.listSessions({ sentiment, unreadOnly, limit: 50 });
      res.json({ sessions });
    } catch (err) {
      console.error('Admin list sessions error:', err);
      res.status(500).json({ error: 'Failed to load saved sessions.' });
    }
  });

  app.patch('/api/admin/sessions/:sessionId', ownerAuth, async (req: Request, res: Response) => {
    if (!store.enabled) {
      res.status(503).json({ error: 'Session store is not configured yet.' });
      return;
    }

    const sessionId = req.params.sessionId ?? '';
    if (!UUID_V4_REGEX.test(sessionId)) {
      res.status(400).json({ error: 'Invalid sessionId.' });
      return;
    }

    const parsed = PatchSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Body must include boolean "read".' });
      return;
    }

    try {
      const updated = await store.updateReadStatus(sessionId, parsed.data.read);
      if (!updated) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      res.json({ ok: true, sessionId, read: parsed.data.read });
    } catch (err) {
      console.error('Admin update session error:', err);
      res.status(500).json({ error: 'Failed to update session.' });
    }
  });

  app.delete('/api/admin/sessions/:sessionId', ownerAuth, async (req: Request, res: Response) => {
    if (!store.enabled) {
      res.status(503).json({ error: 'Session store is not configured yet.' });
      return;
    }

    const sessionId = req.params.sessionId ?? '';
    if (!UUID_V4_REGEX.test(sessionId)) {
      res.status(400).json({ error: 'Invalid sessionId.' });
      return;
    }

    try {
      const deleted = await store.deleteSession(sessionId);
      if (!deleted) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      res.json({ ok: true, sessionId });
    } catch (err) {
      console.error('Admin delete session error:', err);
      res.status(500).json({ error: 'Failed to delete session.' });
    }
  });

  app.get('/api/admin/metrics', ownerAuth, async (req: Request, res: Response) => {
    if (!store.enabled) {
      res.status(503).json({ error: 'Session store is not configured yet.' });
      return;
    }

    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const dateKey = rawDate || formatDateKey(new Date(), config.digestTimeZone);
    if (!DATE_KEY_REGEX.test(dateKey)) {
      res.status(400).json({ error: 'Invalid date format (expected YYYY-MM-DD).' });
      return;
    }

    try {
      const [sessions, digestRecord] = await Promise.all([
        store.listSessionSummariesByDate(dateKey),
        store.getDailyDigest(dateKey),
      ]);
      const report = buildDailyMetricsReport(dateKey, sessions, config.digestTimeZone);
      res.json({
        report,
        digestSentAt: digestRecord?.sentAt ?? null,
      });
    } catch (err) {
      console.error('Admin metrics error:', err);
      res.status(500).json({ error: 'Failed to load daily metrics.' });
    }
  });

  app.post('/api/cron/daily-digest', async (req: Request, res: Response) => {
    if (!config.cronSecret) {
      res.status(503).json({ error: 'Daily digest cron secret is not configured.' });
      return;
    }
    if (!hasValidCronSecret(req, config.cronSecret)) {
      res.status(401).json({ error: 'Unauthorized cron request.' });
      return;
    }
    if (!store.enabled) {
      res.status(503).json({ error: 'Session store is not configured yet.' });
      return;
    }
    if (!digestMailer.configured) {
      res.status(503).json({ error: 'Gmail SMTP mailer is not configured yet.' });
      return;
    }

    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const dateKey = rawDate || formatDateKey(new Date(), config.digestTimeZone);
    if (!DATE_KEY_REGEX.test(dateKey)) {
      res.status(400).json({ error: 'Invalid date format (expected YYYY-MM-DD).' });
      return;
    }
    const force = req.query.force === 'true' || req.query.force === '1';

    try {
      const result = await digestService.runDailyDigest({
        dateKey,
        timeZone: config.digestTimeZone,
        recipient: config.digestRecipient,
        force,
      });
      res.json(result);
    } catch (err) {
      console.error('Daily digest error:', err);
      res.status(500).json({ error: 'Failed to run daily digest.' });
    }
  });

  const publicDir = path.join(config.rootDir, 'public');
  const versionedIndexHtml = buildVersionedIndexHtml(publicDir);
  if (versionedIndexHtml !== null) {
    const sendVersionedIndex = (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.type('html').send(versionedIndexHtml);
    };
    app.get(['/', '/index.html'], sendVersionedIndex);
  }

  app.get('/admin', (_req: Request, res: Response) => {
    res.sendFile(path.join(publicDir, 'admin.html'));
  });

  app.get('/static', (req: Request, res: Response, next: NextFunction) => {
    if (req.path !== '/static') {
      next();
      return;
    }
    const queryIndex = req.originalUrl.indexOf('?');
    const search = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : '';
    res.redirect(301, `/static/${search}`);
  });

  app.get(['/portfolio', '/portfolio/'], (req: Request, res: Response, next: NextFunction) => {
    if (req.path !== '/portfolio' && req.path !== '/portfolio/') {
      next();
      return;
    }
    const queryIndex = req.originalUrl.indexOf('?');
    const search = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : '';
    res.redirect(301, `/static/${search}`);
  });

  app.use(
    express.static(publicDir, {
      extensions: ['html'],
      redirect: false,
      setHeaders: (res, filePath) => {
        const ext = path.extname(filePath).toLowerCase();
        if (NO_CACHE_EXTENSIONS.has(ext)) {
          res.setHeader('Cache-Control', 'no-cache');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      },
    }),
  );

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && err.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload is too large (max 48 KB).' });
      return;
    }
    if (err instanceof SyntaxError) {
      res.status(400).json({ error: 'Malformed JSON body.' });
      return;
    }
    next(err);
  });

  return app;
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const config = loadConfig();
  const app = createApp({ config });
  app.listen(config.port, config.host, () => {
    console.log(`portfolio-ai listening at http://localhost:${config.port}`);
  });
}
