import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const CHAT_CLIENT_PATH = path.resolve(process.cwd(), 'public', 'chat-client.js');
const CHAT_CLIENT_SOURCE = fs.readFileSync(CHAT_CLIENT_PATH, 'utf8');

interface ClientHelpers {
  MAX_USER_MESSAGE_CHARS: number;
  MAX_USER_TURNS_PER_SESSION: number;
  TURN_WARNING_THRESHOLD: number;
  MAX_FOLLOW_UPS: number;
  MAX_FOLLOW_UP_CHARS: number;
  DEFAULT_CHAT_TIMEOUT_MS: number;
  OWNER_EMAIL: string;
  isAiPortfolioSelfUrl(rawUrl: unknown): boolean;
  getFeaturedProjectAction(card: { title?: string; url?: string | null }): {
    id: string;
    label: string;
    prompt: string;
  } | null;
  getAnsweredArchitectureProjectIds(context?: {
    prompt?: string;
    visual?: string | null;
  }): Set<string>;
  detectCameoTopic(input: {
    prompt?: string;
    reply?: string;
    visual?: string | null;
    cards?: Array<{ title?: string; url?: string | null }>;
  }): 'nodes' | 'card' | 'wave' | null;
  sanitizeFollowUpChips(raw: unknown): string[];
  sanitizePrompt(raw: unknown): string;
  parseCharacterParam(raw: unknown): 'cat' | 'reindeer' | null;
  parseUrlParams(search: unknown): { char: 'cat' | 'reindeer' | null; q: string | null };
  buildNewChatUrl(currentHref: string): string;
  linkifyOwnerEmail(text: string): string;
  classifyChatError(input: {
    status: number | null;
    serverError: string;
    isTimeout: boolean;
    isOffline: boolean;
  }): { kind: string; kicker: string; message: string };
  getTurnCapState(
    userTurnCount: number,
    maxTurns?: number,
  ): {
    used: number;
    max: number;
    remaining: number;
    status: 'normal' | 'warning' | 'final' | 'reached';
    counterText: string;
    hintText: string;
  };
  INSPECTOR_EMPTY_PAYLOAD_TEXT: string;
  buildSanitizedTurnTelemetry(
    rawData: unknown,
    latencyMs: number,
  ): {
    emotion: string;
    sentiment: string | null;
    visual: string | null;
    cardsCount: number;
    followUpsCount: number;
    latencyMs: number;
  } | null;
  hasCompletedAssistantReply(messages: Array<{ role: string; content: string }>): boolean;
  buildRecruiterBrief(messages: Array<{ role: string; content: string }>): string;
  copyTextToClipboard(text: string): Promise<boolean>;
}

class FakeClassList {
  private readonly set = new Set<string>();
  constructor(initial = '') {
    for (const token of initial.split(/\s+/).filter(Boolean)) {
      this.set.add(token);
    }
  }
  add(...tokens: string[]) {
    for (const t of tokens) this.set.add(t);
  }
  remove(...tokens: string[]) {
    for (const t of tokens) this.set.delete(t);
  }
  toggle(token: string, force?: boolean) {
    if (force === undefined) {
      if (this.set.has(token)) {
        this.set.delete(token);
        return false;
      }
      this.set.add(token);
      return true;
    }
    if (force) this.set.add(token);
    else this.set.delete(token);
    return force;
  }
  contains(token: string) {
    return this.set.has(token);
  }
  toString() {
    return [...this.set].join(' ');
  }
}

class FakeNode {
  parentNode: FakeElement | null = null;
  nodeType: number;
  _text = '';

  constructor(nodeType: number, text = '') {
    this.nodeType = nodeType;
    this._text = text;
  }

  get textContent(): string {
    return this._text;
  }

  set textContent(val: string) {
    this._text = String(val ?? '');
  }

  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
}

class FakeElement extends FakeNode {
  tagName: string;
  id = '';
  children: FakeNode[] = [];
  attributes = new Map<string, string>();
  dataset: Record<string, string> = {};
  listeners = new Map<string, Array<(e: unknown) => void>>();
  disabled = false;
  hidden = false;
  value = '';
  scrollTop = 0;
  scrollLeft = 0;
  scrollHeight = 100;
  href = '';
  target = '';
  rel = '';
  type = '';
  style: Record<string, string> = {};
  private _classList = new FakeClassList();

  constructor(tagName: string, id = '') {
    super(1);
    this.tagName = tagName.toUpperCase();
    this.id = id;
  }

  get className() {
    return this._classList.toString();
  }

  set className(val: string) {
    this._classList = new FakeClassList(val);
  }

  get classList() {
    return this._classList;
  }

  override get textContent(): string {
    if (this.children.length === 0) return this._text;
    return this.children.map((c) => c.textContent).join('');
  }

  override set textContent(val: string) {
    for (const child of this.children) {
      child.parentNode = null;
    }
    this.children = [];
    this._text = String(val ?? '');
  }

  appendChild<T extends FakeNode>(child: T): T {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value));
    if (name === 'class') {
      this._classList = new FakeClassList(String(value));
    }
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(event: string, fn: (e: unknown) => void) {
    const arr = this.listeners.get(event) ?? [];
    arr.push(fn);
    this.listeners.set(event, arr);
  }

  dispatch(event: string, payload: unknown = {}) {
    for (const fn of this.listeners.get(event) ?? []) {
      fn(payload);
    }
  }

  click() {
    if (this.disabled) return;
    this.dispatch('click', { preventDefault() {} });
  }

  focus() {}

  select() {}

  querySelector(selector: string): FakeElement | null {
    if (selector.startsWith('.')) {
      const cls = selector.slice(1);
      return this.findAll((el) => el.classList.contains(cls))[0] ?? null;
    }
    return null;
  }

  findAll(predicate: (el: FakeElement) => boolean): FakeElement[] {
    const results: FakeElement[] = [];
    const walk = (node: FakeNode) => {
      if (node instanceof FakeElement) {
        if (predicate(node)) results.push(node);
        for (const c of node.children) walk(c);
      }
    };
    for (const c of this.children) walk(c);
    return results;
  }
}

function loadHelpersOnly(): ClientHelpers {
  const win: Record<string, unknown> = {
    location: { search: '', href: 'https://loc-phan.cloud.run/' },
  };
  const doc = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const ctx = vm.createContext({
    window: win,
    document: doc,
    URL,
    URLSearchParams,
    Set,
  });
  vm.runInContext(CHAT_CLIENT_SOURCE, ctx);
  return win.__portfolioClientHelpers as ClientHelpers;
}

interface HarnessOptions {
  href?: string;
  timeoutMs?: number;
  onLine?: boolean;
  includeNoteChip?: boolean;
  clipboardWriteText?: ((text: string) => Promise<void>) | null;
  execCommandImpl?: (cmd: string) => boolean;
  fetchImpl: (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
}

function createClientHarness(options: HarnessOptions) {
  const href = options.href ?? 'https://loc-phan.cloud.run/';
  const parsedUrl = new URL(href);

  const canvas = new FakeElement('canvas', 'dotCanvas');
  const dotWindow = new FakeElement('div');
  dotWindow.className = 'dot-window';
  const badge = new FakeElement('span', 'statusBadge');
  const form = new FakeElement('form', 'chatForm');
  const input = new FakeElement('input', 'promptInput');
  input.setAttribute('placeholder', 'Ask about Loc’s work, side projects, or say hi…');
  const turnCounter = new FakeElement('span', 'turnCounter');
  turnCounter.hidden = true;
  const turnHint = new FakeElement('p', 'turnHint');
  turnHint.hidden = true;
  const messagesWrap = new FakeElement('div', 'messagesWrap');
  const messages = new FakeElement('section', 'messages');
  const sendBtn = new FakeElement('button', 'sendBtn');
  const newChatBtn = new FakeElement('button', 'newChatBtn');
  const copyBriefBtn = new FakeElement('button', 'copyBriefBtn');
  copyBriefBtn.hidden = true;
  const copyBriefLabel = new FakeElement('span');
  copyBriefLabel.className = 'copy-brief-btn__label';
  copyBriefLabel.textContent = 'Copy brief';
  copyBriefBtn.appendChild(copyBriefLabel);
  const copyBriefStatus = new FakeElement('span', 'copyBriefStatus');
  const soundToggleBtn = new FakeElement('button', 'soundToggleBtn');
  soundToggleBtn.setAttribute('aria-pressed', 'false');
  const inspectorToggleBtn = new FakeElement('button', 'inspectorToggleBtn');
  inspectorToggleBtn.setAttribute('aria-expanded', 'false');
  const inspectorDrawer = new FakeElement('aside', 'inspectorDrawer');
  inspectorDrawer.hidden = true;
  const inspectorCloseBtn = new FakeElement('button', 'inspectorCloseBtn');
  const inspFps = new FakeElement('dd', 'inspFps');
  const inspDots = new FakeElement('dd', 'inspDots');
  const inspState = new FakeElement('dd', 'inspState');
  const inspChar = new FakeElement('dd', 'inspChar');
  const inspEmo = new FakeElement('dd', 'inspEmo');
  const inspPayload = new FakeElement('pre', 'inspPayload');
  const starterChipsEl = new FakeElement('div', 'starterChips');
  starterChipsEl.className = 'chips';
  const initialStarters: Array<{ label: string; q?: string; action?: string }> = options.includeNoteChip
    ? [
        { label: 'Google systems', q: 'What does Loc build at Google?' },
        { label: 'Side projects', q: "Show me Loc's side projects." },
        { label: 'Role fit check', q: "I'd like to check Loc's fit for a role. What should I share?" },
        { label: 'Leave Loc a note', action: 'leave-note' },
      ]
    : [
        { label: 'Google systems', q: 'What does Loc build at Google?' },
        { label: 'Side projects', q: "Show me Loc's side projects." },
        { label: 'Work at Smarkets', q: 'What did Loc build at Smarkets?' },
        { label: 'Get in touch', q: 'How can I contact Loc?' },
      ];
  for (const s of initialStarters) {
    const chip = new FakeElement('button');
    chip.type = 'button';
    chip.className = s.action === 'leave-note' ? 'chip chip--note' : 'chip';
    if (s.action) {
      chip.setAttribute('data-action', s.action);
      chip.dataset.action = s.action;
    } else if (s.q) {
      chip.setAttribute('data-q', s.q);
      chip.dataset.q = s.q;
    }
    chip.textContent = s.label;
    starterChipsEl.appendChild(chip);
  }
  const body = new FakeElement('body');

  const byId: Record<string, FakeElement> = {
    dotCanvas: canvas,
    statusBadge: badge,
    chatForm: form,
    promptInput: input,
    turnCounter,
    turnHint,
    messagesWrap,
    messages,
    sendBtn,
    newChatBtn,
    copyBriefBtn,
    copyBriefStatus,
    soundToggleBtn,
    inspectorToggleBtn,
    inspectorDrawer,
    inspectorCloseBtn,
    inspFps,
    inspDots,
    inspState,
    inspChar,
    inspEmo,
    inspPayload,
    starterChips: starterChipsEl,
  };

  const replaceStateCalls: string[] = [];
  const engineCalls: Array<{ method: string; args: unknown[] }> = [];
  const execCommandCalls: Array<{ cmd: string; value: string }> = [];
  let engineInitOptions: Record<string, unknown> | null = null;
  let activeCharacter: 'cat' | 'reindeer' = 'cat';

  const document = {
    body,
    activeElement: null,
    getElementById: (id: string) => byId[id] ?? null,
    querySelector: (sel: string) => (sel === '.dot-window' ? dotWindow : null),
    querySelectorAll: (sel: string) => {
      if (sel === '#starterChips .chip' || sel === '.chip') {
        return starterChipsEl.findAll((el) => el.classList.contains('chip'));
      }
      return [];
    },
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
    createTextNode: (text: string) => new FakeNode(3, text),
    execCommand: (cmd: string) => {
      const textarea = body.findAll((el) => el.tagName === 'TEXTAREA')[0];
      execCommandCalls.push({ cmd, value: textarea?.value ?? '' });
      return options.execCommandImpl ? options.execCommandImpl(cmd) : true;
    },
  };

  const windowListeners = new Map<string, Array<(e: unknown) => void>>();
  const win: Record<string, unknown> = {
    location: {
      href: parsedUrl.href,
      search: parsedUrl.search,
    },
    history: {
      replaceState: (_state: unknown, _title: string, url: string) => {
        replaceStateCalls.push(url);
        const next = new URL(url, parsedUrl.origin);
        (win.location as { href: string; search: string }).href = next.href;
        (win.location as { href: string; search: string }).search = next.search;
      },
    },
    crypto: {
      randomUUID: () => '11111111-1111-4111-8111-111111111111',
    },
    __PORTFOLIO_CHAT_TIMEOUT_MS: options.timeoutMs ?? 2000,
    addEventListener: (event: string, fn: (e: unknown) => void) => {
      const arr = windowListeners.get(event) ?? [];
      arr.push(fn);
      windowListeners.set(event, arr);
    },
    createUnifiedDotEngine: (_canvas: unknown, opts: Record<string, unknown>) => {
      engineInitOptions = opts;
      if (opts.initialCharacter === 'cat' || opts.initialCharacter === 'reindeer') {
        activeCharacter = opts.initialCharacter;
      }
      let emotion = 'idle';
      let thinking = false;
      let isChatting = false;
      const getSnapshot = () => ({
        character: activeCharacter,
        emotion,
        thinking,
        thinkMode: 'gemini3',
        thinkLabel: 'Gemini 3 Dots',
        showingCharacter: !thinking,
        isTyping: false,
        isChatting,
        errorActive: emotion === 'error',
        dotCount: 6600,
      });
      const onStateChange = opts.onStateChange as (snap: ReturnType<typeof getSnapshot>) => void;
      return {
        reduceMotion: true,
        getCharacter: () => activeCharacter,
        getSnapshot,
        setTyping: (arg: unknown) => {
          engineCalls.push({ method: 'setTyping', args: [arg] });
        },
        startThinking: () => {
          thinking = true;
          isChatting = true;
          engineCalls.push({ method: 'startThinking', args: [] });
          onStateChange(getSnapshot());
        },
        stopThinking: (emo: string) => {
          thinking = false;
          emotion = emo || 'idle';
          engineCalls.push({ method: 'stopThinking', args: [emo] });
          onStateChange(getSnapshot());
        },
        triggerError: () => {
          thinking = false;
          emotion = 'error';
          engineCalls.push({ method: 'triggerError', args: [] });
          onStateChange(getSnapshot());
        },
        enterChatMode: (emo?: string) => {
          isChatting = true;
          thinking = false;
          if (emo) emotion = emo;
          engineCalls.push({ method: 'enterChatMode', args: [emo] });
          onStateChange(getSnapshot());
        },
        setEmotion: (emo: string) => {
          emotion = emo;
          engineCalls.push({ method: 'setEmotion', args: [emo] });
          onStateChange(getSnapshot());
        },
        triggerCameo: (kind: string) => {
          engineCalls.push({ method: 'triggerCameo', args: [kind] });
          return true;
        },
        resetToIdle: () => {
          thinking = false;
          isChatting = false;
          emotion = 'idle';
          engineCalls.push({ method: 'resetToIdle', args: [] });
          onStateChange(getSnapshot());
        },
      };
    },
  };

  const navObj: Record<string, unknown> = { onLine: options.onLine ?? true };
  if (options.clipboardWriteText) {
    navObj.clipboard = { writeText: options.clipboardWriteText };
  }

  const ctx = vm.createContext({
    window: win,
    document,
    navigator: navObj,
    fetch: options.fetchImpl,
    AbortController,
    URL,
    URLSearchParams,
    Set,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });

  vm.runInContext(CHAT_CLIENT_SOURCE, ctx);

  return {
    form,
    input,
    sendBtn,
    turnCounter,
    turnHint,
    messages,
    newChatBtn,
    copyBriefBtn,
    copyBriefLabel,
    copyBriefStatus,
    soundToggleBtn,
    inspectorToggleBtn,
    inspectorDrawer,
    inspectorCloseBtn,
    inspFps,
    inspDots,
    inspState,
    inspChar,
    inspEmo,
    inspPayload,
    starterChipsEl,
    body,
    replaceStateCalls,
    engineCalls,
    execCommandCalls,
    getEngineInitOptions: () => engineInitOptions,
    dispatchWindowEvent: (event: string, payload: unknown = {}) => {
      for (const fn of windowListeners.get(event) ?? []) {
        fn(payload);
      }
    },
    submitPrompt: (text: string) => {
      input.value = text;
      form.dispatch('submit', { preventDefault() {} });
    },
  };
}

function flushAsync(ms = 30) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('classifyChatError handles timeout, offline/network, 429 rate limit, and 503 circuit breaker with email', () => {
  const helpers = loadHelpersOnly();

  const timeout = helpers.classifyChatError({
    status: null,
    serverError: '',
    isTimeout: true,
    isOffline: false,
  });
  assert.equal(timeout.kind, 'timeout');
  assert.match(timeout.kicker, /timed out/i);

  const network = helpers.classifyChatError({
    status: null,
    serverError: '',
    isTimeout: false,
    isOffline: true,
  });
  assert.equal(network.kind, 'network');
  assert.match(network.kicker, /connection/i);

  const rateLimit = helpers.classifyChatError({
    status: 429,
    serverError: 'Too many messages right now — please wait a moment and try again.',
    isTimeout: false,
    isOffline: false,
  });
  assert.equal(rateLimit.kind, 'rate_limit');
  assert.match(rateLimit.message, /too many messages/i);

  const circuitBreaker = helpers.classifyChatError({
    status: 503,
    serverError: "Today's chat budget has been reached.",
    isTimeout: false,
    isOffline: false,
  });
  assert.equal(circuitBreaker.kind, 'circuit_breaker');
  assert.match(circuitBreaker.message, /\[locphan2207@gmail\.com\]\(mailto:locphan2207@gmail\.com\)/);
});

test('parseUrlParams and sanitizePrompt validate ?char=, enforce 500-char cap, and keep XSS inert', () => {
  const helpers = loadHelpersOnly();

  assert.deepEqual({ ...helpers.parseUrlParams('?char=cat&q=Hello%20Loc') }, {
    char: 'cat',
    q: 'Hello Loc',
  });
  assert.deepEqual({ ...helpers.parseUrlParams('?char=%20REINDEER%20&q=Line1%0ALine2%00test') }, {
    char: 'reindeer',
    q: 'Line1 Line2test',
  });
  assert.deepEqual({ ...helpers.parseUrlParams('?char=dragon&q=%20%20%20') }, {
    char: null,
    q: null,
  });

  const longPrompt = 'a'.repeat(700);
  const parsedLong = helpers.parseUrlParams(`?q=${longPrompt}`);
  assert.equal(parsedLong.q?.length, helpers.MAX_USER_MESSAGE_CHARS);

  const xssPayload = '<img src=x onerror=alert(1)>';
  const parsedXss = helpers.parseUrlParams(`?char=${encodeURIComponent(xssPayload)}&q=${encodeURIComponent(xssPayload)}`);
  assert.equal(parsedXss.char, null);
  assert.equal(parsedXss.q, xssPayload);

  assert.equal(
    helpers.buildNewChatUrl('https://loc-phan.cloud.run/?char=Reindeer&q=Side+projects#top'),
    '/?char=reindeer#top',
  );
  assert.equal(
    helpers.buildNewChatUrl('https://loc-phan.cloud.run/?char=invalid&q=Hi'),
    '/',
  );
});

test('client fetch timeout triggers dot error animation and Retry recovers without duplicating messages', async () => {
  const sentPayloads: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  let attempt = 0;

  const harness = createClientHarness({
    timeoutMs: 25,
    fetchImpl: (_url, init) => {
      attempt += 1;
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      sentPayloads.push(parsed);

      if (attempt === 1) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          reply: 'Loc builds distributed systems at Google.',
          emotion: 'excited',
          sessionToken: 'tok-123',
          cards: [],
          visual: null,
        }),
      });
    },
  });

  harness.submitPrompt('What does Loc build at Google?');
  await flushAsync(80);

  // First attempt timed out -> engine.triggerError() called, error notice + Retry button rendered
  assert.equal(attempt, 1);
  assert.ok(harness.engineCalls.some((c) => c.method === 'triggerError'));
  assert.equal(harness.body.className.includes('emo-error'), true);

  const errorBoxes = harness.messages.findAll((el) => el.classList.contains('msg__text--error'));
  assert.equal(errorBoxes.length, 1);
  assert.equal(errorBoxes[0]?.dataset.errorKind, 'timeout');

  const retryBtns = harness.messages.findAll((el) => el.classList.contains('retry-btn'));
  assert.equal(retryBtns.length, 1);

  // Click Retry -> succeeds without duplicating user message in DOM or history payload
  retryBtns[0]?.click();
  await flushAsync(60);

  assert.equal(attempt, 2);
  assert.equal(sentPayloads[1]?.messages.length, 1);
  assert.deepEqual(sentPayloads[1]?.messages[0], {
    role: 'user',
    content: 'What does Loc build at Google?',
  });

  const userBubbles = harness.messages.findAll((el) => el.classList.contains('msg--user'));
  assert.equal(userBubbles.length, 1);

  const remainingErrors = harness.messages.findAll((el) => el.classList.contains('msg__text--error'));
  assert.equal(remainingErrors.length, 0);

  const aiTexts = harness.messages.findAll((el) => el.classList.contains('msg__text'));
  assert.equal(aiTexts.length, 1);
  assert.match(aiTexts[0]?.textContent ?? '', /distributed systems/i);
});

