import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, Type, type Schema } from '@google/genai';
import { z } from 'zod';
import { sanitizeCardUrl, type AppConfig } from './config.js';
import {
  isSubstantiveSentiment,
  MAX_NOTE_CONTACT_CHARS,
  sanitizeNoteContact,
  SESSION_TOPICS,
  signSessionToken,
  UUID_V4_REGEX,
  verifySessionToken,
  VISITOR_EMOTIONS,
  type CharacterId,
  type Emotion,
  type Sentiment,
  type SessionStore,
  type SessionTopic,
  type VisitorEmotion,
} from './store.js';

export const CHAT_VISUALS = [
  'google-system',
  'career-timeline',
  'agentic-system',
  'ml-serving',
  'aurelian-architecture',
  'meridian-architecture',
  'kanji-card-architecture',
  'vitrine-architecture',
  'meta-architecture',
] as const;

export type ChatVisual = (typeof CHAT_VISUALS)[number];

export interface ChatCard {
  kicker: string;
  title: string;
  desc: string;
  url: string | null;
}

export interface ModelTurnInput {
  character: CharacterId;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  systemInstruction: string;
}

export interface ModelTurnOutput {
  reply: string;
  sentiment: Sentiment;
  emotion: Emotion;
  visitorEmotion?: VisitorEmotion;
  topic?: SessionTopic;
  summary: string;
  visual: ChatVisual | null;
  cards: ChatCard[];
  followUps: string[];
}

export interface ModelClient {
  readonly configured: boolean;
  generateTurn(input: ModelTurnInput): Promise<ModelTurnOutput>;
}

export interface ChatApiResponse {
  reply: string;
  sentiment: Sentiment;
  emotion: Emotion;
  shouldSave: boolean;
  sessionToken: string;
  visual: ChatVisual | null;
  cards: ChatCard[];
  followUps: string[];
}

export interface NoteApiResponse {
  ok: true;
  saved: boolean;
  emotion: 'love';
  reply: string;
  sessionToken: string;
}

export const MAX_USER_MESSAGE_CHARS = 500;
export const MAX_ASSISTANT_REPLY_CHARS = 2500;
export const MAX_USER_TURNS_PER_SESSION = 12;
// Must exceed MAX_USER_TURNS_PER_SESSION * 2 so turn 13+ reaches the friendly 429 turn-limit check
// instead of failing Zod schema validation with a generic 400 payload error.
export const MAX_CHAT_REQUEST_MESSAGES = MAX_USER_TURNS_PER_SESSION * 2 + 16;
export const CONTEXT_WINDOW_MESSAGES = 8;
export const MAX_FOLLOW_UPS = 3;
export const MAX_FOLLOW_UP_CHARS = 72;

const EMOTIONS = [
  'neutral',
  'love',
  'laughing',
  'excited',
  'surprised',
  'crying',
  'sleepy',
] as const;

const SENTIMENTS = ['positive', 'negative', 'neutral'] as const;
const VALID_VISUALS = new Set<string>(CHAT_VISUALS);

export const ChatRequestSchema = z.object({
  sessionId: z.string().regex(UUID_V4_REGEX, 'sessionId must be a valid UUID v4'),
  sessionToken: z.string().max(128).optional(),
  character: z.enum(['cat', 'reindeer']),
  isNote: z.boolean().optional(),
  noteContact: z.string().max(MAX_NOTE_CONTACT_CHARS * 2).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(3000),
      }),
    )
    .min(1)
    .max(MAX_CHAT_REQUEST_MESSAGES),
});

export const NoteRequestSchema = z.object({
  sessionId: z.string().regex(UUID_V4_REGEX, 'sessionId must be a valid UUID v4'),
  sessionToken: z.string().max(128).optional(),
  character: z.enum(['cat', 'reindeer']).default('cat'),
  message: z.string(),
  contact: z.string().optional().default(''),
});

const ModelOutputSchema = z.object({
  reply: z.string().min(1),
  sentiment: z.enum(SENTIMENTS).default('neutral'),
  emotion: z.enum(EMOTIONS).default('neutral'),
  visitorEmotion: z.enum(VISITOR_EMOTIONS).optional().default('normal'),
  topic: z.enum(SESSION_TOPICS).optional().default('casual'),
  summary: z.string().default(''),
  visual: z.string().nullable().optional().default(null),
  cards: z
    .array(
      z.object({
        kicker: z.string().default(''),
        title: z.string().default(''),
        desc: z.string().default(''),
        url: z.string().nullable().optional(),
      }),
    )
    .default([]),
  followUps: z.array(z.string()).nullable().optional().default([]),
});

