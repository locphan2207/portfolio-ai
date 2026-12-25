import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const CHAT_CLIENT_PATH = path.resolve(process.cwd(), 'public', 'chat-client.js');
const CHAT_CLIENT_SOURCE = fs.readFileSync(CHAT_CLIENT_PATH, 'utf8');

interface ClientHelpers {
  MAX_USER_MESSAGE_CHARS: number;
  MAX_FOLLOW_UPS: number;
  MAX_FOLLOW_UP_CHARS: number;
  DEFAULT_CHAT_TIMEOUT_MS: number;
  OWNER_EMAIL: string;
  getFeaturedProjectAction(card: { title?: string; url?: string | null }): {
    id: string;
    label: string;
    prompt: string;
  } | null;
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
  const messagesWrap = new FakeElement('div', 'messagesWrap');
  const messages = new FakeElement('section', 'messages');
  const sendBtn = new FakeElement('button', 'sendBtn');
  const newChatBtn = new FakeElement('button', 'newChatBtn');
  const starterChipsEl = new FakeElement('div', 'starterChips');
  starterChipsEl.className = 'chips';
  const initialStarters = [
    { label: 'Google systems', q: 'What does Loc build at Google?' },
    { label: 'Side projects', q: "Show me Loc's side projects." },
    { label: 'Work at Smarkets', q: 'What did Loc build at Smarkets?' },
    { label: 'Get in touch', q: 'How can I contact Loc?' },
  ];
  for (const s of initialStarters) {
    const chip = new FakeElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.setAttribute('data-q', s.q);
    chip.dataset.q = s.q;
    chip.textContent = s.label;
    starterChipsEl.appendChild(chip);
  }
  const body = new FakeElement('body');

  const byId: Record<string, FakeElement> = {
    dotCanvas: canvas,
    statusBadge: badge,
    chatForm: form,
    promptInput: input,
    messagesWrap,
    messages,
    sendBtn,
    newChatBtn,
    starterChips: starterChipsEl,
  };

  const replaceStateCalls: string[] = [];
  const engineCalls: Array<{ method: string; args: unknown[] }> = [];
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
        setEmotion: (emo: string) => {
          emotion = emo;
          engineCalls.push({ method: 'setEmotion', args: [emo] });
          onStateChange(getSnapshot());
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

  const ctx = vm.createContext({
    window: win,
    document,
    navigator: { onLine: options.onLine ?? true },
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
    messages,
    newChatBtn,
    starterChipsEl,
    body,
    replaceStateCalls,
    engineCalls,
    getEngineInitOptions: () => engineInitOptions,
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
    helpers.getFeaturedProjectAction({ title: 'Kanji Card', url: 'https://kanjicard.app/' })?.prompt,
    'How is Kanji Card built?',
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Interactive AI Portfolio (portfolio-ai)', url: null })?.prompt,
    'How is portfolio-ai built?',
  );
  assert.equal(
    helpers.getFeaturedProjectAction({ title: 'Portfolio', url: 'https://loc-phan.com/' }),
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
                title: 'Full Portfolio',
                desc: 'Visit loc-phan.com.',
                url: 'https://loc-phan.com/',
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
  assert.equal(nonProjectLinkCards[0]?.href, 'https://loc-phan.com/');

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