test('503 circuit breaker surfaces owner email, repeated Retry keeps 1 user turn, and New chat strips ?q=', async () => {
  const sentPayloads: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  let attempt = 0;

  const harness = createClientHarness({
    href: 'https://loc-phan.cloud.run/?char=reindeer&q=Show+me+side+projects',
    fetchImpl: async (_url, init) => {
      attempt += 1;
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      sentPayloads.push(parsed);

      if (attempt === 1) {
        return {
          ok: false,
          status: 503,
          json: async () => ({
            error: "Today's chat budget has been reached. You can still reach Loc directly at locphan2207@gmail.com.",
          }),
        };
      }
      if (attempt === 2) {
        return {
          ok: false,
          status: 429,
          json: async () => ({
            error: 'Too many messages right now — please wait a moment and try again.',
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          reply: 'Here are Loc’s 2026 side projects.',
          emotion: 'love',
          cards: [],
          visual: null,
        }),
      };
    },
  });

  await flushAsync(50);

  // ?char=reindeer passed to engine & ?q= auto-submitted on load
  assert.equal(harness.getEngineInitOptions()?.initialCharacter, 'reindeer');
  assert.equal(attempt, 1);
  assert.equal(sentPayloads[0]?.messages.length, 1);
  assert.equal(sentPayloads[0]?.messages[0]?.content, 'Show me side projects');

  // 503 notice includes clickable mailto:locphan2207@gmail.com link
  const mailLinks = harness.messages.findAll((el) => el.tagName === 'A' && el.href === 'mailto:locphan2207@gmail.com');
  assert.equal(mailLinks.length, 1);

  // First retry hits 429
  harness.messages.findAll((el) => el.classList.contains('retry-btn'))[0]?.click();
  await flushAsync(50);
  assert.equal(attempt, 2);
  assert.equal(sentPayloads[1]?.messages.length, 1);
  assert.equal(
    harness.messages.findAll((el) => el.classList.contains('msg__text--error'))[0]?.dataset.errorKind,
    'rate_limit',
  );

  // Second retry succeeds -> still only 1 user bubble in DOM and 1 user message in payload
  harness.messages.findAll((el) => el.classList.contains('retry-btn'))[0]?.click();
  await flushAsync(50);
  assert.equal(attempt, 3);
  assert.equal(sentPayloads[2]?.messages.length, 1);
  assert.equal(harness.messages.findAll((el) => el.classList.contains('msg--user')).length, 1);

  // Clicking New chat strips ?q= while preserving ?char=reindeer
  harness.newChatBtn.click();
  assert.deepEqual(harness.replaceStateCalls, ['/?char=reindeer']);
});

test('getFeaturedProjectAction and sanitizeFollowUpChips match featured projects and clamp chips', () => {
  const helpers = loadHelpersOnly();

  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Meridian', url: 'https://meridianstock.app/' })?.prompt,
    'How is Meridian built?',
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Aurelian', url: 'https://aurelian.cloud.run/' })?.prompt,
    'How is Aurelian built?',
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Kanji Card', url: 'https://kanjicard.app/' })?.prompt,
    'How is Kanji Card built?',
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Vitrine', url: 'https://vitrine.cloud.run/' })?.prompt,
    'How is Vitrine built?',
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Interactive AI Portfolio (portfolio-ai)', url: null })?.prompt,
    'How is portfolio-ai built?',
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Portfolio', url: 'https://loc-phan.cloud.run/' })?.prompt,
    'How is portfolio-ai built?',
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Portfolio', url: 'https://loc-phan.com/' })?.prompt,
    'How is portfolio-ai built?',
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Portfolio', url: 'https://www.loc-phan.com/' })?.prompt,
    'How is portfolio-ai built?',
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Classic portfolio', url: 'https://loc-phan.com/portfolio/' }),
    null,
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Classic portfolio', url: 'https://loc-phan.com/portfolio' }),
    null,
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Classic portfolio', url: 'https://www.loc-phan.com/portfolio/' }),
    null,
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Portfolio', url: 'https://loc-phan.com.evil.example/' }),
    null,
  );
  assert.deepEqual(
    {
      ...helpers.getFeaturedProjectAction({
        title: 'Enterprise Sales & Support Platform',
        url: 'https://loc-phan.com/',
      }),
    },
    {
      id: 'google-enterprise',
      label: "Ask how it's built",
      prompt: "What did Loc build on Google's Enterprise Sales & Support Platform?",
    },
  );
  assert.deepEqual(
    {
      ...helpers.getFeaturedProjectAction({
        title: 'Self-Service Admin API and Bulk Import',
        url: null,
      }),
    },
    {
      id: 'google-enterprise',
      label: "Ask how it's built",
      prompt: "What did Loc build on Google's Enterprise Sales & Support Platform?",
    },
  );
  assert.deepEqual(
    {
      ...helpers.getFeaturedProjectAction({
        title: 'Customer Support Case Management',
        url: 'https://loc-phan.com',
      }),
    },
    {
      id: 'google-db-migration',
      label: "Ask how it's built",
      prompt: 'How did Loc lead the database and RPC migration at Google?',
    },
  );
  assert.deepEqual(
    {
      ...helpers.getFeaturedProjectAction({
        title: 'Database & RPC Access Migration',
        url: null,
      }),
    },
    {
      id: 'google-db-migration',
      label: "Ask how it's built",
      prompt: 'How did Loc lead the database and RPC migration at Google?',
    },
  );
  assert.deepEqual(
    {
      ...helpers.getFeaturedProjectAction({
        title: 'Agentic System & SKILLs',
        url: 'https://loc-phan.com/',
      }),
    },
    {
      id: 'google-agentic',
      label: "Ask how it's built",
      prompt: "Tell me about Loc's agentic design and SKILLs work at Google.",
    },
  );
  assert.deepEqual(
    {
      ...helpers.getFeaturedProjectAction({
        title: 'Two-Tower ML & LLM Recommendation Serving',
        url: 'https://loc-phan.com',
      }),
    },
    {
      id: 'google-ml-serving',
      label: "Ask how it's built",
      prompt: "How does Loc's Two-Tower ML and LLM recommendation serving work?",
    },
  );
  assert.deepEqual(
    {
      ...helpers.getFeaturedProjectAction({
        title: 'Real-Time ML and LLM Recommendation Engine',
        url: null,
      }),
    },
    {
      id: 'google-ml-serving',
      label: "Ask how it's built",
      prompt: "How does Loc's Two-Tower ML and LLM recommendation serving work?",
    },
  );
  assert.equal(
    helpers.getFeaturedProjectAction({
      title: 'Google Cloud Portfolio',
      url: 'https://loc-phan.com/',
    }),
    null,
  );
  assert.equal(
    helpers.getFeaturedProjectAction({
      title: 'On-Call Reliability',
      url: 'https://loc-phan.com/',
    }),
    null,
  );
  assert.equal(
    helpers.getFeaturedProjectAction({
      title: 'Technical Skills',
      url: 'https://loc-phan.com/',
    }),
    null,
  );
  assert.equal(
    helpers.getFeaturedProjectAction({
      title: 'Smarkets Betting Exchange',
      url: 'https://loc-phan.com/',
    }),
    null,
  );
  assert.equal(
    helpers.getFeaturedProjectAction({
      title: 'Smarkets Database Migration',
      url: 'https://loc-phan.com/',
    }),
    null,
  );
  assert.equal(
    helpers.getFeaturedProjectAction({
      title: 'Classic Portfolio',
      url: 'https://loc-phan.com/',
    }),
    null,
  );

  const sanitized = helpers.sanitizeFollowUpChips([
    '  How is Meridian\nbuilt? ',
    'how is meridian built?',
    '',
    'A'.repeat(100),
    'Tell me about Smarkets',
    'Fourth chip ignored',
  ]);
  assert.equal(sanitized.length, 3);
  assert.equal(sanitized[0], 'How is Meridian built?');
  assert.equal(sanitized[1]?.length, helpers.MAX_FOLLOW_UP_CHARS);
  assert.equal(sanitized[2], 'Tell me about Smarkets');
});

