import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../server/index.js';
import { sanitizeCardUrl, type AppConfig } from '../server/config.js';
import { ChatRateLimiter } from '../server/rate-limit.js';
import {
  MAX_FOLLOW_UP_CHARS,
  sanitizeFollowUps,
  sanitizeModelOutput,
  type ModelClient,
  type ModelTurnOutput,
} from '../server/chat.js';
import {
  computePrimarySentiment,
  isSubstantiveSentiment,
  type ListSessionsQuery,
  type SaveTurnInput,
  type SessionStore,
  type StoredSession,
} from '../server/store.js';

class MockSessionStore implements SessionStore {
  readonly enabled = true;
  readonly docs = new Map<string, StoredSession>();

  async hasSession(sessionId: string): Promise<boolean> {
    return this.docs.has(sessionId);
  }

  async saveTurnIfFlagged(input: SaveTurnInput): Promise<{ saved: boolean; capped: boolean }> {
    const existing = this.docs.get(input.sessionId) ?? null;
    const substantive = isSubstantiveSentiment(input.sentiment, input.userMessage);
    if (!existing && !substantive) return { saved: false, capped: false };

    const nowIso = input.nowIso ?? new Date().toISOString();
    const sentiments = existing ? [...existing.sentiments] : [];
    if (isSubstantiveSentiment(input.sentiment, input.userMessage)) {
      sentiments.push(input.sentiment);
    }
    const messages = existing ? [...existing.messages] : [];
    if (messages.length + 2 > 20) return { saved: true, capped: true };
    messages.push(
      { role: 'user', content: input.userMessage, sentiment: input.sentiment, ts: nowIso },
      { role: 'assistant', content: input.assistantReply, emotion: input.emotion, ts: nowIso },
    );
    const resolvedSentiments = sentiments.length > 0 ? sentiments : (['positive'] as const);
    this.docs.set(input.sessionId, {
      sessionId: input.sessionId,
      character: existing?.character ?? input.character,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      sentiments: [...resolvedSentiments],
      primarySentiment: computePrimarySentiment([...resolvedSentiments]),
      summary: input.summary,
      messageCount: messages.length,
      messages,
      read: existing?.read ?? false,
    });
    return { saved: true, capped: false };
  }

  async listSessions(query: ListSessionsQuery = {}): Promise<StoredSession[]> {
    return [...this.docs.values()].filter((s) => {
      if (query.unreadOnly && s.read) return false;
      if (query.sentiment && query.sentiment !== 'all' && s.primarySentiment !== query.sentiment) {
        return false;
      }
      return true;
    });
  }

  async updateReadStatus(sessionId: string, read: boolean): Promise<boolean> {
    const doc = this.docs.get(sessionId);
    if (!doc) return false;
    doc.read = read;
    return true;
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    return this.docs.delete(sessionId);
  }
}

function makeTestConfig(): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    isCloudRun: false,
    projectId: 'test-project',
    location: 'global',
    geminiModel: 'test-model',
    firestoreDatabaseId: 'portfolio-ai-db',
    adminEmail: 'locphan2207@gmail.com',
    dailyChatLimit: 1000,
    sessionHmacSecret: 'test-hmac-secret',
    firebaseWebConfig: null,
    rootDir: process.cwd(),
  };
}

test('sanitizeCardUrl only allows verified profile URLs including loc-phan.com', () => {
  assert.equal(sanitizeCardUrl('https://loc-phan.com'), 'https://loc-phan.com/');
  assert.equal(sanitizeCardUrl('https://www.loc-phan.com'), 'https://www.loc-phan.com/');
  assert.equal(sanitizeCardUrl('https://meridianstock.app'), 'https://meridianstock.app/');
  assert.equal(sanitizeCardUrl('https://kanjicard.app'), 'https://kanjicard.app/');
  assert.equal(
    sanitizeCardUrl('https://github.com/locphan2207/track-covid19'),
    'https://github.com/locphan2207/track-covid19',
  );
  assert.equal(sanitizeCardUrl('mailto:locphan2207@gmail.com'), 'mailto:locphan2207@gmail.com');
  assert.equal(sanitizeCardUrl('https://evil.example/phish'), null);
  assert.equal(sanitizeCardUrl('https://evil-loc-phan.com'), null);
  assert.equal(sanitizeCardUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeCardUrl('http://meridianstock.app'), null);
});

