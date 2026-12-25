import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../server/index.js';
import { sanitizeCardUrl, type AppConfig } from '../server/config.js';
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
  computePrimarySentiment,
  isSubstantiveSentiment,
  matchesSessionFilter,
  MAX_NOTE_CONTACT_CHARS,
  sanitizeNoteContact,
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
  assert.equal(fallback.visual, null);
  assert.deepEqual(fallback.cards, []);
  assert.deepEqual(fallback.followUps, []);
  assert.match(fallback.reply, /respectful/i);
  assert.match(fallback.reply, /locphan2207@gmail\.com/);
});