test('featured project cards render Ask how it is built without nesting button inside anchor and submit targeted prompt', async () => {
  const sentPrompts: string[] = [];
  let turn = 0;

  const harness = createClientHarness({
    fetchImpl: async (_url, init) => {
      turn += 1;
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      sentPrompts.push(parsed.messages[parsed.messages.length - 1]?.content ?? '');

      if (turn === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            reply: 'Here are Loc’s featured 2026 projects.',
            emotion: 'excited',
            cards: [
              {
                kicker: '2026 PROJECT',
                title: 'Meridian',
                desc: 'Plain-English stock verdicts.',
                url: 'https://meridianstock.app/',
              },
              {
                kicker: '2026 PROJECT',
                title: 'Kanji Card',
                desc: 'Tactile Japanese flashcards.',
                url: 'https://kanjicard.app/',
              },
              {
                kicker: '2026 PROJECT',
                title: 'Interactive AI Portfolio (portfolio-ai)',
                desc: '6,600-dot 3D companion.',
                url: null,
              },
              {
                kicker: 'LINK',
                title: 'Classic Portfolio',
                desc: 'Visit loc-phan.com/portfolio/.',
                url: 'https://loc-phan.com/portfolio/',
              },
            ],
            visual: null,
            followUps: ['How is Kanji Card built?', 'What does Loc build at Google?'],
          }),
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          reply: 'Meridian is built with SvelteKit (Svelte 5 runes), TypeScript, and Vite on adapter-node.',
          emotion: 'excited',
          cards: [],
          visual: null,
          followUps: [],
        }),
      };
    },
  });

  harness.submitPrompt("Show me Loc's side projects.");
  await flushAsync(50);

  const projectCards = harness.messages.findAll((el) => el.classList.contains('icard--project'));
  assert.equal(projectCards.length, 3);
  for (const card of projectCards) {
    // Featured project card container must be a DIV, never an A wrapping a BUTTON
    assert.equal(card.tagName, 'DIV');
    const nestedButtonsInLinks = card.findAll((el) => {
      if (el.tagName !== 'BUTTON') return false;
      let cur = el.parentNode;
      while (cur) {
        if (cur.tagName === 'A') return true;
        cur = cur.parentNode;
      }
      return false;
    });
    assert.equal(nestedButtonsInLinks.length, 0);
  }

  // Non-featured link card stays an anchor
  const nonProjectLinkCards = harness.messages.findAll(
    (el) => el.tagName === 'A' && el.classList.contains('icard'),
  );
  assert.equal(nonProjectLinkCards.length, 1);
  assert.equal(nonProjectLinkCards[0]?.href, 'https://loc-phan.com/portfolio/');

  // Meridian card has both Ask how it's built button and external Visit site link
  const meridianCard = projectCards[0];
  const meridianAskBtn = meridianCard?.findAll((el) => el.classList.contains('icard__ask-btn'))[0];
  const meridianExtLink = meridianCard?.findAll((el) => el.classList.contains('icard__link'))[0];
  assert.equal(meridianAskBtn?.textContent, "Ask how it's built");
  assert.equal(meridianExtLink?.href, 'https://meridianstock.app/');

  // Dynamic follow-up chips replaced starter chips
  assert.equal(harness.starterChipsEl.dataset.mode, 'followup');
  const followUpChips = harness.starterChipsEl.findAll((el) => el.classList.contains('chip'));
  assert.deepEqual(
    followUpChips.map((c) => c.textContent),
    ['How is Kanji Card built?', 'What does Loc build at Google?'],
  );

  // Clicking "Ask how it's built" submits targeted question and starts Thinking
  const thinkingCountBefore = harness.engineCalls.filter((c) => c.method === 'startThinking').length;
  meridianAskBtn?.click();
  await flushAsync(50);

  assert.equal(sentPrompts[1], 'How is Meridian built?');
  assert.equal(
    harness.engineCalls.filter((c) => c.method === 'startThinking').length,
    thinkingCountBefore + 1,
  );

  // Second reply had empty followUps -> falls back to starter chips
  assert.equal(harness.starterChipsEl.dataset.mode, 'starter');
  const fallbackChips = harness.starterChipsEl.findAll((el) => el.classList.contains('chip'));
  assert.deepEqual(
    fallbackChips.map((c) => c.textContent),
    ['Google systems', 'Side projects', 'Work at Smarkets', 'Get in touch'],
  );
});

test('isAiPortfolioSelfUrl and getAnsweredArchitectureProjectIds detect current-site URLs and answered build prompts', () => {
  const helpers = loadHelpersOnly();

  assert.equal(helpers.isAiPortfolioSelfUrl('https://loc-phan.com'), true);
  assert.equal(helpers.isAiPortfolioSelfUrl('https://loc-phan.com/'), true);
  assert.equal(helpers.isAiPortfolioSelfUrl('https://www.loc-phan.com/'), true);
  assert.equal(helpers.isAiPortfolioSelfUrl('https://loc-phan.cloud.run/'), true);
  assert.equal(helpers.isAiPortfolioSelfUrl('https://loc-phan.com/portfolio/'), false);
  assert.equal(helpers.isAiPortfolioSelfUrl('https://loc-phan.com/portfolio'), false);
  assert.equal(helpers.isAiPortfolioSelfUrl('https://aurelian.cloud.run/'), false);
  assert.equal(helpers.isAiPortfolioSelfUrl('https://meridianstock.app/'), false);
  assert.equal(helpers.isAiPortfolioSelfUrl('https://vitrine.cloud.run/'), false);
  assert.equal(helpers.isAiPortfolioSelfUrl('https://github.com/locphan2207'), false);
  assert.equal(helpers.isAiPortfolioSelfUrl('https://loc-phan.com.evil.example/'), false);

  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: "Show me Loc's side projects.", visual: null })],
    [],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'Tell me about Aurelian', visual: 'aurelian-architecture' })],
    ['aurelian'],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'Tell me about Meridian', visual: null })],
    [],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'Tell me about Meridian', visual: 'meridian-architecture' })],
    ['meridian'],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'Tell me about Kanji Card', visual: 'kanji-card-architecture' })],
    ['kanji-card'],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'Tell me about Vitrine', visual: 'vitrine-architecture' })],
    ['vitrine'],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'What does Loc build at Google?', visual: 'google-system' })],
    [],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: "Tell me about Loc's tech stack and technical skills", visual: null })],
    [],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'Tell me about Loc at Google', visual: 'agentic-system' })],
    ['google-agentic'],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'Tell me about Loc at Google', visual: 'ml-serving' })],
    ['google-ml-serving'],
  );
  assert.deepEqual(
    [
      ...helpers.getAnsweredArchitectureProjectIds({
        prompt: "Tell me about Loc's agentic design and SKILLs work at Google.",
        visual: null,
      }),
    ],
    ['google-agentic'],
  );
  assert.deepEqual(
    [
      ...helpers.getAnsweredArchitectureProjectIds({
        prompt: "How does Loc's Two-Tower ML and LLM recommendation serving work?",
        visual: null,
      }),
    ],
    ['google-ml-serving'],
  );
  assert.deepEqual(
    [
      ...helpers.getAnsweredArchitectureProjectIds({
        prompt: 'How did Loc lead the database and RPC migration at Google?',
        visual: 'google-system',
      }),
    ],
    ['google-db-migration'],
  );
  assert.deepEqual(
    [
      ...helpers.getAnsweredArchitectureProjectIds({
        prompt: "What did Loc build on Google's Enterprise Sales & Support Platform?",
        visual: 'google-system',
      }),
    ],
    ['google-enterprise'],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'How is portfolio-ai built?', visual: 'meta-architecture' })],
    ['portfolio-ai'],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'How does this AI portfolio work?', visual: null })],
    ['portfolio-ai'],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'Walk me through your code', visual: 'meta-architecture' })],
    ['portfolio-ai'],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'How is Aurelian built?', visual: null })],
    ['aurelian'],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'How is Meridian built?', visual: null })],
    ['meridian'],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: "Tell me about Kanji Card's architecture", visual: null })],
    ['kanji-card'],
  );
  assert.deepEqual(
    [...helpers.getAnsweredArchitectureProjectIds({ prompt: 'How is Vitrine built?', visual: null })],
    ['vitrine'],
  );
});

test('Google project highlight cards render targeted Ask how it is built actions, omit self-links, and suppress loops once answered', async () => {
  let turn = 0;
  const sentPrompts: string[] = [];

  const harness = createClientHarness({
    fetchImpl: async (_url, init) => {
      turn += 1;
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      sentPrompts.push(parsed.messages[parsed.messages.length - 1]?.content ?? '');

      if (turn === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            reply:
              'At Google, Loc builds enterprise systems, customer-facing agentic workflows, and ML recommendation serving.',
            emotion: 'excited',
            visual: 'google-system',
            cards: [
              {
                kicker: 'GOOGLE • ENTERPRISE',
                title: 'Enterprise Sales & Support Platform',
                desc: 'Enterprise search UI, A/B experimentation, and Admin bulk import APIs.',
                url: 'https://loc-phan.com/',
              },
              {
                kicker: 'GOOGLE • APPLIED AI',
                title: 'Agentic System & SKILLs',
                desc: 'Customer-facing agentic workflows and authored SKILLs.',
                url: 'https://loc-phan.com/',
              },
              {
                kicker: 'GOOGLE • ML SERVING',
                title: 'Two-Tower ML & LLM Recommendation Serving',
                desc: 'Real-time feature fetching, KNN ranking, and A/B experiments.',
                url: 'https://loc-phan.com',
              },
              {
                kicker: 'GOOGLE • CASE MGMT',
                title: 'Customer Support Case Management',
                desc: 'Multi-year distributed SQL and typed RPC access migration across 10+ teams.',
                url: 'https://loc-phan.com',
              },
              {
                kicker: 'GOOGLE • OPERATIONS',
                title: 'On-Call Reliability',
                desc: '3 a.m. pager rotation, runbooks, and observability improvements.',
                url: 'https://loc-phan.com/',
              },
            ],
            followUps: ["Tell me about Loc's agentic design and SKILLs work at Google."],
          }),
        };
      }
      if (turn === 2) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            reply: 'Here is how portfolio-ai is built with the 6,600-dot canvas and Cloud Run.',
            emotion: 'excited',
            visual: 'meta-architecture',
            cards: [],
            followUps: [],
          }),
        };
      }
      if (turn === 3) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            reply:
              'Loc works on an externally customer-facing agentic system at Google, authoring SKILLs that gather partner-team tool data and help center articles.',
            emotion: 'excited',
            visual: 'agentic-system',
            cards: [
              {
                kicker: 'GOOGLE • APPLIED AI',
                title: 'Agentic System & SKILLs',
                desc: 'Externally customer-facing agentic workflows reaching millions of customers.',
                url: 'https://loc-phan.com/',
              },
            ],
            followUps: ["How does Loc's Two-Tower ML and LLM recommendation serving work?"],
          }),
        };
      }
      if (turn === 4) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            reply:
              'Loc built end-to-end live serving for a Two-Tower recommendation model with live multi-service feature fetching, KNN ranking, and LLM query extraction.',
            emotion: 'excited',
            visual: 'ml-serving',
            cards: [
              {
                kicker: 'GOOGLE • ML SERVING',
                title: 'Two-Tower ML & LLM Recommendation Serving',
                desc: 'Live feature fetching, KNN ranking, and staged A/B rollouts.',
                url: 'https://loc-phan.com/',
              },
            ],
            followUps: [],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          reply:
            'Loc owned a multi-year migration of core case metadata from a legacy datastore to normalized distributed SQL and typed RPC APIs across 10+ teams.',
          emotion: 'excited',
          visual: 'google-system',
          cards: [
            {
              kicker: 'GOOGLE • CASE MGMT',
              title: 'Database & RPC Access Migration',
              desc: 'Zero-downtime cutovers across 10+ teams.',
              url: 'https://loc-phan.com/',
            },
            {
              kicker: 'GOOGLE • APPLIED AI',
              title: 'Agentic System & SKILLs',
              desc: 'Authored SKILLs for customer-facing answers.',
              url: null,
            },
          ],
          followUps: [],
        }),
      };
    },
  });

  // Turn 1: Broad Google overview renders targeted Ask how it's built buttons for the 4 verified Google projects,
  // hides Visit site ↗ on self-site URLs, and keeps unrecognized Google cards as plain non-button cards.
  harness.submitPrompt('What does Loc build at Google?');
  await flushAsync(50);

  const turn1Assistant = harness.messages.findAll((el) => el.classList.contains('msg--ai'))[0];
  assert.ok(turn1Assistant);
  const turn1Cards = turn1Assistant.findAll((el) => el.classList.contains('icard'));
  assert.equal(turn1Cards.length, 5);
  assert.equal(turn1Assistant.findAll((el) => el.classList.contains('icard__link')).length, 0);

  const expectedTargets = [
    {
      project: 'google-enterprise',
      prompt: "What did Loc build on Google's Enterprise Sales & Support Platform?",
    },
    {
      project: 'google-agentic',
      prompt: "Tell me about Loc's agentic design and SKILLs work at Google.",
    },
    {
      project: 'google-ml-serving',
      prompt: "How does Loc's Two-Tower ML and LLM recommendation serving work?",
    },
    {
      project: 'google-db-migration',
      prompt: 'How did Loc lead the database and RPC migration at Google?',
    },
  ];
  for (let i = 0; i < expectedTargets.length; i++) {
    const card = turn1Cards[i];
    const target = expectedTargets[i]!;
    assert.ok(card);
    assert.equal(card.tagName, 'DIV');
    assert.equal(card.classList.contains('icard--project'), true);
    assert.equal(card.dataset.project, target.project);
    const askBtns = card.findAll((el) => el.classList.contains('icard__ask-btn'));
    assert.equal(askBtns.length, 1);
    assert.equal(askBtns[0]?.textContent, "Ask how it's built");
    assert.equal(askBtns[0]?.dataset.prompt, target.prompt);
    assert.notEqual(askBtns[0]?.dataset.prompt, 'How is portfolio-ai built?');
  }

  // 5th card ("On-Call Reliability") is unrecognized -> plain card, never misclassified as portfolio-ai.
  const unrecognizedCard = turn1Cards[4];
  assert.ok(unrecognizedCard);
  assert.equal(unrecognizedCard.tagName, 'DIV');
  assert.equal(unrecognizedCard.classList.contains('icard--project'), false);
  assert.equal(unrecognizedCard.dataset.project, undefined);
  assert.equal(unrecognizedCard.findAll((el) => el.classList.contains('icard__ask-btn')).length, 0);
  assert.equal(unrecognizedCard.findAll((el) => el.classList.contains('icard__link')).length, 0);

  // Turn 2: Ask about portfolio-ai so latest answer is about Portfolio AI.
  harness.submitPrompt('How is portfolio-ai built?');
  await flushAsync(50);
  assert.equal(sentPrompts[1], 'How is portfolio-ai built?');

  // Turn 3: Scroll back up & click Turn 1's Agentic System & SKILLs button -> sends Google Agentic prompt,
  // renders agentic-system visual, and suppresses the redundant Ask how it's built button on the Agentic reply card.
  const agenticAskBtn = turn1Cards[1]?.findAll((el) => el.classList.contains('icard__ask-btn'))[0];
  agenticAskBtn?.click();
  await flushAsync(50);

  assert.equal(sentPrompts[2], "Tell me about Loc's agentic design and SKILLs work at Google.");
  const turn3Assistant = harness.messages.findAll((el) => el.classList.contains('msg--ai'))[2];
  assert.ok(turn3Assistant);
  assert.equal(turn3Assistant.findAll((el) => el.getAttribute('data-visual') === 'agentic-system').length, 1);
  const turn3Cards = turn3Assistant.findAll((el) => el.classList.contains('icard'));
  assert.equal(turn3Cards.length, 1);
  assert.equal(turn3Cards[0]?.tagName, 'DIV');
  assert.equal(turn3Cards[0]?.classList.contains('icard--project'), false);
  assert.equal(turn3Cards[0]?.findAll((el) => el.classList.contains('icard__ask-btn')).length, 0);
  assert.equal(turn3Cards[0]?.findAll((el) => el.classList.contains('icard__link')).length, 0);

  // Turn 4: Scroll back up & click Turn 1's Two-Tower ML button -> sends Two-Tower ML prompt,
  // renders ml-serving visual, and suppresses the redundant Ask how it's built button on the ML reply card.
  const mlAskBtn = turn1Cards[2]?.findAll((el) => el.classList.contains('icard__ask-btn'))[0];
  mlAskBtn?.click();
  await flushAsync(50);

  assert.equal(sentPrompts[3], "How does Loc's Two-Tower ML and LLM recommendation serving work?");
  const turn4Assistant = harness.messages.findAll((el) => el.classList.contains('msg--ai'))[3];
  assert.ok(turn4Assistant);
  assert.equal(turn4Assistant.findAll((el) => el.getAttribute('data-visual') === 'ml-serving').length, 1);
  const turn4Cards = turn4Assistant.findAll((el) => el.classList.contains('icard'));
  assert.equal(turn4Cards.length, 1);
  assert.equal(turn4Cards[0]?.tagName, 'DIV');
  assert.equal(turn4Cards[0]?.classList.contains('icard--project'), false);
  assert.equal(turn4Cards[0]?.findAll((el) => el.classList.contains('icard__ask-btn')).length, 0);
  assert.equal(turn4Cards[0]?.findAll((el) => el.classList.contains('icard__link')).length, 0);

  // Turn 5: Scroll back up & click Turn 1's Case Management button -> sends DB & RPC migration prompt,
  // suppresses the redundant DB migration card button, while keeping an unrelated Agentic card interactive.
  const dbAskBtn = turn1Cards[3]?.findAll((el) => el.classList.contains('icard__ask-btn'))[0];
  dbAskBtn?.click();
  await flushAsync(50);

  assert.equal(sentPrompts[4], 'How did Loc lead the database and RPC migration at Google?');
  const turn5Assistant = harness.messages.findAll((el) => el.classList.contains('msg--ai'))[4];
  assert.ok(turn5Assistant);
  const turn5Cards = turn5Assistant.findAll((el) => el.classList.contains('icard'));
  assert.equal(turn5Cards.length, 2);
  assert.equal(turn5Cards[0]?.classList.contains('icard--project'), false);
  assert.equal(turn5Cards[0]?.findAll((el) => el.classList.contains('icard__ask-btn')).length, 0);
  assert.equal(turn5Cards[1]?.dataset.project, 'google-agentic');
  assert.equal(turn5Cards[1]?.findAll((el) => el.classList.contains('icard__ask-btn')).length, 1);
});