test('sanitizeFollowUps strips control chars, clamps length, deduplicates, and limits to 3 items', () => {
  const longQuestion = 'How did Loc design the zero-downtime distributed SQL database migration across ten teams?';
  const result = sanitizeFollowUps([
    '  How is Meridian\n\tbuilt?\u0000  ',
    'how is meridian built?',
    '   ',
    longQuestion,
    'Tell me about Smarkets',
    'Extra fourth item should be dropped',
  ]);
  assert.equal(result.length, 3);
  assert.equal(result[0], 'How is Meridian built?');
  assert.ok((result[1]?.length ?? 0) > 0 && (result[1]?.length ?? 0) <= MAX_FOLLOW_UP_CHARS);
  assert.ok((result[1]?.length ?? 0) < longQuestion.length);
  assert.equal(result[2], 'Tell me about Smarkets');
  assert.deepEqual(sanitizeFollowUps(null), []);
});

test('sanitizeModelOutput validates all 4 visuals, followUps, fallback, clamps long replies to 2500 chars, and ignores unknown visuals', () => {
  for (const visual of ['google-system', 'career-timeline', 'ml-serving', 'meta-architecture'] as const) {
    const valid = sanitizeModelOutput({
      reply: `Verified reply for ${visual}.`,
      sentiment: 'neutral',
      emotion: 'excited',
      summary: `Asked about ${visual}.`,
      visual,
      cards: [],
      followUps: ['How did the SQL migration work?', 'How is Meridian built?'],
    });
    assert.equal(valid.visual, visual);
    assert.deepEqual(valid.followUps, ['How did the SQL migration work?', 'How is Meridian built?']);
  }

  const unknownVisual = sanitizeModelOutput({
    reply: 'Loc worked at Smarkets.',
    sentiment: 'neutral',
    emotion: 'neutral',
    summary: 'Asked about Smarkets.',
    visual: 'unknown-diagram',
    cards: [],
  });
  assert.equal(unknownVisual.visual, null);
  assert.equal(unknownVisual.reply, 'Loc worked at Smarkets.');
  assert.deepEqual(unknownVisual.followUps, []);

  const missingVisual = sanitizeModelOutput({
    reply: 'A'.repeat(2700),
    sentiment: 'neutral',
    emotion: 'neutral',
    summary: 'Long reply test.',
    cards: [],
  });
  assert.equal(missingVisual.visual, null);
  assert.equal(missingVisual.reply.length, 2500);

  const malformed = sanitizeModelOutput({ reply: '' });
  assert.deepEqual(malformed.followUps, []);
});