const VERTEX_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    reply: { type: Type.STRING },
    sentiment: { type: Type.STRING, enum: [...SENTIMENTS] },
    emotion: { type: Type.STRING, enum: [...EMOTIONS] },
    visitorEmotion: { type: Type.STRING, enum: [...VISITOR_EMOTIONS] },
    topic: { type: Type.STRING, enum: [...SESSION_TOPICS] },
    summary: { type: Type.STRING },
    visual: { type: Type.STRING, enum: [...CHAT_VISUALS], nullable: true },
    cards: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          kicker: { type: Type.STRING },
          title: { type: Type.STRING },
          desc: { type: Type.STRING },
          url: { type: Type.STRING, nullable: true },
        },
        required: ['kicker', 'title', 'desc'],
      },
    },
    followUps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: [
    'reply',
    'sentiment',
    'emotion',
    'visitorEmotion',
    'topic',
    'summary',
    'visual',
    'cards',
    'followUps',
  ],
};

export function loadSystemInstruction(rootDir: string): string {
  const systemPath = path.join(rootDir, 'prompts', 'system.md');
  const profilePath = path.join(rootDir, 'prompts', 'profile.md');
  const systemPrompt = fs.readFileSync(systemPath, 'utf8').trim();
  const profilePrompt = fs.readFileSync(profilePath, 'utf8').trim();
  return `${systemPrompt}\n\n---\n\n${profilePrompt}`;
}

export function sanitizeFollowUps(raw: readonly unknown[] | null | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];

  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const normalized = item
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_FOLLOW_UP_CHARS)
      .trim();
    if (!normalized) continue;
    const dedupeKey = normalized.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    clean.push(normalized);
    if (clean.length >= MAX_FOLLOW_UPS) break;
  }

  return clean;
}

export function sanitizeModelOutput(raw: unknown): ModelTurnOutput {
  const parsed = ModelOutputSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      reply:
        "Hmm, I tripped over my own dots for a second. Ask me again about Loc's work at Google, Smarkets, or his side projects—or reach him at `locphan2207@gmail.com`.",
      sentiment: 'neutral',
      emotion: 'surprised',
      visitorEmotion: 'normal',
      topic: 'casual',
      summary: 'Fallback response after malformed model output.',
      visual: null,
      cards: [],
      followUps: [],
    };
  }

  const data = parsed.data;
  const cleanVisual: ChatVisual | null =
    typeof data.visual === 'string' && VALID_VISUALS.has(data.visual)
      ? (data.visual as ChatVisual)
      : null;
  const cleanCards: ChatCard[] = data.cards
    .slice(0, 5)
    .map((card) => ({
      kicker: card.kicker.trim().slice(0, 40),
      title: card.title.trim().slice(0, 80),
      desc: card.desc.trim().slice(0, 220),
      url: sanitizeCardUrl(card.url),
    }))
    .filter((card) => card.title.length > 0 && card.desc.length > 0);

  return {
    reply: data.reply.trim().slice(0, MAX_ASSISTANT_REPLY_CHARS),
    sentiment: data.sentiment,
    emotion: data.emotion,
    visitorEmotion: data.visitorEmotion,
    topic: data.topic,
    summary: data.summary.trim().slice(0, 240),
    visual: cleanVisual,
    cards: cleanCards,
    followUps: sanitizeFollowUps(data.followUps),
  };
}

const SAFETY_BLOCK_REASONS = new Set([
  'SAFETY',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
]);

export function buildSafetyDeescalationOutput(): ModelTurnOutput {
  return {
    reply:
      "I keep things respectful here, so I won't engage with harsh language. If you have constructive feedback or genuine questions about Loc's engineering work or side projects, I'm happy to help — or you can reach him at `locphan2207@gmail.com`.",
    sentiment: 'negative',
    emotion: 'neutral',
    visitorEmotion: 'hate',
    topic: 'feedback',
    summary: 'Visitor message triggered safety de-escalation response.',
    visual: null,
    cards: [],
    followUps: [],
  };
}

export function isSafetyBlockedResponse(response: {
  promptFeedback?: { blockReason?: string } | null;
  candidates?: Array<{ finishReason?: string } | null> | null;
}): boolean {
  const blockReason = response.promptFeedback?.blockReason;
  if (typeof blockReason === 'string' && SAFETY_BLOCK_REASONS.has(blockReason.toUpperCase())) {
    return true;
  }
  const finishReason = response.candidates?.[0]?.finishReason;
  if (typeof finishReason === 'string' && SAFETY_BLOCK_REASONS.has(finishReason.toUpperCase())) {
    return true;
  }
  return false;
}

export class VertexModelClient implements ModelClient {
  readonly configured: boolean;
  private readonly ai: GoogleGenAI | null;
  private readonly model: string;

