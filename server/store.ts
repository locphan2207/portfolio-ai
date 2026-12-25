import crypto from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export type CharacterId = 'cat' | 'reindeer';
export type Sentiment = 'positive' | 'negative' | 'neutral';
export type SavedSentiment = 'positive' | 'negative';
export type PrimarySentiment = 'positive' | 'negative' | 'mixed';
export type SessionKind = 'sentiment' | 'note';
export type AdminSessionFilter = 'all' | PrimarySentiment | 'notes';
export type Emotion = 'neutral' | 'love' | 'laughing' | 'excited' | 'surprised' | 'crying' | 'sleepy';

export const MAX_NOTE_CONTACT_CHARS = 160;

export interface StoredMessage {
  role: 'user' | 'assistant';
  content: string;
  sentiment?: Sentiment;
  emotion?: Emotion;
  ts: string;
}

export interface StoredSession {
  sessionId: string;
  character: CharacterId;
  createdAt: string;
  updatedAt: string;
  sentiments: SavedSentiment[];
  primarySentiment: PrimarySentiment;
  kind?: SessionKind;
  isNote?: boolean;
  noteContact?: string;
  summary: string;
  messageCount: number;
  messages: StoredMessage[];
  read: boolean;
}

export interface SaveTurnInput {
  sessionId: string;
  character: CharacterId;
  userMessage: string;
  assistantReply: string;
  sentiment: Sentiment;
  emotion: Emotion;
  summary: string;
  isNote?: boolean;
  noteContact?: string;
  nowIso?: string;
}

export interface ListSessionsQuery {
  sentiment?: AdminSessionFilter;
  unreadOnly?: boolean;
  limit?: number;
}

export interface SessionStore {
  readonly enabled: boolean;
  hasSession(sessionId: string): Promise<boolean>;
  saveTurnIfFlagged(input: SaveTurnInput): Promise<{ saved: boolean; capped: boolean }>;
  listSessions(query?: ListSessionsQuery): Promise<StoredSession[]>;
  updateReadStatus(sessionId: string, read: boolean): Promise<boolean>;
  deleteSession(sessionId: string): Promise<boolean>;
}

export const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MAX_STORED_MESSAGES = 20;
const MAX_STORED_BYTES = 32 * 1024;

const TRIVIAL_GREETINGS = new Set([
  'hi',
  'hey',
  'hello',
  'yo',
  'sup',
  'hola',
  'ok',
  'okay',
  'k',
  'thanks',
  'thank you',
  'thx',
  'ty',
  'bye',
  'goodbye',
  'cool',
  'nice',
]);

export function isTrivialGreeting(text: string): boolean {
  const normalized = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized.length === 0 || TRIVIAL_GREETINGS.has(normalized);
}

export function isSubstantiveSentiment(sentiment: Sentiment, userMessage: string): sentiment is SavedSentiment {
  if (sentiment !== 'positive' && sentiment !== 'negative') return false;
  return !isTrivialGreeting(userMessage);
}

export function sanitizeNoteContact(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NOTE_CONTACT_CHARS)
    .trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

export function isNoteSession(item: Pick<StoredSession, 'kind' | 'isNote'>): boolean {
  return item.isNote === true || item.kind === 'note';
}

export function matchesSessionFilter(item: StoredSession, query: ListSessionsQuery): boolean {
  if (query.unreadOnly && item.read) return false;
  if (query.sentiment && query.sentiment !== 'all') {
    if (query.sentiment === 'notes') {
      return isNoteSession(item);
    }
    if (item.primarySentiment !== query.sentiment) {
      return false;
    }
  }
  return true;
}

export function computePrimarySentiment(sentiments: SavedSentiment[]): PrimarySentiment {
  const hasPos = sentiments.includes('positive');
  const hasNeg = sentiments.includes('negative');
  if (hasPos && hasNeg) return 'mixed';
  return hasNeg ? 'negative' : 'positive';
}

export function signSessionToken(sessionId: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(sessionId.toLowerCase()).digest('hex');
}

