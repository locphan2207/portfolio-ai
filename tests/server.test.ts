import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../server/index.js';
import { loadConfig, sanitizeCardUrl, type AppConfig } from '../server/config.js';
import { ChatRateLimiter } from '../server/rate-limit.js';
import {
  buildSafetyDeescalationOutput,
  isSafetyBlockedResponse,
  MAX_FOLLOW_UP_CHARS,
  MAX_USER_TURNS_PER_SESSION,
  sanitizeFollowUps,
  sanitizeModelOutput,
  type ModelClient,
  type ModelTurnOutput,
} from '../server/chat.js';
import {
  buildDailyMetricsReport,
  renderDailyDigestEmail,
  type DigestEmailPayload,
  type DigestMailer,
} from '../server/digest.js';
import type { Firestore } from 'firebase-admin/firestore';
import {
  computePrimarySentiment,
  computePrimaryTopic,
  computePrimaryVisitorEmotion,
  DEFAULT_LIST_SESSIONS_SCAN_CAP,
  FirestoreSessionStore,
  formatDateKey,
  isSubstantiveSentiment,
  matchesSessionFilter,
  MAX_NOTE_CONTACT_CHARS,
  mergeSessionSummaryRecord,
  sanitizeNoteContact,
  type DailyDigestRecord,
  type ListSessionsQuery,
  type RecordSessionSummaryInput,
  type SaveTurnInput,
  type SessionStore,
  type SessionSummaryRecord,
  type StoredSession,
} from '../server/store.js';

class MockSessionStore implements SessionStore {
  readonly enabled = true;
  readonly docs = new Map<string, StoredSession>();
  readonly summaries = new Map<string, SessionSummaryRecord>();
  readonly digests = new Map<string, DailyDigestRecord>();

  async hasSession(sessionId: string): Promise<boolean> {
    return this.docs.has(sessionId);
  }

  async saveTurnIfFlagged(input: SaveTurnInput): Promise<{ saved: boolean; capped: boolean }> {
    const existing = this.docs.get(input.sessionId) ?? null;
    const isNote = Boolean(input.isNote);
    const substantive = isNote || isSubstantiveSentiment(input.sentiment, input.userMessage);
    if (!existing && !substantive) return { saved: false, capped: false };

    const nowIso = input.nowIso ?? new Date().toISOString();
    const sentiments = existing ? [...existing.sentiments] : [];
    if (isSubstantiveSentiment(input.sentiment, input.userMessage)) {
      sentiments.push(input.sentiment);
    } else if (isNote && sentiments.length === 0) {
      sentiments.push('positive');
    }
    const messages = existing ? [...existing.messages] : [];
    if (messages.length + 2 > 20) return { saved: true, capped: true };
    messages.push(
      { role: 'user', content: input.userMessage, sentiment: input.sentiment, ts: nowIso },
      { role: 'assistant', content: input.assistantReply, emotion: input.emotion, ts: nowIso },
    );
    const resolvedSentiments = sentiments.length > 0 ? sentiments : (['positive'] as const);
    const mergedIsNote = Boolean(existing?.isNote || existing?.kind === 'note' || isNote);
    const resolvedContact =
      sanitizeNoteContact(input.noteContact) ?? sanitizeNoteContact(existing?.noteContact);
    this.docs.set(input.sessionId, {
      sessionId: input.sessionId,
      character: existing?.character ?? input.character,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      sentiments: [...resolvedSentiments],
      primarySentiment: computePrimarySentiment([...resolvedSentiments]),
      kind: mergedIsNote ? 'note' : 'sentiment',
      isNote: mergedIsNote,
      ...(resolvedContact ? { noteContact: resolvedContact } : {}),
      summary: input.summary,
      messageCount: messages.length,
      messages,
      read: existing?.read ?? false,
    });
    return { saved: true, capped: false };
  }

  async recordSessionSummary(input: RecordSessionSummaryInput): Promise<void> {
    const existing = this.summaries.get(input.sessionId) ?? null;
    const merged = mergeSessionSummaryRecord(existing, input);
    this.summaries.set(input.sessionId, merged);
  }

