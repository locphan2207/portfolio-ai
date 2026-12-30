import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
  firestoreDatabaseId?: string;
}

export interface AppConfig {
  port: number;
  host: string;
  isCloudRun: boolean;
  projectId: string | null;
  location: string;
  geminiModel: string;
  firestoreDatabaseId: string;
  adminEmail: string;
  dailyChatLimit: number;
  sessionHmacSecret: string;
  digestTimeZone: string;
  digestRecipient: string;
  gmailUser: string | null;
  gmailAppPassword: string | null;
  cronSecret: string | null;
  firebaseWebConfig: FirebaseWebConfig | null;
  rootDir: string;
}

const VERIFIED_CARD_URL_PREFIXES = [
  'https://loc-phan.com',
  'https://www.loc-phan.com',
  'https://aurelian.cloud.run',
  'https://meridianstock.app',
  'https://kanjicard.app',
  'https://vitrine.cloud.run',
  'https://locphan2207.github.io/Data-block',
  'https://github.com/locphan2207',
  'https://linkedin.com/in/tanloc-phan',
  'https://www.linkedin.com/in/tanloc-phan',
  'mailto:locphan2207@gmail.com',
] as const;

export function sanitizeCardUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed === 'mailto:locphan2207@gmail.com') {
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  const normalized = parsed.toString().replace(/\/+$/, '');
  const allowed = VERIFIED_CARD_URL_PREFIXES.some((prefix) => {
    const cleanPrefix = prefix.replace(/\/+$/, '');
    return normalized === cleanPrefix || normalized.startsWith(`${cleanPrefix}/`);
  });

  return allowed ? parsed.toString() : null;
}

export function loadFirebaseWebConfig(rootDir: string): FirebaseWebConfig | null {
  const filePath = path.join(rootDir, 'firebase-applet-config.json');
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<FirebaseWebConfig>;
    if (!parsed.apiKey || !parsed.authDomain || !parsed.projectId || !parsed.appId) {
      return null;
    }
    return {
      apiKey: parsed.apiKey,
      authDomain: parsed.authDomain,
      projectId: parsed.projectId,
      storageBucket: parsed.storageBucket,
      messagingSenderId: parsed.messagingSenderId,
      appId: parsed.appId,
      firestoreDatabaseId: parsed.firestoreDatabaseId,
    };
  } catch {
    return null;
  }
}

export const MIN_SESSION_HMAC_SECRET_LENGTH = 16;

export function loadConfig(rootDir = process.cwd()): AppConfig {
  const firebaseWebConfig = loadFirebaseWebConfig(rootDir);
  const isCloudRun = Boolean(process.env.K_SERVICE);
  const port = Number.parseInt(process.env.PORT ?? '8080', 10) || 8080;
  const host = isCloudRun ? '0.0.0.0' : '127.0.0.1';
  const projectId =
    process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
    process.env.GCLOUD_PROJECT?.trim() ||
    firebaseWebConfig?.projectId ||
    null;
  const location = process.env.GOOGLE_CLOUD_LOCATION?.trim() || 'global';
  const geminiModel = process.env.GEMINI_MODEL?.trim() || '';
  const firestoreDatabaseId =
    process.env.FIRESTORE_DATABASE_ID?.trim() ||
    firebaseWebConfig?.firestoreDatabaseId ||
    'portfolio-ai-db';
  const adminEmail = (process.env.ADMIN_EMAIL?.trim() || 'locphan2207@gmail.com').toLowerCase();
  const dailyChatLimit = Math.max(
    1,
    Number.parseInt(process.env.DAILY_CHAT_LIMIT ?? '1000', 10) || 1000,
  );
  const rawSessionHmacSecret = process.env.SESSION_HMAC_SECRET?.trim() || '';
  if (isCloudRun && rawSessionHmacSecret.length < MIN_SESSION_HMAC_SECRET_LENGTH) {
    throw new Error(
      `SESSION_HMAC_SECRET must be set to at least ${MIN_SESSION_HMAC_SECRET_LENGTH} characters on Cloud Run.`,
    );
  }
  // Local dev/test fallback only; Cloud Run fails fast above.
  const sessionHmacSecret =
    rawSessionHmacSecret ||
    crypto.createHash('sha256').update(`${projectId ?? 'local'}:portfolio-ai-session-key`).digest('hex');
  const digestTimeZone = process.env.DIGEST_TIMEZONE?.trim() || 'America/Los_Angeles';
  const digestRecipient = (process.env.DIGEST_RECIPIENT?.trim() || adminEmail).toLowerCase();
  const gmailAppPassword = process.env.GMAIL_APP_PASSWORD?.trim() || null;
  const gmailUser =
    process.env.GMAIL_USER?.trim() || (gmailAppPassword ? adminEmail : null);
  const cronSecret = process.env.CRON_SECRET?.trim() || null;

  return {
    port,
    host,
    isCloudRun,
    projectId,
    location,
    geminiModel,
    firestoreDatabaseId,
    adminEmail,
    dailyChatLimit,
    sessionHmacSecret,
    digestTimeZone,
    digestRecipient,
    gmailUser,
    gmailAppPassword,
    cronSecret,
    firebaseWebConfig,
    rootDir,
  };
}
