import nodemailer from 'nodemailer';
import {
  DEFAULT_DIGEST_TIMEZONE,
  SESSION_TOPICS,
  VISITOR_EMOTIONS,
  type CharacterId,
  type DailyDigestRecord,
  type SessionStore,
  type SessionSummaryRecord,
  type SessionTopic,
  type SummarySentiment,
  type VisitorEmotion,
} from './store.js';

export interface DailyMetricsReport {
  dateKey: string;
  timeZone: string;
  totalSessions: number;
  totalTurns: number;
  notesCount: number;
  flaggedCount: number;
  sentimentCounts: Record<SummarySentiment, number>;
  emotionCounts: Record<VisitorEmotion, number>;
  topicCounts: Record<SessionTopic, number>;
  characterCounts: Record<CharacterId, number>;
  sessions: SessionSummaryRecord[];
}

export interface DigestEmailPayload {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface DigestMailer {
  readonly configured: boolean;
  send(payload: DigestEmailPayload): Promise<void>;
}

export interface RunDailyDigestOptions {
  dateKey: string;
  timeZone?: string;
  recipient: string;
  force?: boolean;
  nowIso?: string;
}

export interface RunDailyDigestResult {
  ok: true;
  dateKey: string;
  sent: boolean;
  skipped: boolean;
  reason?: 'no_sessions' | 'already_sent';
  report: DailyMetricsReport;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sessionPriorityScore(session: SessionSummaryRecord): number {
  if (session.isNote) return 500;
  if (session.primaryTopic === 'recruiting') return 400;
  if (session.primaryVisitorEmotion === 'hate') return 350;
  if (session.primaryVisitorEmotion === 'dislike' || session.primarySentiment === 'negative') {
    return 300;
  }
  if (session.primaryVisitorEmotion === 'love') return 250;
  if (session.primaryVisitorEmotion === 'like' || session.primarySentiment === 'positive') {
    return 200;
  }
  return 100;
}

export function buildDailyMetricsReport(
  dateKey: string,
  sessions: readonly SessionSummaryRecord[],
  timeZone = DEFAULT_DIGEST_TIMEZONE,
): DailyMetricsReport {
  const sentimentCounts: Record<SummarySentiment, number> = {
    positive: 0,
    neutral: 0,
    negative: 0,
    mixed: 0,
  };
  const emotionCounts: Record<VisitorEmotion, number> = {
    love: 0,
    like: 0,
    normal: 0,
    dislike: 0,
    hate: 0,
  };
  const topicCounts: Record<SessionTopic, number> = {
    recruiting: 0,
    experience: 0,
    projects: 0,
    note: 0,
    feedback: 0,
    casual: 0,
  };
  const characterCounts: Record<CharacterId, number> = {
    cat: 0,
    reindeer: 0,
  };

  let totalTurns = 0;
  let notesCount = 0;
  let flaggedCount = 0;

  for (const s of sessions) {
    totalTurns += s.turnCount;
    if (s.isNote) notesCount += 1;
    if (s.flagged) flaggedCount += 1;
    if (s.primarySentiment in sentimentCounts) {
      sentimentCounts[s.primarySentiment] += 1;
    }
    if (s.primaryVisitorEmotion in emotionCounts) {
      emotionCounts[s.primaryVisitorEmotion] += 1;
    }
    if (s.primaryTopic in topicCounts) {
      topicCounts[s.primaryTopic] += 1;
    }
    if (s.character in characterCounts) {
      characterCounts[s.character] += 1;
    }
  }

  const sortedSessions = [...sessions].sort((a, b) => {
    const scoreDiff = sessionPriorityScore(b) - sessionPriorityScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  return {
    dateKey,
    timeZone,
    totalSessions: sessions.length,
    totalTurns,
    notesCount,
    flaggedCount,
    sentimentCounts,
    emotionCounts,
    topicCounts,
    characterCounts,
    sessions: sortedSessions,
  };
}

export const DEFAULT_PUBLIC_BASE_URL = 'https://loc-phan.com';

export function renderDailyDigestEmail(
  report: DailyMetricsReport,
  publicBaseUrl = DEFAULT_PUBLIC_BASE_URL,
): Pick<DigestEmailPayload, 'subject' | 'text' | 'html'> {
  const normalizedBaseUrl = (publicBaseUrl.trim() || DEFAULT_PUBLIC_BASE_URL).replace(/\/+$/, '');
  const adminUrl = `${normalizedBaseUrl}/admin`;
  const sessionWord = report.totalSessions === 1 ? 'session' : 'sessions';
  const noteSuffix =
    report.notesCount > 0
      ? ` · ${report.notesCount} ${report.notesCount === 1 ? 'note' : 'notes'}`
      : '';
  const subject = `Portfolio AI Daily Digest (${report.dateKey}): ${report.totalSessions} ${sessionWord}${noteSuffix}`;

  const sentimentLine = `Positive ${report.sentimentCounts.positive} · Neutral ${report.sentimentCounts.neutral} · Negative ${report.sentimentCounts.negative} · Mixed ${report.sentimentCounts.mixed}`;
  const emotionLine = VISITOR_EMOTIONS.map(
    (e) => `${e[0]!.toUpperCase()}${e.slice(1)} ${report.emotionCounts[e]}`,
  ).join(' · ');
  const topicLine = SESSION_TOPICS.map(
    (t) => `${t[0]!.toUpperCase()}${t.slice(1)} ${report.topicCounts[t]}`,
  ).join(' · ');
  const charLine = `Cat ${report.characterCounts.cat} · Reindeer ${report.characterCounts.reindeer}`;

  const textLines: string[] = [
    `Portfolio AI — Daily Digest (${report.dateKey}, ${report.timeZone})`,
    '',
    `Overview: ${report.totalSessions} ${sessionWord} · ${report.totalTurns} turns · ${report.notesCount} notes · ${report.flaggedCount} flagged`,
    `Sentiment:  ${sentimentLine}`,
    `Emotion:    ${emotionLine}`,
    `Topics:     ${topicLine}`,
    `Characters: ${charLine}`,
    '',
    'Session Summaries:',
    ...report.sessions.map((s) => {
      const contact = s.noteContact ? ` (contact: ${s.noteContact})` : '';
      return `- [${s.primaryTopic} · ${s.primarySentiment} · ${s.primaryVisitorEmotion} · ${s.turnCount}t] ${s.summary}${contact}`;
    }),
    '',
    `Open /admin inbox: ${adminUrl}`,
  ];

  const metricPill = (label: string, value: number) =>
    `<span style="display:inline-block;margin:0 6px 6px 0;padding:4px 10px;border-radius:999px;background:#121b2f;border:1px solid #263554;color:#eef4ff;font-size:12px;">${escapeHtml(label)}: <strong>${value}</strong></span>`;

  const sessionRowsHtml = report.sessions
    .map((s) => {
      const contactHtml = s.noteContact
        ? `<div style="margin-top:4px;font-size:12px;color:#64b5ff;">Reply contact: ${escapeHtml(s.noteContact)}</div>`
        : '';
      const badges = [
        s.primaryTopic,
        s.primarySentiment,
        s.primaryVisitorEmotion,
        s.character,
        `${s.turnCount} ${s.turnCount === 1 ? 'turn' : 'turns'}`,
      ]
        .map(
          (b) =>
            `<span style="display:inline-block;margin-right:6px;padding:2px 7px;border-radius:999px;background:#18243d;color:#a5b5d4;font-size:11px;text-transform:uppercase;letter-spacing:0.04em;">${escapeHtml(b)}</span>`,
        )
        .join('');

      return `<li style="margin:0 0 12px 0;padding:12px 14px;border-radius:12px;background:#0c1220;border:1px solid #1e2c48;list-style:none;">
        <div style="margin-bottom:6px;">${badges}</div>
        <div style="color:#eef4ff;font-size:14px;line-height:1.45;">${escapeHtml(s.summary)}</div>
        ${contactHtml}
      </li>`;
    })
    .join('');

  const html = `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#030407;color:#eef4ff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:640px;margin:0 auto;">
    <h1 style="margin:0 0 4px 0;font-size:20px;color:#eef4ff;">Portfolio AI — Daily Digest</h1>
    <p style="margin:0 0 18px 0;font-size:13px;color:#a5b5d4;">${escapeHtml(report.dateKey)} (${escapeHtml(report.timeZone)})</p>

    <div style="padding:14px 16px;border-radius:14px;background:#0c1220;border:1px solid #1e2c48;margin-bottom:16px;">
      <div style="font-size:15px;font-weight:600;margin-bottom:10px;">
        ${report.totalSessions} ${sessionWord} &middot; ${report.totalTurns} turns &middot; ${report.notesCount} notes &middot; ${report.flaggedCount} flagged
      </div>

      <div style="margin-bottom:8px;font-size:12px;color:#a5b5d4;text-transform:uppercase;letter-spacing:0.06em;">Sentiment</div>
      <div style="margin-bottom:12px;">
        ${metricPill('Positive', report.sentimentCounts.positive)}
        ${metricPill('Neutral', report.sentimentCounts.neutral)}
        ${metricPill('Negative', report.sentimentCounts.negative)}
        ${metricPill('Mixed', report.sentimentCounts.mixed)}
      </div>

      <div style="margin-bottom:8px;font-size:12px;color:#a5b5d4;text-transform:uppercase;letter-spacing:0.06em;">Visitor Emotion</div>
      <div style="margin-bottom:12px;">
        ${VISITOR_EMOTIONS.map((e) => metricPill(`${e[0]!.toUpperCase()}${e.slice(1)}`, report.emotionCounts[e])).join('')}
      </div>

      <div style="margin-bottom:8px;font-size:12px;color:#a5b5d4;text-transform:uppercase;letter-spacing:0.06em;">Topics</div>
      <div style="margin-bottom:12px;">
        ${SESSION_TOPICS.map((t) => metricPill(`${t[0]!.toUpperCase()}${t.slice(1)}`, report.topicCounts[t])).join('')}
      </div>

      <div style="margin-bottom:8px;font-size:12px;color:#a5b5d4;text-transform:uppercase;letter-spacing:0.06em;">Companions</div>
      <div>
        ${metricPill('Cat', report.characterCounts.cat)}
        ${metricPill('Reindeer', report.characterCounts.reindeer)}
      </div>
    </div>

    <h2 style="margin:0 0 10px 0;font-size:15px;color:#eef4ff;">Session Summaries</h2>
    <ul style="margin:0 0 20px 0;padding:0;">${sessionRowsHtml}</ul>

    <p style="margin:0;font-size:13px;">
      <a href="${escapeHtml(adminUrl)}" style="color:#64b5ff;text-decoration:none;">Open Admin Inbox &rarr;</a>
    </p>
  </div>
</body>
</html>`;

  return {
    subject,
    text: textLines.join('\n'),
    html,
  };
}

export class GmailSmtpMailer implements DigestMailer {
  readonly configured: boolean;
  private readonly user: string | null;
  private readonly appPassword: string | null;

  constructor(user: string | null, appPassword: string | null) {
    this.user = user?.trim() || null;
    this.appPassword = appPassword?.trim() || null;
    this.configured = Boolean(this.user && this.appPassword);
  }

  async send(payload: DigestEmailPayload): Promise<void> {
    if (!this.configured || !this.user || !this.appPassword) {
      throw new Error('Gmail SMTP mailer is not configured (set GMAIL_USER and GMAIL_APP_PASSWORD).');
    }

    const transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: {
        user: this.user,
        pass: this.appPassword,
      },
    });

    await transporter.sendMail({
      from: `Portfolio AI <${this.user}>`,
      to: payload.to,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
    });
  }
}

export class DailyDigestService {
  constructor(
    private readonly store: SessionStore,
    private readonly mailer: DigestMailer,
  ) {}