  async listSessionSummariesByDate(dateKey: string): Promise<SessionSummaryRecord[]> {
    return [...this.summaries.values()]
      .filter((s) => s.dateKey === dateKey)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getDailyDigest(dateKey: string): Promise<DailyDigestRecord | null> {
    return this.digests.get(dateKey) ?? null;
  }

  async saveDailyDigest(record: DailyDigestRecord): Promise<void> {
    this.digests.set(record.dateKey, record);
  }

  async listSessions(query: ListSessionsQuery = {}): Promise<StoredSession[]> {
    return [...this.docs.values()].filter((s) => matchesSessionFilter(s, query));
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

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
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
    digestTimeZone: 'America/Los_Angeles',
    digestRecipient: 'locphan2207@gmail.com',
    gmailUser: 'locphan2207@gmail.com',
    gmailAppPassword: 'test-app-password',
    cronSecret: 'test-cron-secret',
    firebaseWebConfig: null,
    rootDir: process.cwd(),
    ...overrides,
  };
}

test('sanitizeCardUrl only allows verified profile URLs including loc-phan.com', () => {
  assert.equal(sanitizeCardUrl('https://loc-phan.com'), 'https://loc-phan.com/');
  assert.equal(sanitizeCardUrl('https://www.loc-phan.com'), 'https://www.loc-phan.com/');
  assert.equal(sanitizeCardUrl('https://aurelian.cloud.run'), 'https://aurelian.cloud.run/');
  assert.equal(sanitizeCardUrl('https://meridianstock.app'), 'https://meridianstock.app/');
  assert.equal(sanitizeCardUrl('https://kanjicard.app'), 'https://kanjicard.app/');
  assert.equal(sanitizeCardUrl('https://vitrine.cloud.run'), 'https://vitrine.cloud.run/');
  assert.equal(
    sanitizeCardUrl('https://github.com/locphan2207/track-covid19'),
    'https://github.com/locphan2207/track-covid19',
  );
  assert.equal(sanitizeCardUrl('mailto:locphan2207@gmail.com'), 'mailto:locphan2207@gmail.com');
  assert.equal(sanitizeCardUrl('https://evil.example/phish'), null);
  assert.equal(sanitizeCardUrl('https://evil-loc-phan.com'), null);
  assert.equal(sanitizeCardUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeCardUrl('http://meridianstock.app'), null);
  assert.equal(sanitizeCardUrl('http://aurelian.cloud.run'), null);
  assert.equal(sanitizeCardUrl('http://vitrine.cloud.run'), null);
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

test('sanitizeModelOutput validates all 9 visuals, 5-card limit, followUps, fallback, clamps long replies to 2500 chars, and ignores unknown visuals', () => {
  for (const visual of [
    'google-system',
    'career-timeline',
    'agentic-system',
    'ml-serving',
    'aurelian-architecture',
    'meridian-architecture',
    'kanji-card-architecture',
    'vitrine-architecture',
    'meta-architecture',
  ] as const) {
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

  const fiveCards = sanitizeModelOutput({
    reply: 'Featured 2026 side projects.',
    sentiment: 'neutral',
    emotion: 'excited',
    summary: 'Listed all 5 featured 2026 side projects.',
    visual: null,
    cards: [
      { kicker: '2026', title: 'Meridian', desc: 'Stock verdicts', url: 'https://meridianstock.app' },
      { kicker: '2026', title: 'Aurelian', desc: 'OC house grader', url: 'https://aurelian.cloud.run' },
      { kicker: '2026', title: 'Kanji Card', desc: 'Japanese flashcards', url: 'https://kanjicard.app' },
      { kicker: '2026', title: 'Vitrine', desc: 'Interior design aggregator', url: 'https://vitrine.cloud.run' },
      { kicker: '2026', title: 'AI Portfolio', desc: '6,600-dot 3D portfolio', url: 'https://loc-phan.com' },
      { kicker: 'EXTRA', title: 'Sixth Card', desc: 'Should be trimmed', url: null },
    ],
    followUps: [],
  });
  assert.equal(fiveCards.cards.length, 5);
  assert.equal(fiveCards.cards[3]?.url, 'https://vitrine.cloud.run/');
  assert.equal(fiveCards.cards[4]?.title, 'AI Portfolio');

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

test('POST /api/note validates, sanitizes, rate-limits, persists notes, and filters via /api/admin/sessions?sentiment=notes', async () => {
  const store = new MockSessionStore();
  const modelClient: ModelClient = {
    configured: true,
    async generateTurn() {
      return {
        reply: 'Glad you liked it!',
        sentiment: 'positive',
        emotion: 'love',
        summary: 'Passive positive feedback.',
        visual: null,
        cards: [],
        followUps: [],
      };
    },
  };

  const app = createApp({
    config: makeTestConfig(),
    modelClient,
    store,
    rateLimiter: new ChatRateLimiter({ perMinuteLimit: 8, perHourLimit: 20, dailyLimit: 30 }),
    verifyToken: async (token) => {
      if (token === 'owner-token') {
        return { uid: 'uid-owner', email: 'locphan2207@gmail.com', email_verified: true };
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

  try {
    // Seed one passive positive sentiment session (not an intentional note)
    const chatSessionId = '22222222-3333-4444-8555-666666666666';
    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId: chatSessionId,
        character: 'cat',
        messages: [{ role: 'user', content: 'Your 3D dot art is super cool!' }],
      }),
    });
    assert.equal(chatRes.status, 200);

    // 1. Valid intentional note with control chars in message + contact -> sanitized and persisted
    const noteSessionId = '33333333-4444-4555-8666-777777777777';
    const noteRes = await fetch(`${baseUrl}/api/note`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId: noteSessionId,
        character: 'reindeer',
        message: '  Hey Loc!\u0000\u0007 Loved Meridian.\r\n\r\n\r\nLet us chat soon.  ',
        contact: '  alice@example.com\n\t\u0000  ',
      }),
    });
    assert.equal(noteRes.status, 200);
    const noteBody = (await noteRes.json()) as {
      ok: boolean;
      saved: boolean;
      emotion: string;
      reply: string;
      sessionToken: string;
    };
    assert.equal(noteBody.ok, true);
    assert.equal(noteBody.saved, true);
    assert.equal(noteBody.emotion, 'love');
    assert.ok(noteBody.sessionToken.length >= 32);

    const savedNote = store.docs.get(noteSessionId);
    assert.ok(savedNote);
    assert.equal(savedNote.isNote, true);
    assert.equal(savedNote.kind, 'note');
    assert.equal(savedNote.noteContact, 'alice@example.com');
    assert.equal(savedNote.messages[0]?.content, 'Hey Loc! Loved Meridian.\n\nLet us chat soon.');

    // 2. Empty note rejected (400)
    const emptyRes = await fetch(`${baseUrl}/api/note`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId: '44444444-5555-4666-8777-888888888888',
        character: 'cat',
        message: '   \u0000  ',
      }),
    });
    assert.equal(emptyRes.status, 400);

    // 3. Oversized message (> 500 chars) rejected (400)
    const longMsgRes = await fetch(`${baseUrl}/api/note`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId: '44444444-5555-4666-8777-888888888888',
        character: 'cat',
        message: 'x'.repeat(501),
      }),
    });
    assert.equal(longMsgRes.status, 400);

    // 4. Oversized contact (> 160 chars) rejected (400)
    const longContactRes = await fetch(`${baseUrl}/api/note`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId: '44444444-5555-4666-8777-888888888888',
        character: 'cat',
        message: 'Hello Loc!',
        contact: 'c'.repeat(MAX_NOTE_CONTACT_CHARS + 1),
      }),
    });
    assert.equal(longContactRes.status, 400);

    // 5. Cross-origin note rejected (403)
    const corsNoteRes = await fetch(`${baseUrl}/api/note`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({
        sessionId: '44444444-5555-4666-8777-888888888888',
        character: 'cat',
        message: 'Cross origin hello',
      }),
    });
    assert.equal(corsNoteRes.status, 403);

    // 6. Reusing existing note sessionId without sessionToken is blocked (403)
    const hijackNoteRes = await fetch(`${baseUrl}/api/note`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId: noteSessionId,
        character: 'cat',
        message: 'Hijack attempt',
      }),
    });
    assert.equal(hijackNoteRes.status, 403);

    // 7. Admin notes filter returns only intentional notes; all returns both
    const allAdminRes = await fetch(`${baseUrl}/api/admin/sessions?sentiment=all`, {
      headers: { Authorization: 'Bearer owner-token' },
    });
    assert.equal(allAdminRes.status, 200);
    const allAdminBody = (await allAdminRes.json()) as { sessions: StoredSession[] };
    assert.equal(allAdminBody.sessions.length, 2);

    const notesAdminRes = await fetch(`${baseUrl}/api/admin/sessions?sentiment=notes`, {
      headers: { Authorization: 'Bearer owner-token' },
    });
    assert.equal(notesAdminRes.status, 200);
    const notesAdminBody = (await notesAdminRes.json()) as { sessions: StoredSession[] };
    assert.equal(notesAdminBody.sessions.length, 1);
    assert.equal(notesAdminBody.sessions[0]?.sessionId, noteSessionId);
    assert.equal(notesAdminBody.sessions[0]?.noteContact, 'alice@example.com');

    // 8. Rate limiter triggers 429 on /api/note once per-IP minute budget is exceeded
    let hitRateLimit = false;
    for (let i = 0; i < 6; i += 1) {
      const r = await fetch(`${baseUrl}/api/note`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({
          sessionId: `55555555-6666-4777-8888-99999999990${i}`,
          character: 'cat',
          message: `Note #${i}`,
        }),
      });
      if (r.status === 429) {
        hitRateLimit = true;
        assert.ok(r.headers.get('retry-after'));
        break;
      }
    }
    assert.equal(hitRateLimit, true);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('POST /api/chat allows turn 12 and returns 429 turn-limit (not 400 invalid payload) on turn 13', async () => {
  const store = new MockSessionStore();
  const modelClient: ModelClient = {
    configured: true,
    async generateTurn() {
      return {
        reply: 'Here is a grounded answer about Loc.',
        sentiment: 'neutral',
        emotion: 'neutral',
        summary: 'General question.',
        visual: null,
        cards: [],
        followUps: [],
      };
    },
  };

  const app = createApp({
    config: makeTestConfig(),
    modelClient,
    store,
    rateLimiter: new ChatRateLimiter({ perMinuteLimit: 30, perHourLimit: 100, dailyLimit: 1000 }),
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const sessionId = '77777777-8888-4999-8aaa-bbbbbbbbbbbb';

  const buildAlternatingHistory = (userTurns: number) => {
    const msgs: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    for (let i = 1; i <= userTurns; i += 1) {
      msgs.push({ role: 'user', content: `Question ${i}` });
      if (i < userTurns) {
        msgs.push({ role: 'assistant', content: `Answer ${i}` });
      }
    }
    return msgs;
  };

  try {
    // Turn 12 (23 alternating messages: 12 user + 11 assistant) succeeds
    const turn12Res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId,
        character: 'cat',
        messages: buildAlternatingHistory(MAX_USER_TURNS_PER_SESSION),
      }),
    });
    assert.equal(turn12Res.status, 200);
    const turn12Body = (await turn12Res.json()) as { sessionToken: string };

    // Turn 13 (25 alternating messages: 13 user + 12 assistant) hits 429 turn limit, NOT 400
    const turn13Res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId,
        sessionToken: turn12Body.sessionToken,
        character: 'cat',
        messages: buildAlternatingHistory(MAX_USER_TURNS_PER_SESSION + 1),
      }),
    });
    assert.equal(turn13Res.status, 429);
    const turn13Body = (await turn13Res.json()) as { error: string };
    assert.match(turn13Body.error, /12-turn limit/i);
    assert.doesNotMatch(turn13Body.error, /invalid chat request payload/i);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('isSafetyBlockedResponse detects safety blocks and buildSafetyDeescalationOutput returns composed negative fallback', () => {
  assert.equal(isSafetyBlockedResponse({ promptFeedback: { blockReason: 'SAFETY' } }), true);
  assert.equal(
    isSafetyBlockedResponse({ candidates: [{ finishReason: 'PROHIBITED_CONTENT' }] }),
    true,
  );
  assert.equal(isSafetyBlockedResponse({ candidates: [{ finishReason: 'STOP' }] }), false);
  assert.equal(isSafetyBlockedResponse({}), false);

  const fallback = buildSafetyDeescalationOutput();
  assert.equal(fallback.sentiment, 'negative');
  assert.equal(fallback.emotion, 'neutral');
  assert.equal(fallback.visitorEmotion, 'hate');
  assert.equal(fallback.topic, 'feedback');
  assert.equal(fallback.visual, null);
  assert.deepEqual(fallback.cards, []);
  assert.deepEqual(fallback.followUps, []);
  assert.match(fallback.reply, /respectful/i);
  assert.match(fallback.reply, /locphan2207@gmail\.com/);
});