test('inline project cards omit redundant Ask how it is built loops and self-referential Visit site links', async () => {
  let turn = 0;
  const sentPrompts: string[] = [];

  const harness = createClientHarness({
    fetchImpl: async (_url, init) => {
      turn += 1;
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      sentPrompts.push(parsed.messages[parsed.messages.length - 1]?.content ?? '');

      if (turn === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            reply: 'Here are Loc’s featured 2026 projects.',
            emotion: 'excited',
            visual: null,
            cards: [
              {
                kicker: 'STOCK INSIGHTS',
                title: 'Meridian',
                desc: 'Plain-English stock verdicts.',
                url: 'https://meridianstock.app/',
              },
              {
                kicker: 'JAPANESE FLASHCARDS',
                title: 'Kanji Card',
                desc: 'Tactile paper-like Japanese flashcards.',
                url: 'https://kanjicard.app/',
              },
              {
                kicker: 'INTERACTIVE PORTFOLIO',
                title: 'Interactive AI Portfolio',
                desc: '6,600-dot 3D companion.',
                url: 'https://loc-phan.com/',
              },
            ],
            followUps: [],
          }),
        };
      }
      if (turn === 2) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            reply: 'Here is how portfolio-ai is built.',
            emotion: 'excited',
            visual: 'meta-architecture',
            cards: [
              {
                kicker: 'Portfolio Architecture',
                title: 'Interactive AI Portfolio',
                desc: 'Explore the live conversational portfolio combining a 3D dot engine with Vertex AI and Cloud Run.',
                url: 'https://loc-phan.com/',
              },
            ],
            followUps: ['How is Meridian built?'],
          }),
        };
      }
      if (turn === 3) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            reply: 'Meridian is built with SvelteKit, TypeScript, and Vite.',
            emotion: 'excited',
            visual: 'meridian-architecture',
            cards: [
              {
                kicker: 'Featured Project',
                title: 'Meridian',
                desc: 'Plain-English stock verdicts.',
                url: 'https://meridianstock.app/',
              },
            ],
            followUps: [],
          }),
        };
      }
      if (turn === 4) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            reply: 'Kanji Card compiles 2,524 kanji into 24 on-demand static deck files.',
            emotion: 'excited',
            visual: 'kanji-card-architecture',
            cards: [
              {
                kicker: 'Featured Project',
                title: 'Kanji Card',
                desc: 'Tactile paper-like Japanese flashcards.',
                url: 'https://kanjicard.app/',
              },
            ],
            followUps: [],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          reply: 'Here is how portfolio-ai is built, plus other featured projects.',
          emotion: 'excited',
          visual: 'meta-architecture',
          cards: [
            {
              kicker: 'Portfolio Architecture',
              title: 'Interactive AI Portfolio',
              desc: 'Self-referential card should be omitted.',
              url: 'https://loc-phan.com/',
            },
            {
              kicker: 'Featured Project',
              title: 'Kanji Card',
              desc: 'Tactile paper-like Japanese flashcards.',
              url: 'https://kanjicard.app/',
            },
          ],
          followUps: [],
        }),
      };
    },
  });

  // Turn 1: Side projects list keeps Ask how it's built on Meridian, Kanji Card, and Interactive AI Portfolio,
  // but hides Visit site ↗ on Interactive AI Portfolio since https://loc-phan.com/ is the current site.
  harness.submitPrompt("Show me Loc's side projects.");
  await flushAsync(50);

  const turn1Assistant = harness.messages.findAll((el) => el.classList.contains('msg--ai'))[0];
  const turn1MeridianCard = turn1Assistant?.findAll((el) => el.dataset.project === 'meridian')[0];
  const turn1KanjiCard = turn1Assistant?.findAll((el) => el.dataset.project === 'kanji-card')[0];
  const turn1PortfolioCard = turn1Assistant?.findAll((el) => el.dataset.project === 'portfolio-ai')[0];
  assert.ok(turn1MeridianCard);
  assert.ok(turn1KanjiCard);
  assert.ok(turn1PortfolioCard);
  assert.equal(turn1PortfolioCard.findAll((el) => el.classList.contains('icard__ask-btn')).length, 1);
  assert.equal(turn1PortfolioCard.findAll((el) => el.classList.contains('icard__link')).length, 0);

  // Turn 2: Clicking Ask how it's built on Interactive AI Portfolio submits "How is portfolio-ai built?"
  // and omits the redundant self-referential Portfolio Architecture card completely (no infinite loop).
  const portfolioAskBtn = turn1PortfolioCard.findAll((el) => el.classList.contains('icard__ask-btn'))[0];
  portfolioAskBtn?.click();
  await flushAsync(50);

  assert.equal(sentPrompts[1], 'How is portfolio-ai built?');
  const turn2Assistant = harness.messages.findAll((el) => el.classList.contains('msg--ai'))[1];
  assert.ok(turn2Assistant);
  assert.equal(turn2Assistant.findAll((el) => el.getAttribute('data-visual') === 'meta-architecture').length, 1);
  assert.equal(turn2Assistant.findAll((el) => el.classList.contains('inline-cards')).length, 0);
  assert.equal(turn2Assistant.findAll((el) => el.classList.contains('icard__ask-btn')).length, 0);

  // Turn 3: Going back to Turn 1's Meridian card and clicking Ask how it's built submits
  // "How is Meridian built?" (never "How is portfolio-ai built?"), and renders Meridian's card
  // as a direct external link without a redundant Ask how it's built button.
  const meridianAskBtn = turn1MeridianCard.findAll((el) => el.classList.contains('icard__ask-btn'))[0];
  meridianAskBtn?.click();
  await flushAsync(50);

  assert.equal(sentPrompts[2], 'How is Meridian built?');
  const turn3Assistant = harness.messages.findAll((el) => el.classList.contains('msg--ai'))[2];
  assert.ok(turn3Assistant);
  assert.equal(turn3Assistant.findAll((el) => el.getAttribute('data-visual') === 'meridian-architecture').length, 1);
  const turn3Cards = turn3Assistant.findAll((el) => el.classList.contains('icard'));
  assert.equal(turn3Cards.length, 1);
  assert.equal(turn3Cards[0]?.tagName, 'A');
  assert.equal(turn3Cards[0]?.href, 'https://meridianstock.app/');
  assert.equal(turn3Cards[0]?.findAll((el) => el.classList.contains('icard__ask-btn')).length, 0);

  // Turn 4: Going back to Turn 1's Kanji Card and clicking Ask how it's built submits
  // "How is Kanji Card built?" (never "How is portfolio-ai built?"), and renders Kanji Card
  // as a direct external link without a redundant Ask how it's built button.
  const kanjiAskBtn = turn1KanjiCard.findAll((el) => el.classList.contains('icard__ask-btn'))[0];
  kanjiAskBtn?.click();
  await flushAsync(50);

  assert.equal(sentPrompts[3], 'How is Kanji Card built?');
  const turn4Assistant = harness.messages.findAll((el) => el.classList.contains('msg--ai'))[3];
  assert.ok(turn4Assistant);
  assert.equal(turn4Assistant.findAll((el) => el.getAttribute('data-visual') === 'kanji-card-architecture').length, 1);
  const turn4Cards = turn4Assistant.findAll((el) => el.classList.contains('icard'));
  assert.equal(turn4Cards.length, 1);
  assert.equal(turn4Cards[0]?.tagName, 'A');
  assert.equal(turn4Cards[0]?.href, 'https://kanjicard.app/');
  assert.equal(turn4Cards[0]?.findAll((el) => el.classList.contains('icard__ask-btn')).length, 0);

  // Turn 5: Asking how portfolio-ai is built still renders OTHER project cards cleanly.
  harness.submitPrompt('How is portfolio-ai built?');
  await flushAsync(50);

  const turn5Assistant = harness.messages.findAll((el) => el.classList.contains('msg--ai'))[4];
  assert.ok(turn5Assistant);
  const turn5Cards = turn5Assistant.findAll((el) => el.classList.contains('icard'));
  assert.equal(turn5Cards.length, 1);
  assert.equal(turn5Cards[0]?.dataset.project, 'kanji-card');
  assert.equal(turn5Cards[0]?.findAll((el) => el.classList.contains('icard__ask-btn')).length, 1);
  assert.equal(turn5Cards[0]?.findAll((el) => el.classList.contains('icard__link')).length, 1);
});

test('clicking a dynamic follow-up chip submits it immediately and New chat resets chips to starters', async () => {
  const sentPrompts: string[] = [];

  const harness = createClientHarness({
    fetchImpl: async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      sentPrompts.push(parsed.messages[parsed.messages.length - 1]?.content ?? '');

      return {
        ok: true,
        status: 200,
        json: async () => ({
          reply: 'Loc builds full-stack and ML systems at Google.',
          emotion: 'excited',
          cards: [],
          visual: 'google-system',
          followUps: ['How did the SQL migration work?', 'How is portfolio-ai built?'],
        }),
      };
    },
  });

  harness.submitPrompt('What does Loc build at Google?');
  await flushAsync(50);

  assert.equal(harness.starterChipsEl.dataset.mode, 'followup');
  const followUpChips = harness.starterChipsEl.findAll((el) => el.classList.contains('chip--followup'));
  assert.equal(followUpChips.length, 2);

  // Click first dynamic follow-up chip
  followUpChips[0]?.click();
  await flushAsync(50);
  assert.equal(sentPrompts[1], 'How did the SQL migration work?');

  // Click New chat -> resets chip row to starter chips
  harness.newChatBtn.click();
  assert.equal(harness.starterChipsEl.dataset.mode, 'starter');
  const resetChips = harness.starterChipsEl.findAll((el) => el.classList.contains('chip'));
  assert.deepEqual(
    resetChips.map((c) => c.textContent),
    ['Google systems', 'Side projects', 'Work at Smarkets', 'Get in touch'],
  );
});