  async runDailyDigest(options: RunDailyDigestOptions): Promise<RunDailyDigestResult> {
    const timeZone = options.timeZone ?? DEFAULT_DIGEST_TIMEZONE;
    const sessions = await this.store.listSessionSummariesByDate(options.dateKey);
    const report = buildDailyMetricsReport(options.dateKey, sessions, timeZone);

    if (report.totalSessions === 0) {
      return {
        ok: true,
        dateKey: options.dateKey,
        sent: false,
        skipped: true,
        reason: 'no_sessions',
        report,
      };
    }

    if (!options.force) {
      const existing = await this.store.getDailyDigest(options.dateKey);
      if (existing) {
        return {
          ok: true,
          dateKey: options.dateKey,
          sent: false,
          skipped: true,
          reason: 'already_sent',
          report,
        };
      }
    }

    const email = renderDailyDigestEmail(report);
    await this.mailer.send({
      to: options.recipient,
      subject: email.subject,
      text: email.text,
      html: email.html,
    });

    const record: DailyDigestRecord = {
      dateKey: report.dateKey,
      timeZone: report.timeZone,
      sentAt: options.nowIso ?? new Date().toISOString(),
      recipient: options.recipient,
      totalSessions: report.totalSessions,
      totalTurns: report.totalTurns,
      notesCount: report.notesCount,
      flaggedCount: report.flaggedCount,
      sentimentCounts: report.sentimentCounts,
      emotionCounts: report.emotionCounts,
      topicCounts: report.topicCounts,
      characterCounts: report.characterCounts,
    };
    await this.store.saveDailyDigest(record);

    return {
      ok: true,
      dateKey: options.dateKey,
      sent: true,
      skipped: false,
      report,
    };
  }
}