export function verifySessionToken(
  sessionId: string,
  token: string | undefined,
  secret: string,
): boolean {
  if (!token || typeof token !== 'string') return false;
  const expected = signSessionToken(sessionId, secret);
  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function ensureFirebaseAdminApp(projectId?: string | null) {
  const existing = getApps();
  if (existing.length > 0 && existing[0]) {
    return existing[0];
  }
  return projectId ? initializeApp({ projectId }) : initializeApp();
}

export class FirestoreSessionStore implements SessionStore {
  readonly enabled = true;
  private readonly db: Firestore;

  constructor(projectId: string, databaseId: string) {
    const app = ensureFirebaseAdminApp(projectId);
    this.db = getFirestore(app, databaseId);
  }

  async hasSession(sessionId: string): Promise<boolean> {
    if (!UUID_V4_REGEX.test(sessionId)) return false;
    const snap = await this.db.collection('sessions').doc(sessionId).get();
    return snap.exists;
  }

  async saveTurnIfFlagged(input: SaveTurnInput): Promise<{ saved: boolean; capped: boolean }> {
    const ref = this.db.collection('sessions').doc(input.sessionId);
    const snap = await ref.get();
    const existing = snap.exists ? (snap.data() as StoredSession) : null;

    const isNote = Boolean(input.isNote);
    const substantive = isNote || isSubstantiveSentiment(input.sentiment, input.userMessage);
    if (!existing && !substantive) {
      return { saved: false, capped: false };
    }

    const nowIso = input.nowIso ?? new Date().toISOString();
    const nextMessages: StoredMessage[] = existing ? [...existing.messages] : [];
    const nextSentiments: SavedSentiment[] = existing ? [...existing.sentiments] : [];

    if (isSubstantiveSentiment(input.sentiment, input.userMessage) && nextSentiments.length < MAX_STORED_MESSAGES) {
      nextSentiments.push(input.sentiment);
    } else if (isNote && nextSentiments.length === 0) {
      nextSentiments.push('positive');
    }

    const appended: StoredMessage[] = [
      {
        role: 'user',
        content: input.userMessage.slice(0, 500),
        sentiment: input.sentiment,
        ts: nowIso,
      },
      {
        role: 'assistant',
        content: input.assistantReply.slice(0, 2500),
        emotion: input.emotion,
        ts: nowIso,
      },
    ];

    let capped = false;
    if (nextMessages.length + appended.length > MAX_STORED_MESSAGES) {
      capped = true;
    } else {
      nextMessages.push(...appended);
    }

    const mergedIsNote = Boolean(existing?.isNote || existing?.kind === 'note' || isNote);
    const resolvedContact =
      sanitizeNoteContact(input.noteContact) ?? sanitizeNoteContact(existing?.noteContact);

    const doc: StoredSession = {
      sessionId: input.sessionId,
      character: existing?.character ?? input.character,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      sentiments: nextSentiments.length > 0 ? nextSentiments : ['positive'],
      primarySentiment: computePrimarySentiment(
        nextSentiments.length > 0 ? nextSentiments : ['positive'],
      ),
      kind: mergedIsNote ? 'note' : 'sentiment',
      isNote: mergedIsNote,
      ...(resolvedContact ? { noteContact: resolvedContact } : {}),
      summary: (input.summary || existing?.summary || (mergedIsNote ? 'Visitor note for Loc' : 'Visitor feedback session')).slice(0, 240),
      messageCount: nextMessages.length,
      messages: nextMessages,
      read: existing ? existing.read : false,
    };

    const byteSize = Buffer.byteLength(JSON.stringify(doc), 'utf8');
    if (byteSize > MAX_STORED_BYTES) {
      return { saved: Boolean(existing), capped: true };
    }

    await ref.set(doc);
    return { saved: true, capped };
  }

  async listSessions(query: ListSessionsQuery = {}): Promise<StoredSession[]> {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
    const snap = await this.db
      .collection('sessions')
      .orderBy('updatedAt', 'desc')
      .limit(limit)
      .get();

    const items = snap.docs.map((d) => d.data() as StoredSession);
    return items.filter((item) => matchesSessionFilter(item, query));
  }

  async updateReadStatus(sessionId: string, read: boolean): Promise<boolean> {
    if (!UUID_V4_REGEX.test(sessionId)) return false;
    const ref = this.db.collection('sessions').doc(sessionId);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.update({ read, updatedAt: new Date().toISOString() });
    return true;
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    if (!UUID_V4_REGEX.test(sessionId)) return false;
    const ref = this.db.collection('sessions').doc(sessionId);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }
}

export class DisabledSessionStore implements SessionStore {
  readonly enabled = false;

  async hasSession(): Promise<boolean> {
    return false;
  }

  async saveTurnIfFlagged(): Promise<{ saved: boolean; capped: boolean }> {
    return { saved: false, capped: false };
  }

  async listSessions(): Promise<StoredSession[]> {
    return [];
  }

  async updateReadStatus(): Promise<boolean> {
    return false;
  }

  async deleteSession(): Promise<boolean> {
    return false;
  }
}