test('career-timeline visual renders 4 milestones, supports node/keyboard clicks, and triggers contextual follow-up', async () => {
  const sentPrompts: string[] = [];
  let turn = 0;

  const harness = createClientHarness({
    fetchImpl: async (_url, init) => {
      turn += 1;
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      sentPrompts.push(parsed.messages[parsed.messages.length - 1]?.content ?? '');

      if (turn === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            reply: 'Here is Loc’s career progression from Smarkets through Google.',
            emotion: 'excited',
            cards: [],
            visual: 'career-timeline',
            followUps: [],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          reply: 'At Smarkets (May 2018–Feb 2020), Loc built a React Native app from 0 to 9,000 users.',
          emotion: 'excited',
          cards: [],
          visual: null,
          followUps: [],
        }),
      };
    },
  });

  harness.submitPrompt("Walk me through Loc's career timeline.");
  await flushAsync(50);

  const figures = harness.messages.findAll(
    (el) => el.getAttribute('data-visual') === 'career-timeline',
  );
  assert.equal(figures.length, 1);
  const figure = figures[0]!;
  const nodes = figure.findAll((el) => el.classList.contains('node'));
  assert.equal(nodes.length, 4);
  for (const node of nodes) {
    assert.equal(node.getAttribute('role'), 'button');
    assert.equal(node.getAttribute('tabindex'), '0');
  }

  // Verify Google (2020–present) group container visually wraps Foundations, Case Management, and Enterprise AI
  const googleGroup = figure.findAll((el) => el.getAttribute('data-group') === 'google')[0];
  assert.ok(googleGroup, 'expected Google company container group');
  assert.equal(googleGroup.classList.contains('on'), true);
  const groupRect = googleGroup.findAll((el) => el.classList.contains('g-box'))[0];
  assert.ok(groupRect);
  const gx = Number(groupRect.getAttribute('x'));
  const gy = Number(groupRect.getAttribute('y'));
  const gw = Number(groupRect.getAttribute('width'));
  const gh = Number(groupRect.getAttribute('height'));
  const getBox = (nodeId: string) => {
    const node = nodes.find((n) => n.getAttribute('data-node') === nodeId);
    const rect = node?.findAll((el) => el.classList.contains('n-box'))[0];
    assert.ok(rect, `expected rect for ${nodeId}`);
    return {
      x: Number(rect.getAttribute('x')),
      y: Number(rect.getAttribute('y')),
      w: Number(rect.getAttribute('width')),
      h: Number(rect.getAttribute('height')),
    };
  };
  for (const googleChildId of ['foundations', 'case-mgmt', 'enterprise']) {
    const b = getBox(googleChildId);
    assert.ok(b.x >= gx && b.x + b.w <= gx + gw, `${googleChildId} should sit horizontally inside Google group`);
    assert.ok(b.y >= gy && b.y + b.h <= gy + gh, `${googleChildId} should sit vertically inside Google group`);
  }
  const smarketsBox = getBox('smarkets');
  assert.ok(smarketsBox.x + smarketsBox.w < gx, 'Smarkets should sit outside to the left of Google group');

  // Click Smarkets milestone node -> deactivates Google group, updates caption, and shows contextual follow-up button
  const smarketsNode = nodes.find((n) => n.getAttribute('data-node') === 'smarkets');
  assert.ok(smarketsNode);
  smarketsNode.click();
  assert.equal(figure.dataset.activeLayer, 'smarkets');
  assert.equal(googleGroup.classList.contains('on'), false);
  const caption = figure.findAll((el) => el.classList.contains('sysmap__cap'))[0];
  assert.match(caption?.textContent ?? '', /May 2018–Feb 2020/);
  assert.match(caption?.textContent ?? '', /9,000 users/);

  // Click Case Management -> activates Google group and clearly identifies it as inside Google
  const caseMgmtNode = nodes.find((n) => n.getAttribute('data-node') === 'case-mgmt');
  assert.ok(caseMgmtNode);
  caseMgmtNode.click();
  assert.equal(figure.dataset.activeLayer, 'case-mgmt');
  assert.equal(googleGroup.classList.contains('on'), true);
  assert.match(caption?.textContent ?? '', /Google/i);

  // Keyboard Enter activates Enterprise AI milestone inside Google and exposes separate Agentic & Two-Tower follow-ups
  const enterpriseNode = nodes.find((n) => n.getAttribute('data-node') === 'enterprise');
  assert.ok(enterpriseNode);
  enterpriseNode.dispatch('keydown', { key: 'Enter', preventDefault() {} });
  assert.equal(figure.dataset.activeLayer, 'enterprise');
  assert.equal(googleGroup.classList.contains('on'), true);
  assert.match(caption?.textContent ?? '', /Google/i);
  assert.match(caption?.textContent ?? '', /Two-Tower/i);
  const enterpriseFollowUps = figure.findAll((el) => el.classList.contains('sysmap__followup-btn'));
  assert.equal(enterpriseFollowUps.length, 2);
  assert.equal(enterpriseFollowUps[0]?.textContent, 'Ask about Agentic & SKILLs');
  assert.equal(
    enterpriseFollowUps[0]?.getAttribute('data-prompt'),
    "Tell me about Loc's agentic design and SKILLs work at Google.",
  );
  assert.equal(enterpriseFollowUps[1]?.textContent, 'Ask about Two-Tower ML');
  assert.equal(
    enterpriseFollowUps[1]?.getAttribute('data-prompt'),
    "How does Loc's Two-Tower ML and LLM recommendation serving work?",
  );

  // Switch back to Smarkets and click its contextual follow-up button
  smarketsNode.click();
  const followUpBtn = figure.findAll((el) => el.classList.contains('sysmap__followup-btn'))[0];
  assert.ok(followUpBtn);
  followUpBtn.click();
  await flushAsync(50);
  assert.equal(sentPrompts[1], 'What did Loc build at Smarkets?');
});

test('agentic-system, ml-serving, aurelian-architecture, meridian-architecture, kanji-card-architecture, vitrine-architecture, and meta-architecture visuals render interactive nodes with verified copy and zero model names', async () => {
  const visualFixtures = [
    {
      visual: 'agentic-system',
      prompt: "Tell me about Loc's agentic design and SKILLs work at Google.",
      reply: 'Here is how Loc’s customer-facing agentic system and SKILLs work.',
      expectedNodeCount: 5,
      clickNode: 'partner-tools',
      expectedCaptionRegex: /partner-team tools/i,
    },
    {
      visual: 'ml-serving',
      prompt: 'How does the Two-Tower ML recommendation serving pipeline work?',
      reply: 'Here is how the real-time ML and LLM recommendation serving pipeline works.',
      expectedNodeCount: 5,
      clickNode: 'knn',
      expectedCaptionRegex: /KNN/i,
    },
    {
      visual: 'aurelian-architecture',
      prompt: 'How is Aurelian built?',
      reply: 'Here is how Aurelian is architected.',
      expectedNodeCount: 4,
      clickNode: 'job',
      expectedCaptionRegex: /aurelian-refresh/i,
    },
    {
      visual: 'meridian-architecture',
      prompt: 'How is Meridian built?',
      reply: 'Here is how Meridian is architected.',
      expectedNodeCount: 4,
      clickNode: 'domain',
      expectedCaptionRegex: /Signal Read/i,
    },
    {
      visual: 'kanji-card-architecture',
      prompt: 'How is Kanji Card built?',
      reply: 'Here is how Kanji Card is built.',
      expectedNodeCount: 4,
      clickNode: 'pipeline',
      expectedCaptionRegex: /build_cards\.py/i,
    },
    {
      visual: 'vitrine-architecture',
      prompt: 'How is Vitrine built?',
      reply: 'Here is how Vitrine is architected.',
      expectedNodeCount: 4,
      clickNode: 'server',
      expectedCaptionRegex: /FROM scratch/i,
    },
    {
      visual: 'meta-architecture',
      prompt: 'How is portfolio-ai built?',
      reply: 'Here is how portfolio-ai is architected.',
      expectedNodeCount: 4,
      clickNode: 'edd',
      expectedCaptionRegex: /EDD/i,
    },
  ];
  let turn = 0;

  const harness = createClientHarness({
    fetchImpl: async () => {
      const fixture = visualFixtures[turn]!;
      turn += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          reply: fixture.reply,
          emotion: 'excited',
          cards: [],
          visual: fixture.visual,
          followUps: [],
        }),
      };
    },
  });

  const forbiddenModelPattern = /\b(gemini|claude|gpt-?\d|llama|mistral|opus|sonnet|haiku)\b/i;

  for (const fixture of visualFixtures) {
    harness.submitPrompt(fixture.prompt);
    await flushAsync(50);

    const fig = harness.messages.findAll(
      (el) => el.getAttribute('data-visual') === fixture.visual,
    )[0];
    assert.ok(fig, `expected rendered figure for ${fixture.visual}`);

    const nodes = fig.findAll((el) => el.classList.contains('node'));
    assert.equal(nodes.length, fixture.expectedNodeCount, `${fixture.visual} node count`);

    const targetNode = nodes.find((n) => n.getAttribute('data-node') === fixture.clickNode);
    assert.ok(targetNode, `expected node ${fixture.clickNode} in ${fixture.visual}`);
    targetNode.click();
    assert.equal(fig.dataset.activeLayer, fixture.clickNode);
    const cap = fig.findAll((el) => el.classList.contains('sysmap__cap'))[0];
    assert.match(cap?.textContent ?? '', fixture.expectedCaptionRegex);

    for (const node of nodes) {
      node.click();
      const activeCap = fig.findAll((el) => el.classList.contains('sysmap__cap'))[0];
      assert.ok((activeCap?.textContent ?? '').length > 20);
      assert.equal(
        forbiddenModelPattern.test(fig.textContent),
        false,
        `${fixture.visual} must not contain AI model names: ${fig.textContent}`,
      );
    }

    if (fixture.visual === 'vitrine-architecture') {
      const pills = fig.findAll((el) => el.classList.contains('sysmap__pill'));
      assert.deepEqual(
        pills.map((p) => p.textContent),
        ['All', '01 Magazine UI', '02 Scratch Go', '03 AI Curator & CLI', '04 GCS & IAM'],
      );

      const uiPill = pills.find((p) => p.dataset.layer === 'ui');
      uiPill?.click();
      const uiCap = fig.findAll((el) => el.classList.contains('sysmap__cap'))[0]?.textContent ?? '';
      assert.match(uiCap, /cover: true/i);
      assert.match(uiCap, /site\/index\.html/i);

      const cliPill = pills.find((p) => p.dataset.layer === 'cli');
      cliPill?.click();
      const cliCap = fig.findAll((el) => el.classList.contains('sysmap__cap'))[0]?.textContent ?? '';
      assert.match(cliCap, /curate\.py/i);
      assert.match(cliCap, /Vertex AI/i);
      assert.match(cliCap, /Cloud Scheduler/i);
      assert.match(cliCap, /vitrine-curator/i);
      assert.match(cliCap, /cover: true/i);
      assert.match(cliCap, /review\.py/i);

      const storagePill = pills.find((p) => p.dataset.layer === 'storage');
      storagePill?.click();
      const storageCap =
        fig.findAll((el) => el.classList.contains('sysmap__cap'))[0]?.textContent ?? '';
      assert.match(storageCap, /metadata-server/i);
      assert.match(storageCap, /impersonation/i);
      assert.equal(forbiddenModelPattern.test(fig.textContent), false);
    }
  }
});

test('buildRecruiterBrief formats grounded Q&A highlights with verified links and zero internal metadata', () => {
  const helpers = loadHelpersOnly();

  assert.equal(helpers.hasCompletedAssistantReply([]), false);
  assert.equal(helpers.hasCompletedAssistantReply([{ role: 'user', content: 'Hi' }]), false);
  assert.equal(helpers.buildRecruiterBrief([{ role: 'user', content: 'Hi' }]), '');

  const brief = helpers.buildRecruiterBrief([
    { role: 'user', content: 'What does Loc build at Google?' },
    { role: 'assistant', content: 'Loc is a Software Engineer (L4) working on distributed SQL migrations and ML serving.' },
    { role: 'user', content: 'Unanswered trailing prompt' },
  ]);

  assert.match(brief, /^# Loc Phan — Conversation Brief/);
  assert.match(brief, /1\. \*\*Q:\*\* What does Loc build at Google\?/);
  assert.match(brief, /Software Engineer \(L4\)/);
  assert.equal(brief.includes('Unanswered trailing prompt'), false);
  assert.match(brief, /https:\/\/loc-phan\.com\b/);
  assert.match(brief, /https:\/\/loc-phan\.com\/portfolio\//);
  assert.match(brief, /locphan2207@gmail\.com/);
  assert.match(brief, /https:\/\/github\.com\/locphan2207/);
  assert.match(brief, /https:\/\/linkedin\.com\/in\/tanloc-phan\//);
  assert.equal(/\b(gemini|claude|gpt-?\d|sessionToken|sessionId)\b/i.test(brief), false);
});

test('Copy brief stays hidden before first AI reply, copies via clipboard or textarea fallback, and hides on New chat', async () => {
  let clipboardError = false;
  const clipboardWrites: string[] = [];

  const harness = createClientHarness({
    clipboardWriteText: async (text: string) => {
      if (clipboardError) throw new Error('Clipboard permission denied');
      clipboardWrites.push(text);
    },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        reply: 'Loc builds full-stack and ML infrastructure at Google (L4, 2020–present).',
        emotion: 'excited',
        cards: [],
        visual: null,
        followUps: [],
      }),
    }),
  });

  // Hidden before any AI reply
  assert.equal(harness.copyBriefBtn.hidden, true);

  harness.submitPrompt('What does Loc build at Google?');
  await flushAsync(50);

  // Visible once an AI reply completes
  assert.equal(harness.copyBriefBtn.hidden, false);

  // Primary navigator.clipboard path
  harness.copyBriefBtn.click();
  await flushAsync(20);
  assert.equal(clipboardWrites.length, 1);
  assert.match(clipboardWrites[0] ?? '', /What does Loc build at Google\?/);
  assert.match(clipboardWrites[0] ?? '', /https:\/\/linkedin\.com\/in\/tanloc-phan\//);
  assert.equal(harness.copyBriefLabel.textContent, 'Copied');
  assert.equal(harness.copyBriefBtn.classList.contains('is-copied'), true);
  assert.match(harness.copyBriefStatus.textContent, /copied/i);

  // Fallback textarea + document.execCommand('copy') path when clipboard API rejects
  clipboardError = true;
  harness.copyBriefBtn.click();
  await flushAsync(20);
  assert.equal(harness.execCommandCalls.length, 1);
  assert.equal(harness.execCommandCalls[0]?.cmd, 'copy');
  assert.match(harness.execCommandCalls[0]?.value ?? '', /https:\/\/loc-phan\.com/);
  assert.equal(harness.body.findAll((el) => el.tagName === 'TEXTAREA').length, 0);

  // New chat hides Copy brief and resets feedback
  harness.newChatBtn.click();
  assert.equal(harness.copyBriefBtn.hidden, true);
  assert.equal(harness.copyBriefLabel.textContent, 'Copy brief');
  assert.equal(harness.copyBriefBtn.classList.contains('is-copied'), false);
});

