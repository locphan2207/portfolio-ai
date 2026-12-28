import crypto from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import {
  getFirestore,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';

export type CharacterId = 'cat' | 'reindeer';
export type Sentiment = 'positive' | 'negative' | 'neutral';
export type SavedSentiment = 'positive' | 'negative';
export type PrimarySentiment = 'positive' | 'negative' | 'mixed';
export type SummarySentiment = 'positive' | 'negative' | 'mixed' | 'neutral';
export type SessionKind = 'sentiment' | 'note';
export type AdminSessionFilter = 'all' | PrimarySentiment | 'notes';
export type Emotion = 'neutral' | 'love' | 'laughing' | 'excited' | 'surprised' | 'crying' | 'sleepy';

export const VISITOR_EMOTIONS = ['love', 'like', 'normal', 'dislike', 'hate'] as const;
export type VisitorEmotion = (typeof VISITOR_EMOTIONS)[number];

export const SESSION_TOPICS = [
  'recruiting',
  'experience',
  'projects',
  'note',
  'feedback',
  'casual',
] as const;
export type SessionTopic = (typeof SESSION_TOPICS)[number];

export const DEFAULT_DIGEST_TIMEZONE = 'America/Los_Angeles';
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

export interface SessionSummaryRecord {
  sessionId: string;
  character: CharacterId;
  dateKey: string;
  createdAt: string;
  updatedAt: string;
  summary: string;
  sentiments: Sentiment[];
  primarySentiment: SummarySentiment;
  visitorEmotions: VisitorEmotion[];
  primaryVisitorEmotion: VisitorEmotion;
  topics: SessionTopic[];
  primaryTopic: SessionTopic;
  isNote: boolean;
  noteContact?: string;
  flagged: boolean;
  turnCount: number;
}

export interface RecordSessionSummaryInput {
  sessionId: string;
  character: CharacterId;
  sentiment: Sentiment;
  visitorEmotion: VisitorEmotion;
  topic: SessionTopic;
  summary: string;
  isNote?: boolean;
  noteContact?: string;
  flagged: boolean;
  timeZone?: string;
  nowIso?: string;
}

export interface DailyDigestRecord {
  dateKey: string;
  timeZone: string;
  sentAt: string;
  recipient: string;
  totalSessions: number;
  totalTurns: number;
  notesCount: number;
  flaggedCount: number;
  sentimentCounts: Record<SummarySentiment, number>;
  emotionCounts: Record<VisitorEmotion, number>;
  topicCounts: Record<SessionTopic, number>;
  characterCounts: Record<CharacterId, number>;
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
  recordSessionSummary(input: RecordSessionSummaryInput): Promise<void>;
  listSessionSummariesByDate(dateKey: string): Promise<SessionSummaryRecord[]>;
  getDailyDigest(dateKey: string): Promise<DailyDigestRecord | null>;
  saveDailyDigest(record: DailyDigestRecord): Promise<void>;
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

export function hasActiveSessionFilter(query: ListSessionsQuery): boolean {
  return Boolean(query.unreadOnly || (query.sentiment && query.sentiment !== 'all'));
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

export const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function formatDateKey(
  isoOrDate: string | Date,
  timeZone = DEFAULT_DIGEST_TIMEZONE,
): string {
  const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function computeSummaryPrimarySentiment(sentiments: readonly Sentiment[]): SummarySentiment {
  const hasPos = sentiments.includes('positive');
  const hasNeg = sentiments.includes('negative');
  if (hasPos && hasNeg) return 'mixed';
  if (hasNeg) return 'negative';
  if (hasPos) return 'positive';
  return 'neutral';
}

const EMOTION_INTENSITY_PRIORITY: readonly VisitorEmotion[] = [
  'hate',
  'love',
  'dislike',
  'like',
  'normal',
];

export function computePrimaryVisitorEmotion(
  emotions: readonly VisitorEmotion[],
): VisitorEmotion {
  const nonNormal = emotions.filter((e) => e !== 'normal');
  if (nonNormal.length === 0) return 'normal';

  const counts = new Map<VisitorEmotion, number>();
  for (const e of nonNormal) {
    counts.set(e, (counts.get(e) ?? 0) + 1);
  }

  let best: VisitorEmotion = 'normal';
  let bestCount = -1;
  for (const candidate of EMOTION_INTENSITY_PRIORITY) {
    const count = counts.get(candidate) ?? 0;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

const TOPIC_PRIORITY: readonly SessionTopic[] = [
  'recruiting',
  'feedback',
  'projects',
  'experience',
  'note',
  'casual',
];

export function computePrimaryTopic(
  topics: readonly SessionTopic[],
  isNote: boolean,
): SessionTopic {
  if (isNote) return 'note';
  const nonCasual = topics.filter((t) => t !== 'casual');
  if (nonCasual.length === 0) return 'casual';

  const counts = new Map<SessionTopic, number>();
  for (const t of nonCasual) {
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }

  let best: SessionTopic = 'casual';
  let bestCount = -1;
  for (const candidate of TOPIC_PRIORITY) {
    const count = counts.get(candidate) ?? 0;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

export function mergeSessionSummaryRecord(
  existing: SessionSummaryRecord | null,
  input: RecordSessionSummaryInput,
): SessionSummaryRecord {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const timeZone = input.timeZone ?? DEFAULT_DIGEST_TIMEZONE;
  const nextSentiments: Sentiment[] = existing ? [...existing.sentiments] : [];
  const nextEmotions: VisitorEmotion[] = existing ? [...existing.visitorEmotions] : [];
  const nextTopics: SessionTopic[] = existing ? [...existing.topics] : [];

  if (nextSentiments.length < MAX_STORED_MESSAGES) {
    nextSentiments.push(input.sentiment);
  }
  if (nextEmotions.length < MAX_STORED_MESSAGES) {
    nextEmotions.push(input.visitorEmotion);
  }
  if (nextTopics.length < MAX_STORED_MESSAGES) {
    nextTopics.push(input.topic);
  }

  const mergedIsNote = Boolean(existing?.isNote || input.isNote);
  const resolvedContact =
    sanitizeNoteContact(input.noteContact) ?? sanitizeNoteContact(existing?.noteContact);
  const summaryText = (
    input.summary ||
    existing?.summary ||
    (mergedIsNote ? 'Visitor note for Loc' : 'Visitor chat session')
  )
    .trim()
    .slice(0, 240);

  return {
    sessionId: input.sessionId,
    character: existing?.character ?? input.character,
    dateKey: existing?.dateKey ?? formatDateKey(nowIso, timeZone),
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    summary: summaryText,
    sentiments: nextSentiments,
    primarySentiment: computeSummaryPrimarySentiment(nextSentiments),
    visitorEmotions: nextEmotions,
    primaryVisitorEmotion: computePrimaryVisitorEmotion(nextEmotions),
    topics: nextTopics,
    primaryTopic: computePrimaryTopic(nextTopics, mergedIsNote),
    isNote: mergedIsNote,
    ...(resolvedContact ? { noteContact: resolvedContact } : {}),
    flagged: Boolean(existing?.flagged || input.flagged),
    turnCount: (existing?.turnCount ?? 0) + 1,
  };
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

export const DEFAULT_LIST_SESSIONS_BATCH_SIZE = 100;
export const DEFAULT_LIST_SESSIONS_SCAN_CAP = 1000;

export interface FirestoreSessionStoreOptions {
  db?: Firestore;
  filterBatchSize?: number;
  maxFilterScan?: number;
}

export class FirestoreSessionStore implements SessionStore {
  readonly enabled = true;
  private readonly db: Firestore;
  private readonly filterBatchSize: number;
  private readonly maxFilterScan: number;

  constructor(
    projectId: string,
    databaseId: string,
    options: FirestoreSessionStoreOptions = {},
  ) {
    if (options.db) {
      this.db = options.db;
    } else {
      const app = ensureFirebaseAdminApp(projectId);
      this.db = getFirestore(app, databaseId);
    }
    const rawBatchSize =
      typeof options.filterBatchSize === 'number' && Number.isFinite(options.filterBatchSize)
        ? Math.trunc(options.filterBatchSize)
        : DEFAULT_LIST_SESSIONS_BATCH_SIZE;
    const rawMaxScan =
      typeof options.maxFilterScan === 'number' && Number.isFinite(options.maxFilterScan)
        ? Math.trunc(options.maxFilterScan)
        : DEFAULT_LIST_SESSIONS_SCAN_CAP;
    this.filterBatchSize = Math.max(1, rawBatchSize);
    this.maxFilterScan = Math.max(1, rawMaxScan);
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

  async recordSessionSummary(input: RecordSessionSummaryInput): Promise<void> {
    if (!UUID_V4_REGEX.test(input.sessionId)) return;
    const ref = this.db.collection('session_summaries').doc(input.sessionId);
    const snap = await ref.get();
    const existing = snap.exists ? (snap.data() as SessionSummaryRecord) : null;
    const merged = mergeSessionSummaryRecord(existing, input);
    await ref.set(merged);
  }

  async listSessionSummariesByDate(dateKey: string): Promise<SessionSummaryRecord[]> {
    if (!DATE_KEY_REGEX.test(dateKey)) return [];
    const snap = await this.db
      .collection('session_summaries')
      .where('dateKey', '==', dateKey)
      .get();

    return snap.docs
      .map((d) => d.data() as SessionSummaryRecord)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getDailyDigest(dateKey: string): Promise<DailyDigestRecord | null> {
    if (!DATE_KEY_REGEX.test(dateKey)) return null;
    const snap = await this.db.collection('daily_digests').doc(dateKey).get();
    return snap.exists ? (snap.data() as DailyDigestRecord) : null;
  }

  async saveDailyDigest(record: DailyDigestRecord): Promise<void> {
    if (!DATE_KEY_REGEX.test(record.dateKey)) return;
    await this.db.collection('daily_digests').doc(record.dateKey).set(record);
  }

  async listSessions(query: ListSessionsQuery = {}): Promise<StoredSession[]> {
    const rawLimit =
      typeof query.limit === 'number' && Number.isFinite(query.limit)
        ? Math.trunc(query.limit)
        : 50;
    const limit = Math.min(Math.max(rawLimit, 1), 100);
    const sessionsRef = this.db.collection('sessions');

    if (!hasActiveSessionFilter(query)) {
      const snap = await sessionsRef
        .orderBy('updatedAt', 'desc')
        .limit(limit)
        .get();
      return snap.docs.map((d) => d.data() as StoredSession);
    }

    const results: StoredSession[] = [];
    const maxScan = this.maxFilterScan;
    const batchSize = this.filterBatchSize;
    let scanned = 0;
    let lastDoc: QueryDocumentSnapshot | null = null;

    while (results.length < limit && scanned < maxScan) {
      const pageLimit = Math.min(batchSize, maxScan - scanned);
      let pageQuery = sessionsRef
        .orderBy('updatedAt', 'desc')
        .limit(pageLimit);
      if (lastDoc) {
        pageQuery = pageQuery.startAfter(lastDoc);
      }

      const snap = await pageQuery.get();
      if (snap.docs.length === 0) {
        break;
      }

      scanned += snap.docs.length;
      for (const doc of snap.docs) {
        const item = doc.data() as StoredSession;
        if (matchesSessionFilter(item, query)) {
          results.push(item);
          if (results.length >= limit) {
            break;
          }
        }
      }

      if (snap.docs.length < pageLimit) {
        break;
      }

      lastDoc = snap.docs[snap.docs.length - 1] ?? null;
      if (!lastDoc) {
        break;
      }
    }

    return results;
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

  async recordSessionSummary(): Promise<void> {
    return;
  }

  async listSessionSummariesByDate(): Promise<SessionSummaryRecord[]> {
    return [];
  }

  async getDailyDigest(): Promise<DailyDigestRecord | null> {
    return null;
  }

  async saveDailyDigest(): Promise<void> {
    return;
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