test('analytics helpers compute primary visitorEmotion, topic, daily report counts, and safe HTML digest', () => {
  assert.equal(computePrimaryVisitorEmotion(['normal', 'normal']), 'normal');
  assert.equal(computePrimaryVisitorEmotion(['normal', 'like', 'love']), 'love');
  assert.equal(computePrimaryVisitorEmotion(['normal', 'like', 'like', 'love']), 'like');
  assert.equal(computePrimaryVisitorEmotion(['normal', 'hate']), 'hate');

  assert.equal(computePrimaryTopic(['casual', 'recruiting'], false), 'recruiting');
  assert.equal(computePrimaryTopic(['casual', 'projects', 'projects', 'experience'], false), 'projects');
  assert.equal(computePrimaryTopic(['experience'], true), 'note');

  const dateKey = '2026-12-26';
  const neutralSession = mergeSessionSummaryRecord(null, {
    sessionId: 'aaaaaaaa-1111-4111-8111-111111111111',
    character: 'cat',
    sentiment: 'neutral',
    visitorEmotion: 'normal',
    topic: 'experience',
    summary: 'Asked about Google distributed SQL migration.',
    flagged: false,
    nowIso: '2026-12-26T18:00:00.000Z',
  });
  const noteSession = mergeSessionSummaryRecord(null, {
    sessionId: 'bbbbbbbb-2222-4222-8222-222222222222',
    character: 'reindeer',
    sentiment: 'positive',
    visitorEmotion: 'love',
    topic: 'note',
    summary: 'Recruiter <script>alert(1)</script> asking about roles.',
    isNote: true,
    noteContact: 'jane@acme.com',
    flagged: true,
    nowIso: '2026-12-26T19:00:00.000Z',
  });

  const report = buildDailyMetricsReport(dateKey, [neutralSession, noteSession], 'America/Los_Angeles');
  assert.equal(report.totalSessions, 2);
  assert.equal(report.totalTurns, 2);
  assert.equal(report.notesCount, 1);
  assert.equal(report.flaggedCount, 1);
  assert.equal(report.sentimentCounts.neutral, 1);
  assert.equal(report.sentimentCounts.positive, 1);
  assert.equal(report.emotionCounts.normal, 1);
  assert.equal(report.emotionCounts.love, 1);
  assert.equal(report.topicCounts.experience, 1);
  assert.equal(report.topicCounts.note, 1);
  assert.equal(report.characterCounts.cat, 1);
  assert.equal(report.characterCounts.reindeer, 1);
  // Notes are prioritized first in the summary list
  assert.equal(report.sessions[0]?.sessionId, noteSession.sessionId);

  const email = renderDailyDigestEmail(report);
  assert.match(email.subject, /2026-12-26/);
  assert.match(email.subject, /2 sessions/);
  assert.match(email.subject, /1 note/);
  assert.match(email.text, /jane@acme\.com/);
  assert.match(email.text, /https:\/\/loc-phan\.com\/admin/);
  assert.ok(!email.text.includes('loc-phan.cloud.run'));
  assert.ok(email.html.includes('href="https://loc-phan.com/admin"'));
  assert.ok(!email.html.includes('loc-phan.cloud.run'));
  assert.ok(!email.html.includes('<script>'));
  assert.ok(email.html.includes('&lt;script&gt;'));

  const customEmail = renderDailyDigestEmail(report, 'https://staging.example.com///');
  assert.match(customEmail.text, /https:\/\/staging\.example\.com\/admin/);
  assert.ok(customEmail.html.includes('href="https://staging.example.com/admin"'));
  const escapedEmail = renderDailyDigestEmail(report, 'https://x.example/"onclick="bad');
  assert.ok(!escapedEmail.html.includes('"onclick="bad'));
  assert.ok(escapedEmail.html.includes('&quot;onclick=&quot;bad/admin'));
});