test('Leave Loc a note opens inline note card, validates, submits to POST /api/note, triggers love emotion, and handles errors', async () => {
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  let attempt = 0;

  const harness = createClientHarness({
    includeNoteChip: true,
    fetchImpl: async (url, init) => {
      attempt += 1;
      requests.push({
        url,
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });

      if (attempt === 1) {
        return {
          ok: false,
          status: 429,
          json: async () => ({
            error: 'Too many messages right now — please wait a moment and try again.',
          }),
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          saved: true,
          emotion: 'love',
          reply: "Thanks for leaving a note! I've tucked your message and reply contact into Loc's inbox.",
          sessionToken: 'note-tok-456',
        }),
      };
    },
  });

  const noteChip = harness.starterChipsEl
    .findAll((el) => el.getAttribute('data-action') === 'leave-note')[0];
  assert.ok(noteChip);

  // Clicking Leave Loc a note opens the inline note card in .messages and activates chat layout
  noteChip.click();
  assert.ok(harness.engineCalls.some((c) => c.method === 'enterChatMode'));
  assert.equal(harness.body.className.includes('is-chatting'), true);

  const noteForms = harness.messages.findAll((el) => el.tagName === 'FORM' && el.classList.contains('note-card'));
  assert.equal(noteForms.length, 1);
  const noteForm = noteForms[0]!;
  const textarea = noteForm.findAll((el) => el.classList.contains('note-card__textarea'))[0]!;
  const contactInput = noteForm.findAll((el) => el.classList.contains('note-card__contact'))[0]!;
  const errorEl = noteForm.findAll((el) => el.classList.contains('note-card__error'))[0]!;

  // Submitting empty note shows inline error without calling fetch
  noteForm.dispatch('submit', { preventDefault() {} });
  await flushAsync(20);
  assert.equal(requests.length, 0);
  assert.equal(errorEl.hidden, false);

  // Fill message + contact; first attempt hits 429 and preserves user's draft
  textarea.value = 'Hi Loc! Loved the 6,600-dot reindeer.';
  contactInput.value = 'recruiter@example.com';
  noteForm.dispatch('submit', { preventDefault() {} });
  await flushAsync(40);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, '/api/note');
  assert.equal(errorEl.hidden, false);
  assert.match(errorEl.textContent, /too many messages/i);
  assert.equal(textarea.value, 'Hi Loc! Loved the 6,600-dot reindeer.');

  // Second submit succeeds -> triggers 'love' emotion and renders confirmation card
  noteForm.dispatch('submit', { preventDefault() {} });
  await flushAsync(40);
  assert.equal(requests.length, 2);
  assert.equal(requests[1]?.url, '/api/note');
  assert.equal(requests[1]?.body.message, 'Hi Loc! Loved the 6,600-dot reindeer.');
  assert.equal(requests[1]?.body.contact, 'recruiter@example.com');
  assert.ok(
    harness.engineCalls.some((c) => c.method === 'setEmotion' && c.args[0] === 'love'),
  );

  const sentCards = harness.messages.findAll((el) => el.classList.contains('note-card--sent'));
  assert.equal(sentCards.length, 1);
  assert.match(sentCards[0]?.textContent ?? '', /Note sent to Loc/);
  assert.match(sentCards[0]?.textContent ?? '', /recruiter@example\.com/);
});

test('public/admin.html includes Notes filter button and renders noteContact without innerHTML', () => {
  const adminHtml = fs.readFileSync(path.resolve(process.cwd(), 'public', 'admin.html'), 'utf8');
  assert.match(adminHtml, /data-sentiment="notes"/);
  assert.match(adminHtml, /badge--note/);
  assert.match(adminHtml, /createTextNode\(s\.noteContact\.trim\(\)\)/);
  assert.equal(/innerHTML\s*=\s*(?!['"]['"])\S/.test(adminHtml), false);
});

test('detectCameoTopic maps Kanji Card, Meridian, and Google/distributed/ML turns cleanly and ignores off-topic turns', () => {
  const helpers = loadHelpersOnly();

  assert.equal(
    helpers.detectCameoTopic({ prompt: 'What does Loc build at Google?', reply: '', visual: 'google-system', cards: [] }),
    'nodes',
  );
  assert.equal(
    helpers.detectCameoTopic({ prompt: 'Tell me about agentic design', reply: '', visual: 'agentic-system', cards: [] }),
    'nodes',
  );
  assert.equal(
    helpers.detectCameoTopic({ prompt: 'Tell me about ML serving', reply: '', visual: 'ml-serving', cards: [] }),
    'nodes',
  );
  assert.equal(
    helpers.detectCameoTopic({ prompt: 'Tell me about this architecture', reply: '', visual: 'meridian-architecture', cards: [] }),
    'wave',
  );
  assert.equal(
    helpers.detectCameoTopic({ prompt: 'Tell me about this architecture', reply: '', visual: 'kanji-card-architecture', cards: [] }),
    'card',
  );
  assert.equal(
    helpers.detectCameoTopic({ prompt: 'How is Kanji Card built?', reply: '', visual: null, cards: [] }),
    'card',
  );
  assert.equal(
    helpers.detectCameoTopic({
      prompt: 'Tell me about that language app',
      reply: 'It uses spaced repetition.',
      visual: null,
      cards: [{ title: 'Kanji Card', url: 'https://kanjicard.app' }],
    }),
    'card',
  );
  assert.equal(
    helpers.detectCameoTopic({ prompt: 'How is Meridian built?', reply: '', visual: null, cards: [] }),
    'wave',
  );
  assert.equal(
    helpers.detectCameoTopic({
      prompt: 'Tell me about his market terminal',
      reply: 'Signal Read runs 11 independent checks.',
      visual: null,
      cards: [{ title: 'Meridian', url: 'https://meridianstock.app' }],
    }),
    'wave',
  );
  assert.equal(
    helpers.detectCameoTopic({ prompt: 'Hi there!', reply: 'Hello! How can I help you today?', visual: null, cards: [] }),
    null,
  );
});

test('chat-client triggers topic cameo after stopThinking without disrupting final emotion', async () => {
  const harness = createClientHarness({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        reply: 'Kanji Card is a flashcard app built around spaced repetition.',
        emotion: 'excited',
        cards: [{ kicker: 'Side project', title: 'Kanji Card', desc: 'Kanji flashcards.', url: 'https://kanjicard.app' }],
        visual: null,
        followUps: [],
      }),
    }),
  });

  harness.submitPrompt('How is Kanji Card built?');
  await flushAsync(60);

  const stopIdx = harness.engineCalls.findIndex((c) => c.method === 'stopThinking' && c.args[0] === 'excited');
  const cameoIdx = harness.engineCalls.findIndex((c) => c.method === 'triggerCameo' && c.args[0] === 'card');
  assert.ok(stopIdx >= 0, 'expected stopThinking("excited")');
  assert.ok(cameoIdx > stopIdx, 'expected triggerCameo("card") right after stopThinking');
});

interface DotsEngineTestHarness {
  engine: {
    reduceMotion: boolean;
    getCharacter(): 'cat' | 'reindeer';
    getSnapshot(): {
      character: 'cat' | 'reindeer';
      emotion: string;
      thinking: boolean;
      showingCharacter: boolean;
      isTyping: boolean;
      isChatting: boolean;
      cameo: string | null;
      petting: boolean;
      booping: boolean;
      dotCount: number;
    };
    getCharBounds(): {
      valid: boolean;
      centerX: number;
      centerY: number;
      radiusPx: number;
      noseX: number;
      noseY: number;
      noseRadiusPx: number;
    };
    triggerPet(): boolean;
    triggerBoop(): boolean;
    triggerCameo(kind: string): boolean;
    cancelCameo(): void;
    setTyping(opts: { typing: boolean; progress?: number; emotion?: string; bounce?: boolean }): void;
    startThinking(): { thinkMode: string; thinkLabel: string };
    stopThinking(emotion?: string): void;
    enterChatMode(emotion?: string): void;
    triggerError(): void;
    resetToIdle(): void;
  };
  canvas: FakeElement;
  stepFrames(count: number, dtMs?: number): void;
  getLastFrameDotBounds(): { count: number; minY: number; maxY: number; minX: number; maxX: number };
}

function createDotsEngineHarness(opts: {
  initialCharacter: 'cat' | 'reindeer';
  reduceMotion?: boolean;
  width?: number;
  height?: number;
  dotWindowRect?: { top: number; bottom: number; height: number };
}): DotsEngineTestHarness {
  const dotsSource = fs.readFileSync(path.resolve(process.cwd(), 'public', 'dots-engine.js'), 'utf8');
  const width = opts.width ?? 1440;
  const height = opts.height ?? 900;
  const rect = opts.dotWindowRect ?? { top: 48, bottom: 246, height: 198 };
  let nowMs = 1000;
  const rafQueue: Array<(t: number) => void> = [];
  let lastFrame = { count: 0, minY: Infinity, maxY: -Infinity, minX: Infinity, maxX: -Infinity };

  const canvas = new FakeElement('canvas', 'dotCanvas') as FakeElement & {
    width: number;
    height: number;
    getContext(kind: string): unknown;
  };
  canvas.width = width;
  canvas.height = height;
  canvas.getContext = () => ({
    fillStyle: '#030407',
    setTransform() {},
    fillRect(x: number, y: number, w: number, h: number) {
      if (x === 0 && y === 0 && w === width && h === height) {
        lastFrame = { count: 0, minY: Infinity, maxY: -Infinity, minX: Infinity, maxX: -Infinity };
        return;
      }
      lastFrame.count += 1;
      if (y < lastFrame.minY) lastFrame.minY = y;
      if (y + h > lastFrame.maxY) lastFrame.maxY = y + h;
      if (x < lastFrame.minX) lastFrame.minX = x;
      if (x + w > lastFrame.maxX) lastFrame.maxX = x + w;
    },
  });

  const dotWindow = new FakeElement('div') as FakeElement & {
    getBoundingClientRect(): { top: number; bottom: number; height: number };
  };
  dotWindow.getBoundingClientRect = () => rect;

  const win: Record<string, unknown> = {
    innerWidth: width,
    innerHeight: height,
    devicePixelRatio: 1,
    matchMedia: (query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? Boolean(opts.reduceMotion) : width > 680,
    }),
    addEventListener() {},
    requestAnimationFrame: (cb: (t: number) => void) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
  };

  const sandbox: Record<string, unknown> = {
    window: win,
    document: {
      querySelector: () => dotWindow,
    },
    performance: {
      now: () => nowMs,
    },
    requestAnimationFrame: win.requestAnimationFrame,
    setTimeout,
    clearTimeout,
    Math,
    Int32Array,
    Set,
  };

  vm.runInNewContext(dotsSource, sandbox);
  const factory = win.createUnifiedDotEngine as (
    canvasEl: unknown,
    options: Record<string, unknown>,
  ) => DotsEngineTestHarness['engine'];
  const engine = factory(canvas, {
    initialCharacter: opts.initialCharacter,
    dotWindowEl: dotWindow,
  });

  const stepFrames = (count: number, dtMs = 16.6) => {
    for (let i = 0; i < count; i++) {
      nowMs += dtMs;
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const cb of batch) cb(nowMs);
    }
  };

  return {
    engine,
    canvas,
    stepFrames,
    getLastFrameDotBounds: () => ({ ...lastFrame }),
  };
}

test('dots-engine supports Cat pet & Reindeer boop via pointer hit-testing with 6,600-dot conservation and clean yield', () => {
  const cat = createDotsEngineHarness({ initialCharacter: 'cat' });
  cat.stepFrames(25);
  assert.equal(cat.engine.getSnapshot().dotCount, 6600);
  const catBounds = cat.engine.getCharBounds();
  assert.equal(catBounds.valid, true);

  // Pointer rub across Cat head/ears triggers petting
  cat.canvas.dispatch('pointermove', { clientX: catBounds.centerX - 24, clientY: catBounds.centerY - 20 });
  cat.canvas.dispatch('pointermove', { clientX: catBounds.centerX + 20, clientY: catBounds.centerY - 20 });
  assert.equal(cat.engine.getSnapshot().petting, true);

  // Entering typing or Thinking immediately yields petting
  cat.engine.setTyping({ typing: true, progress: 0.4, emotion: 'excited', bounce: true });
  assert.equal(cat.engine.getSnapshot().petting, false);

  // Reindeer nose boop via pointerdown
  const deer = createDotsEngineHarness({ initialCharacter: 'reindeer' });
  deer.stepFrames(25);
  assert.equal(deer.engine.getSnapshot().dotCount, 6600);
  const deerBounds = deer.engine.getCharBounds();
  assert.equal(deerBounds.valid, true);

  deer.canvas.dispatch('pointerdown', { clientX: deerBounds.noseX, clientY: deerBounds.noseY });
  assert.equal(deer.engine.getSnapshot().booping, true);

  deer.engine.startThinking();
  assert.equal(deer.engine.getSnapshot().booping, false);
});