  constructor(config: Pick<AppConfig, 'projectId' | 'location' | 'geminiModel'>) {
    this.model = config.geminiModel;
    this.configured = Boolean(config.projectId && config.geminiModel);
    this.ai =
      this.configured && config.projectId
        ? new GoogleGenAI({
            enterprise: true,
            project: config.projectId,
            location: config.location,
          })
        : null;
  }

  async generateTurn(input: ModelTurnInput): Promise<ModelTurnOutput> {
    if (!this.ai || !this.configured) {
      throw new Error('AI backend is not configured.');
    }

    const characterLabel = input.character === 'reindeer' ? 'Reindeer' : 'Cute Cat';
    const contents = input.messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

    const response = await this.ai.models.generateContent({
      model: this.model,
      contents,
      config: {
        systemInstruction: `${input.systemInstruction}\n\nActive on-screen companion character: ${characterLabel}.`,
        responseMimeType: 'application/json',
        responseSchema: VERTEX_RESPONSE_SCHEMA,
        maxOutputTokens: 1200,
        temperature: 0.5,
      },
    });

    if (isSafetyBlockedResponse(response)) {
      return buildSafetyDeescalationOutput();
    }

    const text = response.text?.trim() ?? '';
    if (!text) {
      throw new Error('Empty response from Vertex AI.');
    }

    const parsedJson = JSON.parse(text) as unknown;
    return sanitizeModelOutput(parsedJson);
  }
}