test('POST /api/chat records neutral session summaries without flagging inbox, and /api/cron/daily-digest skips 0-session days, emails once, and enforces CRON_SECRET', async () => {
  const store = new MockSessionStore();
  const sentEmails: DigestEmailPayload[] = [];
  const mailer: DigestMailer = {
    configured: true,
    async send(payload) {
      sentEmails.push(payload);
    },
  };

  let nextReply: ModelTurnOutput = {
    reply: 'Loc builds distributed systems and applied AI tools at Google.',
    sentiment: 'neutral',
    emotion: 'neutral',
    visitorEmotion: 'normal',
    topic: 'experience',
    summary: 'Visitor asked about Loc’s work at Google.',
    visual: 'google-system',
    cards: [],
    followUps: ['Show me Loc’s side projects'],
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
    digestMailer: mailer,
    rateLimiter: new ChatRateLimiter({ perMinuteLimit: 20, perHourLimit: 40, dailyLimit: 100 }),
    verifyToken: async (token) => {
      if (token === 'owner-token') {
        return { uid: 'uid-owner', email: 'locphan2207@gmail.com', email_verified: true };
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
  const todayKey = formatDateKey(new Date(), 'America/Los_Angeles');

  try {
    // 1. Unauthorized cron call is rejected with 401
    const unauthCron = await fetch(`${baseUrl}/api/cron/daily-digest`, { method: 'POST' });
    assert.equal(unauthCron.status, 401);

    // 2. Authorized cron call on 0-session day skips sending email
    const emptyCron = await fetch(`${baseUrl}/api/cron/daily-digest?date=${todayKey}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-cron-secret' },
    });
    assert.equal(emptyCron.status, 200);
    const emptyBody = (await emptyCron.json()) as { sent: boolean; skipped: boolean; reason: string };
    assert.equal(emptyBody.sent, false);
    assert.equal(emptyBody.skipped, true);
    assert.equal(emptyBody.reason, 'no_sessions');
    assert.equal(sentEmails.length, 0);

    // 3. Neutral chat turn: shouldSave stays false (not in /sessions), but IS recorded in session_summaries
    const neutralRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId: '33333333-4444-4555-8666-777777777777',
        character: 'cat',
        messages: [{ role: 'user', content: 'What does Loc build at Google?' }],
      }),
    });
    assert.equal(neutralRes.status, 200);
    const neutralBody = (await neutralRes.json()) as { shouldSave: boolean };
    assert.equal(neutralBody.shouldSave, false);
    assert.equal(store.docs.size, 0);
    assert.equal(store.summaries.size, 1);

    // 4. Positive/recruiting chat turn + visitor note
    nextReply = {
      reply: 'Thanks! Loc is open to the right L4 engineering opportunities.',
      sentiment: 'positive',
      emotion: 'love',
      visitorEmotion: 'love',
      topic: 'recruiting',
      summary: 'Recruiter praised the portfolio and asked about hiring availability.',
      visual: null,
      cards: [],
      followUps: [],
    };
    const posRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId: '44444444-5555-4666-8777-888888888888',
        character: 'reindeer',
        messages: [{ role: 'user', content: 'Love your portfolio! Are you open to new roles?' }],
      }),
    });
    assert.equal(posRes.status, 200);

    const noteRes = await fetch(`${baseUrl}/api/note`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        sessionId: '55555555-6666-4777-8888-999999999999',
        character: 'cat',
        message: 'Would love to chat about a backend role.',
        contact: 'alex@company.com',
      }),
    });
    assert.equal(noteRes.status, 200);

    // 5. GET /api/admin/metrics returns categorized counts for today
    const metricsRes = await fetch(`${baseUrl}/api/admin/metrics?date=${todayKey}`, {
      headers: { Authorization: 'Bearer owner-token' },
    });
    assert.equal(metricsRes.status, 200);
    const metricsBody = (await metricsRes.json()) as {
      report: {
        totalSessions: number;
        notesCount: number;
        sentimentCounts: Record<string, number>;
        emotionCounts: Record<string, number>;
        topicCounts: Record<string, number>;
      };
      digestSentAt: string | null;
    };
    assert.equal(metricsBody.report.totalSessions, 3);
    assert.equal(metricsBody.report.notesCount, 1);
    assert.equal(metricsBody.report.sentimentCounts.neutral, 1);
    assert.equal(metricsBody.report.sentimentCounts.positive, 2);
    assert.equal(metricsBody.report.emotionCounts.normal, 1);
    assert.equal(metricsBody.report.emotionCounts.love, 2);
    assert.equal(metricsBody.report.topicCounts.experience, 1);
    assert.equal(metricsBody.report.topicCounts.recruiting, 1);
    assert.equal(metricsBody.report.topicCounts.note, 1);
    assert.equal(metricsBody.digestSentAt, null);

    // 6. Trigger daily digest -> sends 1 email
    const digestRes = await fetch(`${baseUrl}/api/cron/daily-digest?date=${todayKey}`, {
      method: 'POST',
      headers: { 'X-Cron-Secret': 'test-cron-secret' },
    });
    assert.equal(digestRes.status, 200);
    const digestBody = (await digestRes.json()) as { sent: boolean; skipped: boolean };
    assert.equal(digestBody.sent, true);
    assert.equal(digestBody.skipped, false);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0]?.to, 'locphan2207@gmail.com');
    assert.match(sentEmails[0]?.subject ?? '', /3 sessions/);

    // 7. Duplicate trigger on same day is skipped idempotently
    const dupRes = await fetch(`${baseUrl}/api/cron/daily-digest?date=${todayKey}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-cron-secret' },
    });
    assert.equal(dupRes.status, 200);
    const dupBody = (await dupRes.json()) as { sent: boolean; skipped: boolean; reason: string };
    assert.equal(dupBody.sent, false);
    assert.equal(dupBody.skipped, true);
    assert.equal(dupBody.reason, 'already_sent');
    assert.equal(sentEmails.length, 1);

    // 8. ?force=true allows explicit resend
    const forceRes = await fetch(`${baseUrl}/api/cron/daily-digest?date=${todayKey}&force=true`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-cron-secret' },
    });
    assert.equal(forceRes.status, 200);
    assert.equal(sentEmails.length, 2);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('loadConfig fails fast on Cloud Run when SESSION_HMAC_SECRET is missing or too short', () => {
  const prevKService = process.env.K_SERVICE;
  const prevSecret = process.env.SESSION_HMAC_SECRET;

  const restore = () => {
    if (prevKService === undefined) delete process.env.K_SERVICE;
    else process.env.K_SERVICE = prevKService;
    if (prevSecret === undefined) delete process.env.SESSION_HMAC_SECRET;
    else process.env.SESSION_HMAC_SECRET = prevSecret;
  };

  try {
    delete process.env.K_SERVICE;
    delete process.env.SESSION_HMAC_SECRET;
    const localConfig = loadConfig();
    assert.equal(localConfig.isCloudRun, false);
    assert.ok(localConfig.sessionHmacSecret.length >= 16);

    process.env.K_SERVICE = 'portfolio-ai';
    delete process.env.SESSION_HMAC_SECRET;
    assert.throws(() => loadConfig(), /SESSION_HMAC_SECRET/);

    process.env.SESSION_HMAC_SECRET = 'too-short';
    assert.throws(() => loadConfig(), /SESSION_HMAC_SECRET/);

    process.env.SESSION_HMAC_SECRET = '   short   ';
    assert.throws(() => loadConfig(), /SESSION_HMAC_SECRET/);

    process.env.SESSION_HMAC_SECRET = 'a-strong-16-char-plus-secret';
    const cloudConfig = loadConfig();
    assert.equal(cloudConfig.isCloudRun, true);
    assert.equal(cloudConfig.sessionHmacSecret, 'a-strong-16-char-plus-secret');
  } finally {
    restore();
  }
});

function rawHttpRequest(
  port: number,
  method: string,
  reqPath: string,
  headers: Record<string, string> = {},
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve({ statusCode: res.statusCode ?? 0, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('CSP headers, /portfolio -> /portfolio/ 301 redirect, /static 404, and www.loc-phan.com -> loc-phan.com 301 redirect work', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-ai-classic-'));
  let server: http.Server | null = null;
  try {
    const tmpPublic = path.join(tmpRoot, 'public');
    const tmpPortfolio = path.join(tmpPublic, 'portfolio');
    fs.mkdirSync(tmpPortfolio, { recursive: true });
    fs.writeFileSync(path.join(tmpPublic, 'index.html'), '<!doctype html><title>AI</title>');
    fs.writeFileSync(path.join(tmpPublic, 'admin.html'), '<!doctype html><title>Admin</title>');
    fs.writeFileSync(path.join(tmpPortfolio, 'index.html'), '<!doctype html><title>Portfolio</title>');

    const store = new MockSessionStore();
    const modelClient: ModelClient = {
      configured: true,
      async generateTurn() {
        return {
          reply: 'Hello from loc-phan.com.',
          sentiment: 'neutral',
          emotion: 'neutral',
          summary: 'Greeting.',
          visual: null,
          cards: [],
          followUps: [],
        };
      },
    };

    const app = createApp({
      config: makeTestConfig({ rootDir: tmpRoot }),
      modelClient,
      store,
      systemInstruction: 'Test system prompt.',
      rateLimiter: new ChatRateLimiter({ perMinuteLimit: 20, perHourLimit: 40, dailyLimit: 100 }),
    });

    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      server!.once('listening', () => resolve());
      server!.once('error', reject);
    });
    const { port } = server.address() as AddressInfo;
    // 1. Root CSP is tight (no unsafe-eval, no unsafe-inline, no bare *)
    const rootRes = await rawHttpRequest(port, 'GET', '/');
    assert.equal(rootRes.statusCode, 200);
    const rootCsp = String(rootRes.headers['content-security-policy'] ?? '');
    assert.match(rootCsp, /default-src 'self'/);
    assert.match(rootCsp, /script-src 'self'(?!\s+'unsafe-inline')/);
    assert.match(rootCsp, /style-src 'self'(?!\s+'unsafe-inline')/);
    assert.match(rootCsp, /img-src 'self' data:/);
    assert.match(rootCsp, /frame-ancestors 'none'/);
    assert.match(rootCsp, /object-src 'none'/);
    assert.match(rootCsp, /base-uri 'self'/);
    assert.match(rootCsp, /form-action 'self'/);
    assert.ok(!rootCsp.includes('unsafe-eval'));
    assert.ok(!/(^|\s)\*(\s|;|$)/.test(rootCsp));

    // 2. /admin CSP allows explicit Firebase Auth origins without unsafe-eval or bare *
    const adminRes = await rawHttpRequest(port, 'GET', '/admin');
    assert.equal(adminRes.statusCode, 200);
    const adminCsp = String(adminRes.headers['content-security-policy'] ?? '');
    for (const origin of [
      'https://www.gstatic.com',
      'https://apis.google.com',
      'https://*.firebaseapp.com',
      'https://accounts.google.com',
      'https://identitytoolkit.googleapis.com',
      'https://securetoken.googleapis.com',
      'https://www.googleapis.com',
    ]) {
      assert.ok(adminCsp.includes(origin), `Expected admin CSP to include ${origin}`);
    }
    assert.match(adminCsp, /frame-ancestors 'none'/);
    assert.ok(!adminCsp.includes('unsafe-eval'));
    assert.ok(!/(^|\s)\*(\s|;|$)/.test(adminCsp));

    // 3. /portfolio -> /portfolio/ 301 redirect preserves query string and security headers
    const portfolioRedirect = await rawHttpRequest(port, 'GET', '/portfolio?ref=nav&foo=bar');
    assert.equal(portfolioRedirect.statusCode, 301);
    assert.equal(portfolioRedirect.headers.location, '/portfolio/?ref=nav&foo=bar');
    assert.equal(portfolioRedirect.headers['x-content-type-options'], 'nosniff');

    const portfolioBareRedirect = await rawHttpRequest(port, 'GET', '/portfolio');
    assert.equal(portfolioBareRedirect.statusCode, 301);
    assert.equal(portfolioBareRedirect.headers.location, '/portfolio/');
    assert.equal(portfolioBareRedirect.headers['x-content-type-options'], 'nosniff');

    const portfolioHeadRedirect = await rawHttpRequest(port, 'HEAD', '/portfolio');
    assert.equal(portfolioHeadRedirect.statusCode, 301);
    assert.equal(portfolioHeadRedirect.headers.location, '/portfolio/');

    const portfolioHeadQueryRedirect = await rawHttpRequest(port, 'HEAD', '/portfolio?ref=gh');
    assert.equal(portfolioHeadQueryRedirect.statusCode, 301);
    assert.equal(portfolioHeadQueryRedirect.headers.location, '/portfolio/?ref=gh');

    const portfolioSubpath = await rawHttpRequest(port, 'GET', '/portfolio/unknown');
    assert.equal(portfolioSubpath.statusCode, 404);

    // 3b. Removed /static and /static/ routes return 404 and do not receive classic static CSP
    const removedStatic = await rawHttpRequest(port, 'GET', '/static');
    assert.equal(removedStatic.statusCode, 404);
    assert.ok(!String(removedStatic.headers['content-security-policy'] ?? '').includes('unsafe-inline'));

    const removedStaticSlash = await rawHttpRequest(port, 'GET', '/static/');
    assert.equal(removedStaticSlash.statusCode, 404);
    assert.ok(!String(removedStaticSlash.headers['content-security-policy'] ?? '').includes('unsafe-inline'));

    // 4. /portfolio/ serves classic portfolio index.html with no-cache and classic static CSP
    const portfolioPage = await rawHttpRequest(port, 'GET', '/portfolio/');
    assert.equal(portfolioPage.statusCode, 200);
    assert.equal(portfolioPage.headers['cache-control'], 'no-cache');
    const portfolioCsp = String(portfolioPage.headers['content-security-policy'] ?? '');
    assert.match(portfolioCsp, /script-src 'self' 'unsafe-inline'/);
    assert.match(portfolioCsp, /style-src 'self' 'unsafe-inline'/);
    assert.match(portfolioCsp, /img-src 'self' data:/);
    assert.match(portfolioCsp, /font-src 'self'/);
    assert.match(portfolioCsp, /frame-ancestors 'none'/);
    assert.ok(!portfolioCsp.includes('unsafe-eval'));
    assert.ok(!/(^|\s)\*(\s|;|$)/.test(portfolioCsp));

    // 5. www.loc-phan.com redirects GET/HEAD with 301 preserving path and query
    const wwwXfh = await rawHttpRequest(port, 'GET', '/portfolio/?from=www', {
      'X-Forwarded-Host': 'WWW.LOC-PHAN.COM:443, edge.internal',
    });
    assert.equal(wwwXfh.statusCode, 301);
    assert.equal(wwwXfh.headers.location, 'https://loc-phan.com/portfolio/?from=www');

    const wwwHost = await rawHttpRequest(port, 'GET', '/?char=reindeer', {
      Host: 'www.loc-phan.com:443',
    });
    assert.equal(wwwHost.statusCode, 301);
    assert.equal(wwwHost.headers.location, 'https://loc-phan.com/?char=reindeer');

    const wwwHead = await rawHttpRequest(port, 'HEAD', '/admin', {
      Host: 'www.loc-phan.com',
    });
    assert.equal(wwwHead.statusCode, 301);
    assert.equal(wwwHead.headers.location, 'https://loc-phan.com/admin');

    // 6. Health check on www.loc-phan.com still returns 200
    const wwwHealth = await rawHttpRequest(port, 'GET', '/api/health', {
      Host: 'www.loc-phan.com',
    });
    assert.equal(wwwHealth.statusCode, 200);

    // 7. POST on www.loc-phan.com with loc-phan.com Origin is rejected (403, not redirected)
    const wwwPostStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: '/api/chat',
          headers: {
            Host: 'www.loc-phan.com',
            Origin: 'https://loc-phan.com',
            'Content-Type': 'application/json',
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('error', reject);
      req.write(
        JSON.stringify({
          sessionId: '66666666-7777-4888-8999-aaaaaaaaaaaa',
          character: 'cat',
          messages: [{ role: 'user', content: 'Hi' }],
        }),
      );
      req.end();
    });
    assert.equal(wwwPostStatus, 403);

    // 8. Same-origin POST on canonical loc-phan.com succeeds
    const canonicalPostStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: '/api/chat',
          headers: {
            'X-Forwarded-Host': 'loc-phan.com',
            Origin: 'https://loc-phan.com',
            'Content-Type': 'application/json',
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('error', reject);
      req.write(
        JSON.stringify({
          sessionId: '66666666-7777-4888-8999-aaaaaaaaaaab',
          character: 'cat',
          messages: [{ role: 'user', content: 'Hi' }],
        }),
      );
      req.end();
    });
    assert.equal(canonicalPostStatus, 200);
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

interface FakeDocSnap {
  id: string;
  data: () => StoredSession;
}

interface RecordedSessionQuery {
  collection: string;
  orderByField: string | null;
  orderByDirection: string | null;
  limit: number | null;
  startAfterId: string | null;
  returnedCount: number;
}

function makeStoredSession(index: number, overrides: Partial<StoredSession> = {}): StoredSession {
  const padded = String(index).padStart(12, '0');
  const sessionId = `00000000-0000-4000-8000-${padded}`;
  const updatedAt = new Date(Date.UTC(2026, 11, 28, 0, 0, 0) - index * 60_000).toISOString();
  return {
    sessionId,
    character: index % 2 === 0 ? 'cat' : 'reindeer',
    createdAt: updatedAt,
    updatedAt,
    sentiments: ['positive'],
    primarySentiment: 'positive',
    kind: 'sentiment',
    isNote: false,
    summary: `Session #${index}`,
    messageCount: 2,
    messages: [],
    read: true,
    ...overrides,
  };
}

function createFakeSessionsFirestore(sessions: StoredSession[]) {
  const calls: RecordedSessionQuery[] = [];

  const makeQuery = (state: {
    collection: string;
    orderByField: string | null;
    orderByDirection: string | null;
    limit: number | null;
    startAfterId: string | null;
  }) => ({
    orderBy(field: string, direction = 'asc') {
      return makeQuery({ ...state, orderByField: field, orderByDirection: direction });
    },
    limit(n: number) {
      return makeQuery({ ...state, limit: n });
    },
    startAfter(cursor: FakeDocSnap) {
      return makeQuery({ ...state, startAfterId: cursor.id });
    },
    async get() {
      assert.equal(state.collection, 'sessions');
      const ordered = [...sessions];
      if (state.orderByField === 'updatedAt') {
        ordered.sort((a, b) => {
          const cmp =
            state.orderByDirection === 'desc'
              ? b.updatedAt.localeCompare(a.updatedAt)
              : a.updatedAt.localeCompare(b.updatedAt);
          return cmp !== 0 ? cmp : a.sessionId.localeCompare(b.sessionId);
        });
      }
      let startIdx = 0;
      if (state.startAfterId !== null) {
        const idx = ordered.findIndex((s) => s.sessionId === state.startAfterId);
        startIdx = idx >= 0 ? idx + 1 : ordered.length;
      }
      const endIdx =
        state.limit !== null ? startIdx + Math.max(0, state.limit) : ordered.length;
      const slice = ordered.slice(startIdx, endIdx);
      const docs: FakeDocSnap[] = slice.map((item) => ({
        id: item.sessionId,
        data: () => item,
      }));
      calls.push({ ...state, returnedCount: docs.length });
      return { docs };
    },
  });

  const db = {
    collection(name: string) {
      return makeQuery({
        collection: name,
        orderByField: null,
        orderByDirection: null,
        limit: null,
        startAfterId: null,
      });
    },
  } as unknown as Firestore;

  return { db, calls };
}

test('FirestoreSessionStore.listSessions uses a single query of size limit when no filter is active', async () => {
  const sessions = Array.from({ length: 120 }, (_, i) => makeStoredSession(i));
  const { db, calls } = createFakeSessionsFirestore(sessions);
  const store = new FirestoreSessionStore('test-project', 'test-db', { db });

  const defaultResult = await store.listSessions();
  assert.equal(defaultResult.length, 50);
  assert.equal(defaultResult[0]?.sessionId, sessions[0]?.sessionId);
  assert.equal(defaultResult[49]?.sessionId, sessions[49]?.sessionId);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    collection: 'sessions',
    orderByField: 'updatedAt',
    orderByDirection: 'desc',
    limit: 50,
    startAfterId: null,
    returnedCount: 50,
  });

  calls.length = 0;
  const allExplicit = await store.listSessions({ sentiment: 'all', unreadOnly: false, limit: 25 });
  assert.equal(allExplicit.length, 25);
  assert.equal(allExplicit[0]?.sessionId, sessions[0]?.sessionId);
  assert.equal(allExplicit[24]?.sessionId, sessions[24]?.sessionId);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.limit, 25);
  assert.equal(calls[0]?.startAfterId, null);
});

test('FirestoreSessionStore.listSessions paginates via startAfter across pages for sentiment and unreadOnly filters', async () => {
  const sessions = Array.from({ length: 260 }, (_, i) => {
    // Indices 0..119: read positive non-note sessions (pushing all matches past both limit=50 and page 1=100)
    if (i < 120) {
      return makeStoredSession(i);
    }
    if (i === 125 || i === 210) {
      return makeStoredSession(i, { isNote: true, kind: 'note' });
    }
    if (i === 235) {
      // Legacy note doc with kind === 'note' and isNote omitted
      const legacy = makeStoredSession(i, { kind: 'note' });
      delete legacy.isNote;
      return legacy;
    }
    if (i === 130 || i === 205) {
      return makeStoredSession(i, {
        sentiments: ['negative'],
        primarySentiment: 'negative',
        read: false,
      });
    }
    if (i === 240) {
      return makeStoredSession(i, {
        sentiments: ['negative'],
        primarySentiment: 'negative',
        read: true,
      });
    }
    if (i === 180) {
      return makeStoredSession(i, { read: false });
    }
    return makeStoredSession(i);
  });

  const { db, calls } = createFakeSessionsFirestore(sessions);
  const store = new FirestoreSessionStore('test-project', 'test-db', { db });

  // 1. sentiment: 'notes' scans past page 1 and matches both isNote: true and legacy kind: 'note'
  const notes = await store.listSessions({ sentiment: 'notes', limit: 50 });
  assert.deepEqual(
    notes.map((s) => s.sessionId),
    [sessions[125]!.sessionId, sessions[210]!.sessionId, sessions[235]!.sessionId],
  );
  assert.equal(calls.length, 3);
  assert.equal(calls[0]?.startAfterId, null);
  assert.equal(calls[1]?.startAfterId, sessions[99]!.sessionId);
  assert.equal(calls[2]?.startAfterId, sessions[199]!.sessionId);

  // 2. sentiment: 'negative' returns matches beyond first 100 in updatedAt desc order
  calls.length = 0;
  const negatives = await store.listSessions({ sentiment: 'negative', limit: 50 });
  assert.deepEqual(
    negatives.map((s) => s.sessionId),
    [sessions[130]!.sessionId, sessions[205]!.sessionId, sessions[240]!.sessionId],
  );
  assert.equal(calls.length, 3);
  assert.equal(calls[1]?.startAfterId, sessions[99]!.sessionId);

  // 3. unreadOnly: true returns unread docs beyond first 100 in updatedAt desc order
  calls.length = 0;
  const unread = await store.listSessions({ unreadOnly: true, limit: 50 });
  assert.deepEqual(
    unread.map((s) => s.sessionId),
    [sessions[130]!.sessionId, sessions[180]!.sessionId, sessions[205]!.sessionId],
  );
  assert.equal(calls.length, 3);

  // 4. Combined filter (sentiment: 'negative' + unreadOnly: true)
  calls.length = 0;
  const unreadNegatives = await store.listSessions({
    sentiment: 'negative',
    unreadOnly: true,
    limit: 50,
  });
  assert.deepEqual(
    unreadNegatives.map((s) => s.sessionId),
    [sessions[130]!.sessionId, sessions[205]!.sessionId],
  );
  assert.equal(calls.length, 3);
});

test('FirestoreSessionStore.listSessions stops scanning once limit is met, collection ends, or scan cap is reached', async () => {
  // 1. Stops immediately once limit matches are collected without reading further pages
  {
    const matchIndices = new Set([2, 7, 11, 13, 15, 17, 19, 25, 35, 45]);
    const sessions = Array.from({ length: 100 }, (_, i) =>
      makeStoredSession(i, matchIndices.has(i) ? { isNote: true, kind: 'note' } : {}),
    );
    const { db, calls } = createFakeSessionsFirestore(sessions);
    const store = new FirestoreSessionStore('test-project', 'test-db', {
      db,
      filterBatchSize: 10,
      maxFilterScan: 100,
    });

    const result = await store.listSessions({ sentiment: 'notes', limit: 5 });
    assert.deepEqual(
      result.map((s) => s.sessionId),
      [2, 7, 11, 13, 15].map((i) => sessions[i]!.sessionId),
    );
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.startAfterId, null);
    assert.equal(calls[1]?.startAfterId, sessions[9]!.sessionId);
  }

  // 2. Stops when collection ends on a partial page (no redundant empty trailing query)
  {
    const sessions = Array.from({ length: 25 }, (_, i) =>
      makeStoredSession(i, i === 12 || i === 24 ? { isNote: true, kind: 'note' } : {}),
    );
    const { db, calls } = createFakeSessionsFirestore(sessions);
    const store = new FirestoreSessionStore('test-project', 'test-db', {
      db,
      filterBatchSize: 10,
      maxFilterScan: 100,
    });

    const result = await store.listSessions({ sentiment: 'notes', limit: 50 });
    assert.deepEqual(
      result.map((s) => s.sessionId),
      [sessions[12]!.sessionId, sessions[24]!.sessionId],
    );
    assert.deepEqual(
      calls.map((c) => c.returnedCount),
      [10, 10, 5],
    );
  }

  // 3. Terminates cleanly when collection size is an exact multiple of batchSize or empty
  {
    const exactSessions = Array.from({ length: 20 }, (_, i) =>
      makeStoredSession(i, i === 19 ? { read: false } : {}),
    );
    const exactFake = createFakeSessionsFirestore(exactSessions);
    const exactStore = new FirestoreSessionStore('test-project', 'test-db', {
      db: exactFake.db,
      filterBatchSize: 10,
      maxFilterScan: 100,
    });
    const exactResult = await exactStore.listSessions({ unreadOnly: true, limit: 50 });
    assert.deepEqual(
      exactResult.map((s) => s.sessionId),
      [exactSessions[19]!.sessionId],
    );
    assert.deepEqual(
      exactFake.calls.map((c) => c.returnedCount),
      [10, 10, 0],
    );

    const emptyFake = createFakeSessionsFirestore([]);
    const emptyStore = new FirestoreSessionStore('test-project', 'test-db', {
      db: emptyFake.db,
      filterBatchSize: 10,
      maxFilterScan: 100,
    });
    const emptyResult = await emptyStore.listSessions({ sentiment: 'negative', limit: 50 });
    assert.deepEqual(emptyResult, []);
    assert.equal(emptyFake.calls.length, 1);
    assert.equal(emptyFake.calls[0]?.returnedCount, 0);
  }

  // 4. Stops at default scan cap (1,000 docs) so sparse filters never cause unbounded reads
  {
    const totalDocs = DEFAULT_LIST_SESSIONS_SCAN_CAP + 200;
    const sessions = Array.from({ length: totalDocs }, (_, i) =>
      makeStoredSession(
        i,
        i === 400 || i === DEFAULT_LIST_SESSIONS_SCAN_CAP - 1 || i >= DEFAULT_LIST_SESSIONS_SCAN_CAP
          ? { sentiments: ['negative'], primarySentiment: 'negative' }
          : {},
      ),
    );
    const { db, calls } = createFakeSessionsFirestore(sessions);
    const store = new FirestoreSessionStore('test-project', 'test-db', { db });

    const result = await store.listSessions({ sentiment: 'negative', limit: 50 });
    assert.deepEqual(
      result.map((s) => s.sessionId),
      [sessions[400]!.sessionId, sessions[DEFAULT_LIST_SESSIONS_SCAN_CAP - 1]!.sessionId],
    );
    const totalScanned = calls.reduce((sum, c) => sum + c.returnedCount, 0);
    assert.equal(totalScanned, DEFAULT_LIST_SESSIONS_SCAN_CAP);
    assert.equal(calls.length, 10);
  }

  // 5. Clamps final page size to remaining scan budget when scan cap is not a multiple of batchSize
  {
    const sessions = Array.from({ length: 50 }, (_, i) =>
      makeStoredSession(i, i === 24 || i === 25 ? { read: false } : {}),
    );
    const { db, calls } = createFakeSessionsFirestore(sessions);
    const store = new FirestoreSessionStore('test-project', 'test-db', {
      db,
      filterBatchSize: 10,
      maxFilterScan: 25,
    });

    const result = await store.listSessions({ unreadOnly: true, limit: 50 });
    assert.deepEqual(
      result.map((s) => s.sessionId),
      [sessions[24]!.sessionId],
    );
    assert.deepEqual(
      calls.map((c) => c.limit),
      [10, 10, 5],
    );
    assert.equal(
      calls.reduce((sum, c) => sum + c.returnedCount, 0),
      25,
    );
  }
});

test('GET /og-ai.png serves a 1200x630 PNG and / OpenGraph tags point to https://loc-phan.com/og-ai.png', async () => {
  const store = new MockSessionStore();
  const modelClient: ModelClient = {
    configured: false,
    async generateTurn() {
      throw new Error('not called');
    },
  };

  const app = createApp({
    config: makeTestConfig(),
    modelClient,
    store,
    systemInstruction: 'Test system prompt.',
    rateLimiter: new ChatRateLimiter({ perMinuteLimit: 20, perHourLimit: 40, dailyLimit: 100 }),
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. /og-ai.png is served as 200 image/png with valid PNG signature and 1200x630 IHDR dimensions
    const imgRes = await fetch(`${baseUrl}/og-ai.png`);
    assert.equal(imgRes.status, 200);
    assert.match(imgRes.headers.get('content-type') ?? '', /^image\/png\b/i);
    const imgBuf = Buffer.from(await imgRes.arrayBuffer());
    assert.ok(imgBuf.length > 24 && imgBuf.length < 300 * 1024, `Unexpected og-ai.png size: ${imgBuf.length}`);
    assert.deepEqual(
      imgBuf.subarray(0, 8),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    assert.equal(imgBuf.subarray(12, 16).toString('ascii'), 'IHDR');
    assert.equal(imgBuf.readUInt32BE(16), 1200);
    assert.equal(imgBuf.readUInt32BE(20), 630);

    // 2. / HTML references https://loc-phan.com/og-ai.png for og:image and twitter:image
    const rootRes = await fetch(`${baseUrl}/`);
    assert.equal(rootRes.status, 200);
    const rootHtml = await rootRes.text();
    assert.match(rootHtml, /<meta\s+property="og:image"\s+content="https:\/\/loc-phan\.com\/og-ai\.png">/);
    assert.match(rootHtml, /<meta\s+property="og:image:type"\s+content="image\/png">/);
    assert.match(rootHtml, /<meta\s+property="og:image:width"\s+content="1200">/);
    assert.match(rootHtml, /<meta\s+property="og:image:height"\s+content="630">/);
    assert.match(rootHtml, /<meta\s+property="og:image:alt"\s+content="[^"]+">/);
    assert.match(rootHtml, /<meta\s+name="twitter:image"\s+content="https:\/\/loc-phan\.com\/og-ai\.png">/);

    // 3. /portfolio/ HTML retains the classic light-theme og.jpg preview and canonical URLs
    const portfolioRes = await fetch(`${baseUrl}/portfolio/`);
    assert.equal(portfolioRes.status, 200);
    const portfolioHtml = await portfolioRes.text();
    assert.match(portfolioHtml, /<link\s+rel="canonical"\s+href="https:\/\/loc-phan\.com\/portfolio\/">/);
    assert.match(portfolioHtml, /<meta\s+property="og:url"\s+content="https:\/\/loc-phan\.com\/portfolio\/">/);
    assert.match(portfolioHtml, /<meta\s+property="og:image"\s+content="https:\/\/loc-phan\.com\/portfolio\/assets\/img\/og\.jpg">/);
    assert.match(portfolioHtml, /<meta\s+name="twitter:image"\s+content="https:\/\/loc-phan\.com\/portfolio\/assets\/img\/og\.jpg">/);

    // 4. /portfolio/assets/img/og.jpg is served as 200 image/jpeg
    const classicOgRes = await fetch(`${baseUrl}/portfolio/assets/img/og.jpg`);
    assert.equal(classicOgRes.status, 200);
    assert.match(classicOgRes.headers.get('content-type') ?? '', /^image\/jpeg\b/i);

    // 5. Removed /static and /static/ routes return 404 on the real public directory
    const removedStaticRes = await fetch(`${baseUrl}/static`, { redirect: 'manual' });
    assert.equal(removedStaticRes.status, 404);
    const removedStaticSlashRes = await fetch(`${baseUrl}/static/`, { redirect: 'manual' });
    assert.equal(removedStaticSlashRes.status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Root HTML rewrites CSS/JS assets with 8-hex SHA-256 hashes, CSS/JS use no-cache with ETag/304, and non-code assets keep max-age=3600', async () => {
  const store = new MockSessionStore();
  const modelClient: ModelClient = {
    configured: false,
    async generateTurn() {
      throw new Error('not called');
    },
  };

  const config = makeTestConfig();
  const app = createApp({
    config,
    modelClient,
    store,
    systemInstruction: 'Test system prompt.',
    rateLimiter: new ChatRateLimiter({ perMinuteLimit: 20, perHourLimit: 40, dailyLimit: 100 }),
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const publicDir = path.join(config.rootDir, 'public');
    const assets = ['styles.css', 'sound-engine.js', 'dots-engine.js', 'chat-client.js'] as const;
    const expectedHashes = new Map<string, string>();
    for (const asset of assets) {
      const hash = crypto
        .createHash('sha256')
        .update(fs.readFileSync(path.join(publicDir, asset)))
        .digest('hex')
        .slice(0, 8);
      assert.match(hash, /^[0-9a-f]{8}$/);
      expectedHashes.set(asset, hash);
    }

    // 1. GET / and GET /index.html return no-cache, preserve security headers, and include ?v=<8-hex>
    for (const htmlPath of ['/', '/index.html']) {
      const res = await fetch(`${baseUrl}${htmlPath}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-cache');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'self'/);

      const html = await res.text();
      for (const asset of assets) {
        const hash = expectedHashes.get(asset)!;
        const escapedAsset = asset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        assert.match(
          html,
          new RegExp(`"/${escapedAsset}\\?v=${hash}"`),
          `Expected ${htmlPath} to rewrite /${asset} with ?v=${hash}`,
        );
      }
    }

    // 2. public/index.html on disk stays unversioned for local static opening
    const diskHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
    for (const asset of assets) {
      assert.ok(diskHtml.includes(`"/${asset}"`), `Expected public/index.html on disk to keep /${asset}`);
      assert.ok(!diskHtml.includes(`"/${asset}?v=`), `Expected public/index.html on disk not to contain ?v= for ${asset}`);
    }

    // 3. CSS and JS assets return Cache-Control: no-cache + ETag, and 304 when If-None-Match matches
    for (const asset of ['styles.css', 'dots-engine.js', 'chat-client.js', 'sound-engine.js']) {
      const hash = expectedHashes.get(asset)!;
      for (const urlPath of [`/${asset}`, `/${asset}?v=${hash}`]) {
        const res = await fetch(`${baseUrl}${urlPath}`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'no-cache');
        const etag = res.headers.get('etag');
        assert.ok(etag && etag.length > 0, `Expected ETag on ${urlPath}`);
        await res.text();

        const revalRes = await rawHttpRequest(port, 'GET', urlPath, {
          'If-None-Match': etag,
        });
        assert.equal(revalRes.statusCode, 304, `Expected 304 for ${urlPath} with matching If-None-Match`);
        assert.equal(revalRes.headers['cache-control'], 'no-cache');
      }
    }

    // 4. Non-code static assets keep Cache-Control: public, max-age=3600
    for (const staticAsset of ['/og-ai.png', '/robots.txt']) {
      const res = await fetch(`${baseUrl}${staticAsset}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=3600');
      await res.arrayBuffer();
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Root page preloads self-hosted Fraunces font and styles .brand with Fraunces serif', async () => {
  const store = new MockSessionStore();
  const modelClient: ModelClient = {
    configured: false,
    async generateTurn() {
      throw new Error('not called');
    },
  };

  const config = makeTestConfig();
  const app = createApp({
    config,
    modelClient,
    store,
    systemInstruction: 'Test system prompt.',
    rateLimiter: new ChatRateLimiter({ perMinuteLimit: 20, perHourLimit: 40, dailyLimit: 100 }),
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-security-policy') ?? '', /font-src 'self'/);
    const html = await htmlRes.text();
    assert.match(
      html,
      /<link\s+rel="preload"\s+as="font"\s+type="font\/woff2"\s+href="\/portfolio\/assets\/fonts\/fraunces-latin\.woff2"\s+crossorigin>/,
      'Expected / to preload /portfolio/assets/fonts/fraunces-latin.woff2 with crossorigin',
    );

    const fontRes = await fetch(`${baseUrl}/portfolio/assets/fonts/fraunces-latin.woff2`);
    assert.equal(fontRes.status, 200);
    assert.match(fontRes.headers.get('content-type') ?? '', /^font\/woff2\b/);
    assert.equal(fontRes.headers.get('cache-control'), 'public, max-age=3600');
    const fontBytes = new Uint8Array(await fontRes.arrayBuffer());
    assert.ok(fontBytes.byteLength > 10_000, 'Expected non-empty Fraunces woff2 font file');

    const cssRes = await fetch(`${baseUrl}/styles.css`);
    assert.equal(cssRes.status, 200);
    const css = await cssRes.text();
    assert.match(css, /@font-face\s*\{[\s\S]*?font-family:\s*"Fraunces"[\s\S]*?url\("\/portfolio\/assets\/fonts\/fraunces-latin\.woff2"\)\s+format\("woff2-variations"\)/);
    assert.match(css, /--serif:\s*"Fraunces"/);
    assert.match(css, /\.brand\s*\{[\s\S]*?font-family:\s*var\(--serif\)[\s\S]*?font-variation-settings:\s*"SOFT"\s+0,\s*"WONK"\s+1;/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Root and admin pages serve Halftone Sphere /favicon.svg and inline topbar mark', async () => {
  const store = new MockSessionStore();
  const modelClient: ModelClient = {
    configured: false,
    async generateTurn() {
      throw new Error('not called');
    },
  };

  const config = makeTestConfig();
  const app = createApp({
    config,
    modelClient,
    store,
    systemInstruction: 'Test system prompt.',
    rateLimiter: new ChatRateLimiter({ perMinuteLimit: 20, perHourLimit: 40, dailyLimit: 100 }),
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /<link\s+rel="icon"\s+type="image\/svg\+xml"\s+href="\/favicon\.svg">/);
    assert.match(html, /<svg\s+class="brand__dot"[^>]*>/);
    const circleMatches = html.match(/<circle\s+class="hs-(?:core|body)"/g) ?? [];
    assert.equal(circleMatches.length, 33, 'Expected 33 Halftone Sphere dots in inline brand mark');

    const adminRes = await fetch(`${baseUrl}/admin`);
    assert.equal(adminRes.status, 200);
    const adminHtml = await adminRes.text();
    assert.match(adminHtml, /<link\s+rel="icon"\s+type="image\/svg\+xml"\s+href="\/favicon\.svg">/);

    const favRes = await fetch(`${baseUrl}/favicon.svg`);
    assert.equal(favRes.status, 200);
    assert.match(favRes.headers.get('content-type') ?? '', /^image\/svg\+xml\b/);
    const favSvg = await favRes.text();
    assert.match(favSvg, /<svg\b/);
    assert.equal((favSvg.match(/<circle\b/g) ?? []).length, 33, 'Expected 33 Halftone Sphere dots in /favicon.svg');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