test('dots-engine triggerCameo supports nodes/card/wave, auto-returns, cancels cleanly, and respects reduced motion', () => {
  const h = createDotsEngineHarness({ initialCharacter: 'cat' });
  h.stepFrames(20);

  assert.equal(h.engine.triggerCameo('unknown'), false);
  assert.equal(h.engine.triggerCameo('nodes'), true);
  assert.equal(h.engine.getSnapshot().cameo, 'nodes');
  assert.equal(h.engine.getSnapshot().dotCount, 6600);

  // Auto-returns to companion after ~2.4s hold (step 160 frames @ 20ms = 3.2s)
  h.stepFrames(160, 20);
  assert.equal(h.engine.getSnapshot().cameo, null);

  // Cancels cleanly on typing, Thinking, error, and resetToIdle
  assert.equal(h.engine.triggerCameo('card'), true);
  assert.equal(h.engine.getSnapshot().cameo, 'card');
  h.engine.setTyping({ typing: true, progress: 0.2, emotion: 'excited' });
  assert.equal(h.engine.getSnapshot().cameo, null);
  h.engine.setTyping({ typing: false });

  assert.equal(h.engine.triggerCameo('wave'), true);
  assert.equal(h.engine.getSnapshot().cameo, 'wave');
  h.engine.startThinking();
  assert.equal(h.engine.getSnapshot().cameo, null);
  h.engine.stopThinking('idle');

  assert.equal(h.engine.triggerCameo('nodes'), true);
  h.engine.triggerError();
  assert.equal(h.engine.getSnapshot().cameo, null);
  h.engine.resetToIdle();

  // prefers-reduced-motion: reduce disables cameos and pet/boop motion bursts
  const reduced = createDotsEngineHarness({ initialCharacter: 'reindeer', reduceMotion: true });
  reduced.stepFrames(5);
  assert.equal(reduced.engine.reduceMotion, true);
  assert.equal(reduced.engine.triggerCameo('nodes'), false);
  assert.equal(reduced.engine.triggerBoop(), false);
  assert.equal(reduced.engine.getSnapshot().cameo, null);
  assert.equal(reduced.engine.getSnapshot().booping, false);
  assert.equal(reduced.engine.getSnapshot().dotCount, 6600);
});

const SOUND_ENGINE_PATH = path.resolve(process.cwd(), 'public', 'sound-engine.js');
const SOUND_ENGINE_SOURCE = fs.readFileSync(SOUND_ENGINE_PATH, 'utf8');

interface SoundEngineInstance {
  isEnabled(): boolean;
  setEnabled(next: boolean, fromGesture?: boolean): boolean;
  toggle(): boolean;
  unlock(): boolean;
  playMorph(kind: string): void;
  playTypingTick(): void;
  playChipClick(): void;
  playLakeDrop(u?: number, v?: number): void;
  playBeaconPulse(u?: number, v?: number): void;
  getState(): { enabled: boolean; unlocked: boolean; hasContext: boolean; storageKey: string };
}

function createSoundEngineHarness(opts: { initialSaved?: string | null } = {}) {
  const storageMap = new Map<string, string>();
  if (opts.initialSaved !== undefined && opts.initialSaved !== null) {
    storageMap.set('portfolio_ai_sound_enabled', opts.initialSaved);
  }
  const storage = {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storageMap.set(k, String(v));
    },
  };

  let createdContexts = 0;
  let resumeCalls = 0;
  let suspendCalls = 0;
  let startedOscillators = 0;
  let fakeNowMs = 1000;

  class FakeAudioContext {
    state: 'running' | 'suspended' | 'closed' = 'running';
    currentTime = 0;
    destination = {};
    constructor() {
      createdContexts += 1;
    }
    resume() {
      resumeCalls += 1;
      this.state = 'running';
      return Promise.resolve();
    }
    suspend() {
      suspendCalls += 1;
      this.state = 'suspended';
      return Promise.resolve();
    }
    createOscillator() {
      return {
        type: 'sine',
        frequency: {
          setValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
        start() {
          startedOscillators += 1;
        },
        stop() {},
      };
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
      };
    }
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: { setValueAtTime() {} },
        Q: { setValueAtTime() {} },
        connect() {},
      };
    }
  }

  const windowListeners = new Map<string, Array<(e: unknown) => void>>();
  const win: Record<string, unknown> = {
    localStorage: storage,
    AudioContext: FakeAudioContext,
    addEventListener: (event: string, fn: (e: unknown) => void) => {
      const arr = windowListeners.get(event) ?? [];
      arr.push(fn);
      windowListeners.set(event, arr);
    },
    removeEventListener: (event: string, fn: (e: unknown) => void) => {
      const arr = windowListeners.get(event) ?? [];
      windowListeners.set(
        event,
        arr.filter((item) => item !== fn),
      );
    },
  };

  const sandbox: Record<string, unknown> = {
    window: win,
    performance: { now: () => fakeNowMs },
    Math,
  };
  vm.runInNewContext(SOUND_ENGINE_SOURCE, sandbox);

  const factory = win.createSoundEngine as (o?: Record<string, unknown>) => SoundEngineInstance;
  const engine = factory({
    storage,
    AudioContext: FakeAudioContext,
    nowMs: () => fakeNowMs,
  });

  return {
    engine,
    storageMap,
    advanceNow: (ms: number) => {
      fakeNowMs += ms;
    },
    dispatchGesture: (event: 'pointerdown' | 'keydown') => {
      for (const fn of [...(windowListeners.get(event) ?? [])]) {
        fn({});
      }
    },
    getMetrics: () => ({ createdContexts, resumeCalls, suspendCalls, startedOscillators }),
  };
}

test('sound-engine is muted by default, gesture-gates AudioContext, persists preference, and throttles typing ticks', () => {
  const h = createSoundEngineHarness();

  // Strictly muted by default, zero AudioContext created on initial load
  assert.equal(h.engine.isEnabled(), false);
  assert.equal(h.engine.getState().hasContext, false);
  assert.equal(h.getMetrics().createdContexts, 0);

  // Playback calls while muted are silent no-ops and do not instantiate AudioContext
  h.engine.playMorph('to-thinking');
  h.engine.playTypingTick();
  h.engine.playChipClick();
  h.engine.playLakeDrop(0.2, -0.1);
  h.engine.playBeaconPulse(-0.3, 0.2);
  assert.equal(h.getMetrics().createdContexts, 0);
  assert.equal(h.getMetrics().startedOscillators, 0);

  // Explicit user toggle unmutes, initializes AudioContext, persists to localStorage, and plays enable chime
  assert.equal(h.engine.toggle(), true);
  assert.equal(h.storageMap.get('portfolio_ai_sound_enabled'), 'true');
  assert.equal(h.getMetrics().createdContexts, 1);
  assert.ok(h.getMetrics().startedOscillators >= 2);

  // Typing ticks are throttled within 58ms window
  const beforeTyping = h.getMetrics().startedOscillators;
  h.engine.playTypingTick();
  h.advanceNow(20);
  h.engine.playTypingTick();
  assert.equal(h.getMetrics().startedOscillators, beforeTyping + 1);
  h.advanceNow(70);
  h.engine.playTypingTick();
  assert.equal(h.getMetrics().startedOscillators, beforeTyping + 2);

  // Lake drop & Beacon pulse cues synthesize cleanly when enabled
  const beforeInteractive = h.getMetrics().startedOscillators;
  h.engine.playLakeDrop(0.4, -0.2);
  h.engine.playBeaconPulse(-0.2, 0.1);
  assert.ok(h.getMetrics().startedOscillators >= beforeInteractive + 4);

  // Muting again persists 'false' and suspends AudioContext
  assert.equal(h.engine.toggle(), false);
  assert.equal(h.storageMap.get('portfolio_ai_sound_enabled'), 'false');
  assert.equal(h.getMetrics().suspendCalls, 1);

  // Returning visitor with saved 'true' still does NOT create AudioContext until first user gesture
  const returning = createSoundEngineHarness({ initialSaved: 'true' });
  assert.equal(returning.engine.isEnabled(), true);
  assert.equal(returning.engine.getState().hasContext, false);
  assert.equal(returning.getMetrics().createdContexts, 0);

  returning.dispatchGesture('pointerdown');
  assert.equal(returning.engine.getState().hasContext, true);
  assert.equal(returning.getMetrics().createdContexts, 1);
});

test('buildSanitizedTurnTelemetry allowlists only client-visible fields and strips secrets, prompts, and model names', () => {
  const helpers = loadHelpersOnly();

  const clean = helpers.buildSanitizedTurnTelemetry(
    {
      reply: 'Loc builds distributed systems at Google.',
      emotion: 'EXCITED',
      sentiment: 'positive',
      visual: 'google-system',
      cards: [{ kicker: 'LINK', title: 'GitHub', desc: 'Repos', url: 'https://github.com/locphan2207' }],
      followUps: ['How does live migration work?', 'What about ML serving?'],
      sessionToken: 'secret-hmac-token',
      systemPrompt: 'DO NOT LEAK',
      model: 'internal-model-id',
      apiKey: 'AIza-fake',
    },
    342.7,
  );

  assert.deepEqual({ ...clean }, {
    emotion: 'excited',
    sentiment: 'positive',
    visual: 'google-system',
    cardsCount: 1,
    followUpsCount: 2,
    latencyMs: 343,
  });
  const serialized = JSON.stringify(clean);
  assert.equal(serialized.includes('secret-hmac-token'), false);
  assert.equal(serialized.includes('DO NOT LEAK'), false);
  assert.equal(serialized.includes('internal-model-id'), false);
  assert.equal(serialized.includes('AIza-fake'), false);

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
  ]) {
    const telemetry = helpers.buildSanitizedTurnTelemetry(
      {
        emotion: 'excited',
        sentiment: 'neutral',
        visual,
        cards: [],
        followUps: [],
      },
      120,
    );
    assert.equal(telemetry?.visual, visual);
  }

  // Unknown emotion/sentiment/visual clamp to safe defaults
  const clamped = helpers.buildSanitizedTurnTelemetry(
    {
      emotion: 'unknown-emo',
      sentiment: 'hacked',
      visual: 'evil-widget',
      cards: [],
      followUps: [],
    },
    -50,
  );
  assert.deepEqual({ ...clamped }, {
    emotion: 'idle',
    sentiment: null,
    visual: null,
    cardsCount: 0,
    followUpsCount: 0,
    latencyMs: 0,
  });
});

test('Under the Hood </> inspector is closed by default, toggles cleanly, shows sanitized last-turn JSON, and closes on Escape', async () => {
  const harness = createClientHarness({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        reply: 'Here is how portfolio-ai is built.',
        emotion: 'excited',
        sentiment: 'positive',
        visual: 'meta-architecture',
        cards: [
          {
            kicker: '2026 PROJECT',
            title: 'Interactive AI Portfolio (portfolio-ai)',
            desc: '6,600-dot companion.',
            url: null,
          },
        ],
        followUps: ['What does Loc build at Google?'],
        sessionToken: 'tok-should-never-appear-in-inspector',
        systemPrompt: 'secret-prompt-should-never-appear',
      }),
    }),
  });

  // Closed by default
  assert.equal(harness.inspectorDrawer.hidden, true);
  assert.equal(harness.inspectorToggleBtn.getAttribute('aria-expanded'), 'false');

  // Open via </> pill -> shows placeholder before first turn & 6,600 dots telemetry
  harness.inspectorToggleBtn.click();
  assert.equal(harness.inspectorDrawer.hidden, false);
  assert.equal(harness.inspectorToggleBtn.getAttribute('aria-expanded'), 'true');
  assert.equal(harness.inspDots.textContent, '6,600');
  assert.equal(harness.inspChar.textContent, 'cat');
  assert.match(harness.inspPayload.textContent, /Send a message to inspect/i);

  // Send a chat turn -> inspector updates with sanitized JSON only
  harness.submitPrompt('How is portfolio-ai built?');
  await flushAsync(80);

  const parsedPayload = JSON.parse(harness.inspPayload.textContent) as Record<string, unknown>;
  assert.deepEqual(Object.keys(parsedPayload).sort(), [
    'cardsCount',
    'emotion',
    'followUpsCount',
    'latencyMs',
    'sentiment',
    'visual',
  ]);
  assert.equal(parsedPayload.emotion, 'excited');
  assert.equal(parsedPayload.sentiment, 'positive');
  assert.equal(parsedPayload.visual, 'meta-architecture');
  assert.equal(parsedPayload.cardsCount, 1);
  assert.equal(parsedPayload.followUpsCount, 1);
  assert.equal(typeof parsedPayload.latencyMs, 'number');
  assert.equal(harness.inspPayload.textContent.includes('tok-should-never-appear'), false);
  assert.equal(harness.inspPayload.textContent.includes('secret-prompt-should-never-appear'), false);

  // New chat resets payload placeholder
  harness.newChatBtn.click();
  assert.match(harness.inspPayload.textContent, /Send a message to inspect/i);

  // Escape closes the drawer
  harness.dispatchWindowEvent('keydown', { key: 'Escape' });
  assert.equal(harness.inspectorDrawer.hidden, true);
  assert.equal(harness.inspectorToggleBtn.getAttribute('aria-expanded'), 'false');

  // Reopen and close via close × button
  harness.inspectorToggleBtn.click();
  assert.equal(harness.inspectorDrawer.hidden, false);
  harness.inspectorCloseBtn.click();
  assert.equal(harness.inspectorDrawer.hidden, true);
  assert.equal(harness.inspectorToggleBtn.getAttribute('aria-expanded'), 'false');
});

