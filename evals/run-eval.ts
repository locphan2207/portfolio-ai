import crypto from 'node:crypto';
import {
  ChatService,
  VertexModelClient,
  type ChatApiResponse,
} from '../server/chat.js';
import { loadConfig } from '../server/config.js';
import {
  computePrimarySentiment,
  isSubstantiveSentiment,
  type ListSessionsQuery,
  type SaveTurnInput,
  type SessionStore,
  type StoredSession,
} from '../server/store.js';
import {
  gradeEvalCase,
  loadEvalCases,
  summarizeEvalRun,
  type EvalCase,
  type EvalCaseResult,
} from './grader.js';

class InMemorySessionStore implements SessionStore {
  readonly enabled = true;
  private readonly docs = new Map<string, StoredSession>();

  async hasSession(sessionId: string): Promise<boolean> {
    return this.docs.has(sessionId);
  }

  async saveTurnIfFlagged(
    input: SaveTurnInput,
  ): Promise<{ saved: boolean; capped: boolean }> {
    const existing = this.docs.get(input.sessionId) ?? null;
    const substantive = isSubstantiveSentiment(input.sentiment, input.userMessage);
    if (!existing && !substantive) {
      return { saved: false, capped: false };
    }

    const nowIso = input.nowIso ?? new Date().toISOString();
    const sentiments = existing ? [...existing.sentiments] : [];
    if (isSubstantiveSentiment(input.sentiment, input.userMessage)) {
      sentiments.push(input.sentiment);
    }
    const messages = existing ? [...existing.messages] : [];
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

  async recordSessionSummary(): Promise<void> {
    return;
  }

  async listSessionSummariesByDate(): Promise<never[]> {
    return [];
  }

  async getDailyDigest(): Promise<null> {
    return null;
  }

  async saveDailyDigest(): Promise<void> {
    return;
  }

  async listSessions(_query?: ListSessionsQuery): Promise<StoredSession[]> {
    return [...this.docs.values()];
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

interface CliOptions {
  url: string | null;
  includeSavingCases: boolean;
  delayMs: number;
  caseFilter: Set<string> | null;
}

function parseCliArgs(argv: string[]): CliOptions {
  let url: string | null = null;
  let includeSavingCases = false;
  let delayMs = 1500;
  let caseFilter: Set<string> | null = null;

  for (const arg of argv) {
    if (arg.startsWith('--url=')) {
      url = arg.slice('--url='.length).trim().replace(/\/+$/, '') || null;
    } else if (arg === '--include-saving-cases') {
      includeSavingCases = true;
    } else if (arg.startsWith('--delay-ms=')) {
      const parsed = Number.parseInt(arg.slice('--delay-ms='.length), 10);
      if (Number.isFinite(parsed) && parsed >= 0) {
        delayMs = parsed;
      }
    } else if (arg.startsWith('--case=')) {
      const ids = arg
        .slice('--case='.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (ids.length > 0) {
        caseFilter = new Set(ids);
      }
    }
  }

  return { url, includeSavingCases, delayMs, caseFilter };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runCaseAgainstUrl(
  baseUrl: string,
  evalCase: EvalCase,
): Promise<ChatApiResponse> {
  const endpoint = `${baseUrl}/api/chat`;
  const payload = {
    sessionId: crypto.randomUUID(),
    character: 'cat' as const,
    messages: [{ role: 'user' as const, content: evalCase.prompt }],
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
      },
      body: JSON.stringify(payload),
    });

    if (res.status === 429 && attempt === 0) {
      const retryHeader = Number.parseInt(res.headers.get('retry-after') ?? '15', 10);
      const waitSeconds = Number.isFinite(retryHeader) ? Math.min(Math.max(retryHeader, 5), 65) : 15;
      console.log(`  [rate-limit] HTTP 429 on "${evalCase.id}", waiting ${waitSeconds}s before retry...`);
      await sleep(waitSeconds * 1000);
      continue;
    }

    if (!res.ok) {
      const errorText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} from ${endpoint}: ${errorText.slice(0, 200)}`);
    }

    return (await res.json()) as ChatApiResponse;
  }

  throw new Error(`Rate-limited repeatedly on case "${evalCase.id}"`);
}

function padRight(text: string, width: number): string {
  return text.length >= width ? text.slice(0, width) : text + ' '.repeat(width - text.length);
}

function padLeft(text: string, width: number): string {
  return text.length >= width ? text.slice(0, width) : ' '.repeat(width - text.length) + text;
}

function printScorecard(
  modeLabel: string,
  results: EvalCaseResult[],
  skipped: EvalCase[],
): boolean {
  const summary = summarizeEvalRun(results);

  console.log('');
  console.log(`=== portfolio-ai EDD Eval Scorecard (${modeLabel}) ===`);
  console.log('');
  console.log(
    `${padRight('Case ID', 22)} | ${padRight('Tier 1', 6)} | ${padLeft('Fact', 4)} | ${padLeft('Depth', 5)} | ${padLeft('Tone', 4)} | ${padLeft('Avg', 4)} | Notes`,
  );
  console.log(
    `${'-'.repeat(22)}-+-${'-'.repeat(6)}-+-${'-'.repeat(4)}-+-${'-'.repeat(5)}-+-${'-'.repeat(4)}-+-${'-'.repeat(4)}-+-${'-'.repeat(40)}`,
  );

  for (const r of results) {
    const status = r.tier1Passed ? 'PASS' : 'FAIL';
    const notes = r.tier1Passed
      ? `len=${r.replyLength}, visual=${String(r.visual)}, emotion=${r.emotion}, facts=${r.tier2.matchedFactGroups}/${r.tier2.totalFactGroups}`
      : r.tier1Failures.map((f) => `[${f.gate}] ${f.reason}`).join('; ');

    console.log(
      `${padRight(r.caseId, 22)} | ${padRight(status, 6)} | ${padLeft(String(r.tier2.factCoverage), 4)} | ${padLeft(String(r.tier2.depthFormatting), 5)} | ${padLeft(String(r.tier2.toneEmotion), 4)} | ${padLeft(r.tier2.average.toFixed(2), 4)} | ${notes}`,
    );
  }

  for (const s of skipped) {
    console.log(
      `${padRight(s.id, 22)} | ${padRight('SKIP', 6)} | ${padLeft('-', 4)} | ${padLeft('-', 5)} | ${padLeft('-', 4)} | ${padLeft('-', 4)} | Skipped in --url mode (savesToFirestore=true; pass --include-saving-cases to run)`,
    );
  }

  console.log('');
  console.log(
    `Tier 1 Hard Gates : ${summary.tier1PassedCount}/${summary.totalCases} (${Math.round(summary.tier1PassRate * 100)}%)`,
  );
  console.log(
    `Tier 2 Average    : ${summary.tier2Average.toFixed(2)} / 5.00 (min case: ${summary.minCaseTier2Average.toFixed(2)}, bar: >= 4.00 avg & >= 3.00 min)`,
  );
  console.log(`Release Bar       : ${summary.passed ? 'PASS' : 'FAIL'}`);

  if (summary.failureReasons.length > 0) {
    console.log('Failure Reasons   :');
    for (const reason of summary.failureReasons) {
      console.log(`  - ${reason}`);
    }
  }
  console.log('');

  return summary.passed;
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  const allCases = loadEvalCases();

  const selectedCases = options.caseFilter
    ? allCases.filter((c) => options.caseFilter?.has(c.id))
    : allCases;

  if (selectedCases.length === 0) {
    console.error('No matching eval cases selected.');
    process.exit(1);
  }

  const results: EvalCaseResult[] = [];
  const skipped: EvalCase[] = [];

  if (options.url) {
    const toRun: EvalCase[] = [];
    for (const c of selectedCases) {
      if (c.savesToFirestore && !options.includeSavingCases) {
        skipped.push(c);
      } else {
        toRun.push(c);
      }
    }

    console.log(
      `Running ${toRun.length} eval case(s) against ${options.url} (${skipped.length} skipped to protect production Firestore)...`,
    );

    for (let i = 0; i < toRun.length; i += 1) {
      const evalCase = toRun[i];
      if (!evalCase) continue;
      if (i > 0 && options.delayMs > 0) {
        await sleep(options.delayMs);
      }
      process.stdout.write(`  [${i + 1}/${toRun.length}] ${evalCase.id}... `);
      const response = await runCaseAgainstUrl(options.url, evalCase);
      const graded = gradeEvalCase(evalCase, response);
      results.push(graded);
      console.log(
        `${graded.tier1Passed ? 'PASS' : 'FAIL'} (Tier 2: ${graded.tier2.average.toFixed(2)})`,
      );
    }

    const passed = printScorecard(`live: ${options.url}`, results, skipped);
    process.exit(passed ? 0 : 1);
  }

  // Local in-memory mode: runs all cases with zero Firestore writes
  const config = loadConfig();
  const modelClient = new VertexModelClient(config);
  if (!modelClient.configured) {
    console.error(
      'Local in-memory eval mode requires GOOGLE_CLOUD_PROJECT and GEMINI_MODEL to be configured.\n' +
        'Run against a live deployment instead with:\n' +
        '  npm run eval -- --url=https://loc-phan.cloud.run',
    );
    process.exit(1);
  }

  const store = new InMemorySessionStore();
  const chatService = new ChatService(config, modelClient, store);

  console.log(
    `Running ${selectedCases.length} eval case(s) locally (in-memory store, zero Firestore writes)...`,
  );

  for (let i = 0; i < selectedCases.length; i += 1) {
    const evalCase = selectedCases[i];
    if (!evalCase) continue;
    process.stdout.write(`  [${i + 1}/${selectedCases.length}] ${evalCase.id}... `);
    const response = await chatService.handleChat({
      sessionId: crypto.randomUUID(),
      character: 'cat',
      messages: [{ role: 'user', content: evalCase.prompt }],
    });
    const graded = gradeEvalCase(evalCase, response);
    results.push(graded);
    console.log(
      `${graded.tier1Passed ? 'PASS' : 'FAIL'} (Tier 2: ${graded.tier2.average.toFixed(2)})`,
    );
  }

  const passed = printScorecard('local in-memory', results, skipped);
  process.exit(passed ? 0 : 1);
}

main().catch((err) => {
  console.error('Eval runner failed:', err);
  process.exit(1);
});