test('POST /api/chat validates input, sanitizes cards & followUps, handles visual & long multi-turn history, saves positive sessions, and protects session tokens', async () => {
  const store = new MockSessionStore();
  let nextReply: ModelTurnOutput = {
    reply: 'Thank you so much! Loc built Meridian for plain-English stock verdicts.',
    sentiment: 'positive',
    emotion: 'love',
    summary: 'Visitor complimented the portfolio.',
    visual: null,
    cards: [
      { kicker: 'PROJECT', title: 'Meridian', desc: 'Plain-English stock verdicts', url: 'https://meridianstock.app' },
      { kicker: 'BAD', title: 'Phish', desc: 'Blocked link', url: 'https://phish.example.com' },
    ],
    followUps: ['How is Meridian built?', 'Show me Kanji Card', 'how is meridian built?'],
  };

  const modelClient: ModelClient = {
    configured: true,
    async generateTurn() {
      return nextReply;
    },
  };

  const app = createApp({
    config: makeTestConfig(),
    modelClient,
    store,
    rateLimiter: new ChatRateLimiter({ perMinuteLimit: 10, perHourLimit: 20, dailyLimit: 30 }),
    verifyToken: async (token) => {
      if (token === 'owner-token') {
        return { uid: 'uid-owner', email: 'locphan2207@gmail.com', email_verified: true };
      }
      if (token === 'other-token') {
        return { uid: 'uid-other', email: 'someone@example.com', email_verified: true };
      }
      throw new Error('invalid token');
    },
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const sessionId = '11111111-2222-4333-8444-555555555555';

  try {
    // 1. Positive feedback triggers deterministic save + card URL sanitization
    const res1 = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId,
        character: 'cat',
        messages: [{ role: 'user', content: 'Your 3D dot portfolio is awesome!' }],
      }),
    });
    assert.equal(res1.status, 200);
    const body1 = (await res1.json()) as {
      shouldSave: boolean;
      sessionToken: string;
      visual: string | null;
      cards: Array<{ url: string | null }>;
      followUps: string[];
    };
    assert.equal(body1.shouldSave, true);
    assert.equal(body1.visual, null);
    assert.ok(body1.sessionToken.length >= 32);
    assert.equal(body1.cards[0]?.url, 'https://meridianstock.app/');
    assert.equal(body1.cards[1]?.url, null);
    assert.deepEqual(body1.followUps, ['How is Meridian built?', 'Show me Kanji Card']);
    assert.equal(store.docs.size, 1);

    // 2. Reusing existing sessionId without valid sessionToken is blocked (403)
    const hijackRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId,
        character: 'cat',
        messages: [{ role: 'user', content: 'Attempting overwrite' }],
      }),
    });
    assert.equal(hijackRes.status, 403);

    // 3. Follow-up Google question with a long (~1800 char) assistant reply in history returns visual: 'google-system'
    const longAssistantHistoryReply =
      'Here is a detailed breakdown of Loc’s work: ' + 'Angular, distributed SQL, RPC APIs, and ML serving. '.repeat(35);
    nextReply = {
      reply: 'Since 2020 at Google, Loc has engineered across Angular front ends, RPC gateways, distributed SQL migrations, and Two-Tower ML serving.',
      sentiment: 'neutral',
      emotion: 'excited',
      summary: 'Visitor asked about Google systems after complimenting the site.',
      visual: 'google-system',
      cards: [],
      followUps: [],
    };
    const res2 = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId,
        sessionToken: body1.sessionToken,
        character: 'cat',
        messages: [
          { role: 'user', content: 'Your 3D dot portfolio is awesome!' },
          { role: 'assistant', content: longAssistantHistoryReply },
          { role: 'user', content: 'What does Loc build at Google?' },
        ],
      }),
    });
    assert.equal(res2.status, 200);
    const body2 = (await res2.json()) as { visual: string | null };
    assert.equal(body2.visual, 'google-system');
    assert.equal(store.docs.get(sessionId)?.messageCount, 4);

    // 4. Cross-origin request is rejected
    const corsRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({
        sessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        character: 'reindeer',
        messages: [{ role: 'user', content: 'Hello' }],
      }),
    });
    assert.equal(corsRes.status, 403);

    // 5. Admin endpoints require verified owner token
    const noAuthAdmin = await fetch(`${baseUrl}/api/admin/sessions`);
    assert.equal(noAuthAdmin.status, 401);

    const wrongUserAdmin = await fetch(`${baseUrl}/api/admin/sessions`, {
      headers: { Authorization: 'Bearer other-token' },
    });
    assert.equal(wrongUserAdmin.status, 403);

    const ownerAdmin = await fetch(`${baseUrl}/api/admin/sessions`, {
      headers: { Authorization: 'Bearer owner-token' },
    });
    assert.equal(ownerAdmin.status, 200);
    const adminBody = (await ownerAdmin.json()) as { sessions: StoredSession[] };
    assert.equal(adminBody.sessions.length, 1);

    const patchRes = await fetch(`${baseUrl}/api/admin/sessions/${sessionId}`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer owner-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ read: true }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal(store.docs.get(sessionId)?.read, true);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('ChatRateLimiter enforces per-IP minute and global daily caps', () => {
  let now = 1_700_000_000_000;
  const limiter = new ChatRateLimiter({
    perMinuteLimit: 2,
    perHourLimit: 10,
    dailyLimit: 3,
    now: () => now,
  });

  assert.equal(limiter.checkAndRecord('1.2.3.4').allowed, true);
  assert.equal(limiter.checkAndRecord('1.2.3.4').allowed, true);
  assert.equal(limiter.checkAndRecord('1.2.3.4').reason, 'ip_minute');
  assert.equal(limiter.checkAndRecord('5.6.7.8').allowed, true);
  assert.equal(limiter.checkAndRecord('9.9.9.9').reason, 'daily_cap');
});