export function sanitizeNoteMessage(raw: string): string {
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildNoteSummary(message: string, contact?: string): string {
  const preview = message.replace(/\s+/g, ' ').trim();
  const base = contact ? `Visitor note (${contact}): ${preview}` : `Visitor note: ${preview}`;
  return base.slice(0, 180);
}

export class ChatServiceError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export class ChatService {
  private readonly systemInstruction: string;

  constructor(
    private readonly config: AppConfig,
    private readonly modelClient: ModelClient,
    private readonly store: SessionStore,
    systemInstruction?: string,
  ) {
    this.systemInstruction = systemInstruction ?? loadSystemInstruction(config.rootDir);
  }

  async handleChat(rawBody: unknown): Promise<ChatApiResponse> {
    const parsed = ChatRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ChatServiceError(400, 'Invalid chat request payload.');
    }

    const { sessionId, sessionToken, character, messages, isNote, noteContact } = parsed.data;
    const lastMessage = messages[messages.length - 1];
    if (!lastMessage || lastMessage.role !== 'user') {
      throw new ChatServiceError(400, 'The latest message must be from the user.');
    }

    const trimmedUserMessage = lastMessage.content.trim();
    if (!trimmedUserMessage || trimmedUserMessage.length > MAX_USER_MESSAGE_CHARS) {
      throw new ChatServiceError(
        400,
        `Messages must be between 1 and ${MAX_USER_MESSAGE_CHARS} characters.`,
      );
    }

    const userTurnCount = messages.filter((m) => m.role === 'user').length;
    if (userTurnCount > MAX_USER_TURNS_PER_SESSION) {
      throw new ChatServiceError(
        429,
        `You've reached the ${MAX_USER_TURNS_PER_SESSION}-turn limit for one chat — short threads keep replies fast and focused. Start a new chat to keep going, or email Loc at locphan2207@gmail.com.`,
      );
    }

    // Verify session token integrity before allowing writes to an existing stored session.
    const hasValidToken = verifySessionToken(
      sessionId,
      sessionToken,
      this.config.sessionHmacSecret,
    );
    let sessionAlreadySaved = false;
    if (this.store.enabled) {
      try {
        sessionAlreadySaved = await this.store.hasSession(sessionId);
      } catch (err) {
        console.error('Failed to check existing session:', err);
      }
      if (sessionAlreadySaved && !hasValidToken) {
        throw new ChatServiceError(403, 'Invalid session token for this conversation.');
      }
    }

    if (!this.modelClient.configured) {
      throw new ChatServiceError(
        503,
        'The AI assistant is warming up and not connected yet. You can reach Loc directly at locphan2207@gmail.com.',
      );
    }

    // Keep only the most recent rolling window of turns to bound input token cost.
    const windowedMessages = messages.slice(-CONTEXT_WINDOW_MESSAGES).map((m) => ({
      role: m.role,
      content:
        m.role === 'user'
          ? m.content.trim().slice(0, MAX_USER_MESSAGE_CHARS)
          : m.content.trim().slice(0, MAX_ASSISTANT_REPLY_CHARS),
    }));

    const modelOutput = sanitizeModelOutput(
      await this.modelClient.generateTurn({
        character,
        messages: windowedMessages,
        systemInstruction: this.systemInstruction,
      }),
    );

    const cleanNoteContact = sanitizeNoteContact(noteContact);
    const substantive =
      Boolean(isNote) || isSubstantiveSentiment(modelOutput.sentiment, trimmedUserMessage);
    let shouldSave = substantive || sessionAlreadySaved;

    if (shouldSave && this.store.enabled) {
      try {
        const result = await this.store.saveTurnIfFlagged({
          sessionId,
          character,
          userMessage: trimmedUserMessage,
          assistantReply: modelOutput.reply,
          sentiment: modelOutput.sentiment,
          emotion: modelOutput.emotion,
          summary: modelOutput.summary,
          isNote: Boolean(isNote),
          noteContact: cleanNoteContact,
        });
        shouldSave = result.saved;
      } catch (err) {
        console.error('Failed to persist flagged session:', err);
      }
    }

    if (this.store.enabled) {
      try {
        await this.store.recordSessionSummary({
          sessionId,
          character,
          sentiment: modelOutput.sentiment,
          visitorEmotion: modelOutput.visitorEmotion ?? 'normal',
          topic: Boolean(isNote) ? 'note' : (modelOutput.topic ?? 'casual'),
          summary: modelOutput.summary,
          isNote: Boolean(isNote),
          noteContact: cleanNoteContact,
          flagged: shouldSave,
          timeZone: this.config.digestTimeZone,
        });
      } catch (err) {
        console.error('Failed to record session summary:', err);
      }
    }

    const issuedToken = signSessionToken(sessionId, this.config.sessionHmacSecret);

    return {
      reply: modelOutput.reply,
      sentiment: modelOutput.sentiment,
      emotion: modelOutput.emotion,
      shouldSave,
      sessionToken: issuedToken,
      visual: modelOutput.visual,
      cards: modelOutput.cards,
      followUps: modelOutput.followUps,
    };
  }

  async handleNote(rawBody: unknown): Promise<NoteApiResponse> {
    const parsed = NoteRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ChatServiceError(400, 'Invalid note request payload.');
    }

    const { sessionId, sessionToken, character, message, contact } = parsed.data;
    const cleanMessage = sanitizeNoteMessage(message);
    if (!cleanMessage || cleanMessage.length > MAX_USER_MESSAGE_CHARS) {
      throw new ChatServiceError(
        400,
        `Notes must be between 1 and ${MAX_USER_MESSAGE_CHARS} characters.`,
      );
    }

    const rawContactStripped = contact
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (rawContactStripped.length > MAX_NOTE_CONTACT_CHARS) {
      throw new ChatServiceError(
        400,
        `Reply contact must be ${MAX_NOTE_CONTACT_CHARS} characters or fewer.`,
      );
    }
    const cleanContact = sanitizeNoteContact(rawContactStripped);

    const hasValidToken = verifySessionToken(
      sessionId,
      sessionToken,
      this.config.sessionHmacSecret,
    );
    if (this.store.enabled) {
      let sessionAlreadySaved = false;
      try {
        sessionAlreadySaved = await this.store.hasSession(sessionId);
      } catch (err) {
        console.error('Failed to check existing session for note:', err);
      }
      if (sessionAlreadySaved && !hasValidToken) {
        throw new ChatServiceError(403, 'Invalid session token for this conversation.');
      }
    }

    const reply = this.store.enabled
      ? cleanContact
        ? "Thanks for leaving a note! I've tucked your message and reply contact into Loc's inbox so he can follow up."
        : "Thanks for leaving a note! I've tucked it into Loc's inbox so he can read it directly."
      : "Thanks for the note! The inbox isn't connected in this local preview, so you can also email Loc directly at locphan2207@gmail.com.";

    const noteSummary = buildNoteSummary(cleanMessage, cleanContact);
    let saved = false;
    if (this.store.enabled) {
      try {
        const result = await this.store.saveTurnIfFlagged({
          sessionId,
          character,
          userMessage: cleanMessage,
          assistantReply: reply,
          sentiment: 'positive',
          emotion: 'love',
          summary: noteSummary,
          isNote: true,
          noteContact: cleanContact,
        });
        saved = result.saved;
      } catch (err) {
        console.error('Failed to persist visitor note:', err);
        throw new ChatServiceError(
          502,
          'Could not save your note right now. Please try again or email Loc directly at locphan2207@gmail.com.',
        );
      }

      try {
        await this.store.recordSessionSummary({
          sessionId,
          character,
          sentiment: 'positive',
          visitorEmotion: 'love',
          topic: 'note',
          summary: noteSummary,
          isNote: true,
          noteContact: cleanContact,
          flagged: saved,
          timeZone: this.config.digestTimeZone,
        });
      } catch (err) {
        console.error('Failed to record note summary:', err);
      }
    }

    const issuedToken = signSessionToken(sessionId, this.config.sessionHmacSecret);

    return {
      ok: true,
      saved,
      emotion: 'love',
      reply,
      sessionToken: issuedToken,
    };
  }
}