test('dots-engine exposes live smoothed fps, stateLabel, and beacon/lake onInteraction events', () => {
  const dotsSource = fs.readFileSync(path.resolve(process.cwd(), 'public', 'dots-engine.js'), 'utf8');
  let nowMs = 1000;
  const rafQueue: Array<(t: number) => void> = [];
  const interactions: Array<{ kind: string; u: number; v: number }> = [];
  const canvas = new FakeElement('canvas', 'dotCanvas') as FakeElement & {
    width: number;
    height: number;
    getContext(kind: string): unknown;
  };
  canvas.width = 1440;
  canvas.height = 900;
  canvas.getContext = () => ({ fillStyle: '#030407', setTransform() {}, fillRect() {} });

  const dotWindow = new FakeElement('div') as FakeElement & {
    getBoundingClientRect(): { top: number; bottom: number; height: number };
  };
  dotWindow.getBoundingClientRect = () => ({ top: 48, bottom: 360, height: 312 });

  const win: Record<string, unknown> = {
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    requestAnimationFrame: (cb: (t: number) => void) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
  };

  vm.runInNewContext(dotsSource, {
    window: win,
    document: { querySelector: () => dotWindow },
    performance: { now: () => nowMs },
    requestAnimationFrame: win.requestAnimationFrame,
    setTimeout,
    clearTimeout,
    Math,
    Int32Array,
    Set,
  });

  const factory = win.createUnifiedDotEngine as (
    c: unknown,
    o: Record<string, unknown>,
  ) => {
    getSnapshot(): { fps: number; stateLabel: string; thinkMode: string; dotCount: number };
    startThinking(): { thinkMode: string; thinkLabel: string };
    stopThinking(e?: string): void;
    triggerCameo(k: string): boolean;
  };
  const engine = factory(canvas, {
    initialCharacter: 'cat',
    dotWindowEl: dotWindow,
    onInteraction: (evt: { kind: string; u: number; v: number }) => interactions.push(evt),
  });

  for (let i = 0; i < 10; i++) {
    nowMs += 16.67;
    for (const cb of rafQueue.splice(0, rafQueue.length)) cb(nowMs);
  }

  const idleSnap = engine.getSnapshot();
  assert.equal(idleSnap.dotCount, 6600);
  assert.equal(idleSnap.stateLabel, 'CharacterIdle');
  assert.ok(idleSnap.fps >= 50 && idleSnap.fps <= 70, `expected ~60 fps, got ${idleSnap.fps}`);

  assert.equal(engine.triggerCameo('nodes'), true);
  assert.equal(engine.getSnapshot().stateLabel, 'Cameo: nodes');

  // Cycle through thinking modes until we hit both beacon and lake, verifying stateLabel & onInteraction
  const seenModes = new Set<string>();
  for (let i = 0; i < 6; i++) {
    const info = engine.startThinking();
    seenModes.add(info.thinkMode);
    assert.match(engine.getSnapshot().stateLabel, /^Thinking: /);
    if (info.thinkMode === 'beacon' || info.thinkMode === 'lake') {
      canvas.dispatch('pointerdown', { clientX: 720, clientY: 200 });
    }
    engine.stopThinking('idle');
  }
  assert.ok(seenModes.has('beacon') && seenModes.has('lake'));
  assert.ok(interactions.some((e) => e.kind === 'beacon'));
  assert.ok(interactions.some((e) => e.kind === 'lake'));
});

test('turn-limit 429 renders calm Chat limit reached card without error glitch and resets on Start new chat', async () => {
  const helpers = loadHelpersOnly();
  const classified = helpers.classifyChatError({
    status: 429,
    serverError:
      "You've reached the 12-turn limit for one chat — short threads keep replies fast and focused. Start a new chat to keep going, or email Loc at locphan2207@gmail.com.",
    isTimeout: false,
    isOffline: false,
  });
  assert.equal(classified.kind, 'turn_limit');
  assert.equal(classified.kicker, 'Chat limit reached');
  assert.match(classified.message, /\[locphan2207@gmail\.com\]\(mailto:locphan2207@gmail\.com\)/);

  const payloads: Array<{
    sessionId: string;
    sessionToken?: string;
    messages: Array<{ role: string; content: string }>;
  }> = [];
  let callCount = 0;

  const harness = createClientHarness({
    href: 'https://loc-phan.cloud.run/?char=cat',
    fetchImpl: async (_url, init) => {
      callCount += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        sessionId: string;
        sessionToken?: string;
        messages: Array<{ role: string; content: string }>;
      };
      payloads.push(body);

      if (callCount === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            reply: 'Turn 1 answer.',
            emotion: 'excited',
            sessionToken: 'tok-session-1',
            cards: [],
            visual: null,
          }),
        };
      }
      if (callCount === 2) {
        return {
          ok: false,
          status: 429,
          json: async () => ({
            error:
              "You've reached the 12-turn limit for one chat — short threads keep replies fast and focused. Start a new chat to keep going, or email Loc at locphan2207@gmail.com.",
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          reply: 'Fresh chat started!',
          emotion: 'excited',
          cards: [],
          visual: null,
        }),
      };
    },
  });

  // Turn 1 succeeds and establishes history + sessionToken
  harness.input.value = 'First question';
  harness.form.dispatch('submit', { preventDefault() {} });
  await flushAsync(80);
  assert.equal(callCount, 1);

  // Turn 2 hits the 429 turn limit
  harness.input.value = 'One more question';
  harness.form.dispatch('submit', { preventDefault() {} });
  await flushAsync(80);
  assert.equal(callCount, 2);
  assert.equal(payloads[1]?.sessionToken, 'tok-session-1');
  assert.equal(payloads[1]?.messages.length, 3);

  // Renders calm limit card (not red error box) and does NOT trigger error glitch on companion
  assert.equal(harness.engineCalls.some((c) => c.method === 'triggerError'), false);
  assert.equal(harness.messages.findAll((el) => el.classList.contains('msg__text--error')).length, 0);
  const limitCard = harness.messages.findAll((el) => el.classList.contains('msg__text--limit'))[0];
  assert.equal(limitCard?.dataset.errorKind, 'turn_limit');
  assert.equal(limitCard?.querySelector('.msg__error-kicker')?.textContent, 'Chat limit reached');
  assert.equal(harness.input.disabled, true);
  assert.equal(harness.sendBtn.disabled, true);

  const actionBtn = harness.messages.findAll((el) => el.classList.contains('retry-btn--new-chat'))[0];
  assert.ok(actionBtn);
  assert.match(actionBtn.textContent, /Start new chat/);
  const noteBtn = harness.messages.findAll((el) => el.classList.contains('retry-btn--note'))[0];
  assert.ok(noteBtn);
  assert.match(noteBtn.textContent, /Leave Loc a note/);

  // Clicking Start new chat clears the thread, history, sessionToken, and unlocks the composer
  actionBtn.click();
  assert.equal(harness.messages.children.length, 0);
  assert.equal(harness.input.disabled, false);
  assert.equal(harness.sendBtn.disabled, false);

  harness.input.value = 'Hello again';
  harness.form.dispatch('submit', { preventDefault() {} });
  await flushAsync(80);

  assert.equal(callCount, 3);
  assert.equal(payloads[2]?.sessionToken, undefined);
  assert.equal(payloads[2]?.messages.length, 1);
  assert.equal(payloads[2]?.messages[0]?.content, 'Hello again');
});

test('proactive turn-cap UX stays hidden on turns 1-8, warns on turns 9-11, and wraps up calmly at turn 12', async () => {
  const helpers = loadHelpersOnly();
  assert.equal(helpers.MAX_USER_TURNS_PER_SESSION, 12);
  assert.equal(helpers.getTurnCapState(8).status, 'normal');
  assert.equal(helpers.getTurnCapState(9).status, 'warning');
  assert.equal(helpers.getTurnCapState(9).counterText, '3 left');
  assert.equal(helpers.getTurnCapState(11).status, 'final');
  assert.equal(helpers.getTurnCapState(11).counterText, '1 left');
  assert.equal(helpers.getTurnCapState(12).status, 'reached');
  assert.equal(helpers.getTurnCapState(12).counterText, '12/12');

  let callCount = 0;
  const harness = createClientHarness({
    href: 'https://loc-phan.cloud.run/?char=cat',
    fetchImpl: async () => {
      callCount += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          reply: `Reply ${callCount}.`,
          emotion: 'neutral',
          sessionToken: 'tok-12',
          cards: [],
          visual: null,
          followUps: ['Follow up?'],
        }),
      };
    },
  });

  // Turns 1..8: counter & hint remain hidden
  for (let t = 1; t <= 8; t += 1) {
    harness.input.value = `Question ${t}`;
    harness.form.dispatch('submit', { preventDefault() {} });
    await flushAsync(40);
  }
  assert.equal(callCount, 8);
  assert.equal(harness.turnCounter.hidden, true);
  assert.equal(harness.turnHint.hidden, true);

  // Turn 9 (3 remaining): subtle counter + plain-English explanation hint appear
  harness.input.value = 'Question 9';
  harness.form.dispatch('submit', { preventDefault() {} });
  await flushAsync(40);
  assert.equal(harness.turnCounter.hidden, false);
  assert.equal(harness.turnCounter.textContent, '3 left');
  assert.equal(harness.turnHint.hidden, false);
  assert.match(harness.turnHint.textContent, /3 turns left in this chat/i);
  assert.match(harness.turnHint.textContent, /12-turn threads keep replies fast/i);

  // Turn 10 & Turn 11 (1 remaining -> final highlight)
  for (let t = 10; t <= 11; t += 1) {
    harness.input.value = `Question ${t}`;
    harness.form.dispatch('submit', { preventDefault() {} });
    await flushAsync(40);
  }
  assert.equal(harness.turnCounter.textContent, '1 left');
  assert.equal(harness.turnCounter.classList.contains('is-final'), true);
  assert.equal(harness.turnHint.classList.contains('is-final'), true);
  assert.equal(harness.input.disabled, false);

  // Turn 12 completes -> calm wrap-up card, limit chips, and composer locked until New chat
  harness.input.value = 'Question 12';
  harness.form.dispatch('submit', { preventDefault() {} });
  await flushAsync(60);

  assert.equal(callCount, 12);
  assert.equal(harness.turnCounter.textContent, '12/12');
  assert.equal(harness.turnCounter.classList.contains('is-reached'), true);
  assert.equal(harness.input.disabled, true);
  assert.equal(harness.sendBtn.disabled, true);
  assert.equal(harness.starterChipsEl.dataset.mode, 'limit');

  const wrapCard = harness.messages.findAll((el) => el.classList.contains('msg__text--limit'))[0];
  assert.ok(wrapCard);
  assert.equal(wrapCard.querySelector('.msg__error-kicker')?.textContent, '12-turn chat complete');
  assert.match(wrapCard.textContent, /capped at 12 turns/i);

  // Attempting to submit while locked does NOT fire a doomed 13th network call
  harness.input.value = 'Should not send';
  harness.form.dispatch('submit', { preventDefault() {} });
  await flushAsync(40);
  assert.equal(callCount, 12);

  // Clicking the Start new chat chip resets counter, hint, chips, and composer
  const newChatChip = harness.starterChipsEl.findAll(
    (el) => el.getAttribute('data-action') === 'new-chat',
  )[0];
  assert.ok(newChatChip);
  newChatChip.click();
  assert.equal(harness.input.disabled, false);
  assert.equal(harness.turnCounter.hidden, true);
  assert.equal(harness.turnHint.hidden, true);
  assert.equal(harness.starterChipsEl.dataset.mode, 'starter');
});

test('dots-engine fits both Cute Cat and Reindeer cleanly inside compact chatting .dot-window across viewports with 6,600-dot conservation', () => {
  const viewports = [
    { name: 'desktop-1440x900', width: 1440, height: 900, dotWindowRect: { top: 48, bottom: 246, height: 198 } },
    { name: 'mobile-390x844', width: 390, height: 844, dotWindowRect: { top: 42, bottom: 211, height: 169 } },
    { name: 'short-1280x600', width: 1280, height: 600, dotWindowRect: { top: 48, bottom: 168, height: 120 } },
  ];

  for (const vp of viewports) {
    for (const character of ['cat', 'reindeer'] as const) {
      const h = createDotsEngineHarness({
        initialCharacter: character,
        width: vp.width,
        height: vp.height,
        dotWindowRect: vp.dotWindowRect,
      });

      // Settle in idle/pre-chat first and record idle radius
      h.stepFrames(22);
      const idleBounds = h.engine.getCharBounds();
      assert.equal(idleBounds.valid, true, `${vp.name}/${character}: idle bounds valid`);
      assert.equal(h.engine.getSnapshot().dotCount, 6600);

      // Enter compact chat mode and settle smoothly
      h.engine.enterChatMode('idle');
      h.stepFrames(32);

      const snap = h.engine.getSnapshot();
      assert.equal(snap.isChatting, true);
      assert.equal(snap.dotCount, 6600);

      const chatBounds = h.engine.getCharBounds();
      assert.equal(chatBounds.valid, true, `${vp.name}/${character}: chat bounds valid`);
      assert.ok(
        chatBounds.radiusPx < idleBounds.radiusPx,
        `${vp.name}/${character}: chat radius (${chatBounds.radiusPx.toFixed(1)}) should be smaller than idle (${idleBounds.radiusPx.toFixed(1)})`,
      );
      assert.ok(
        chatBounds.centerY > vp.dotWindowRect.top && chatBounds.centerY < vp.dotWindowRect.bottom,
        `${vp.name}/${character}: centerY (${chatBounds.centerY.toFixed(1)}) should lie inside .dot-window [${vp.dotWindowRect.top}, ${vp.dotWindowRect.bottom}]`,
      );

      // Verify actual rendered dot bounding box stays inside .dot-window without topbar clipping or .messages overlap
      const frame = h.getLastFrameDotBounds();
      assert.ok(frame.count > 4000 && frame.count <= 6600, `${vp.name}/${character}: rendered dot count ${frame.count}`);
      assert.ok(
        frame.minY >= vp.dotWindowRect.top - 2,
        `${vp.name}/${character}: top dot (${frame.minY.toFixed(1)}) clipped above .dot-window top (${vp.dotWindowRect.top})`,
      );
      assert.ok(
        frame.maxY <= vp.dotWindowRect.bottom,
        `${vp.name}/${character}: bottom dot (${frame.maxY.toFixed(1)}) overlapped below .dot-window bottom (${vp.dotWindowRect.bottom})`,
      );

      // Verify companion pet / boop hit-testing still works in compact chat mode
      if (character === 'cat') {
        h.canvas.dispatch('pointermove', { clientX: chatBounds.centerX - 18, clientY: chatBounds.centerY - 12 });
        h.canvas.dispatch('pointermove', { clientX: chatBounds.centerX + 18, clientY: chatBounds.centerY - 12 });
        assert.equal(h.engine.getSnapshot().petting, true, `${vp.name}/cat: pet hit-testing works in compact chat`);
      } else {
        h.canvas.dispatch('pointerdown', { clientX: chatBounds.noseX, clientY: chatBounds.noseY });
        assert.equal(h.engine.getSnapshot().booping, true, `${vp.name}/reindeer: boop hit-testing works in compact chat`);
      }
    }
  }
});





