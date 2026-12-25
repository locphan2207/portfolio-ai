/*
 * Live chat client wiring the exact 6,600-dot 3D engine to POST /api/chat
 * - Exact live sentiment typing analyzer & alternating Excited / Sleepy sessions
 * - Global keydown-to-focus so typing anywhere immediately wakes the companion
 * - Thinking stops immediately when the backend answer arrives, then reveals smoothly
 * - Safe DOM Markdown rendering (bold, inline code, links, lists — zero raw HTML)
 */
(function () {
  'use strict';

  const MAX_USER_MESSAGE_CHARS = 500;
  const MAX_FOLLOW_UPS = 3;
  const MAX_FOLLOW_UP_CHARS = 72;
  const DEFAULT_CHAT_TIMEOUT_MS = 28000;
  const OWNER_EMAIL = 'locphan2207@gmail.com';
  const VALID_CHARACTERS = new Set(['cat', 'reindeer']);

  const DEFAULT_STARTER_CHIPS = [
    { label: 'Google systems', prompt: 'What does Loc build at Google?' },
    { label: 'Side projects', prompt: "Show me Loc's side projects." },
    { label: 'Work at Smarkets', prompt: 'What did Loc build at Smarkets?' },
    { label: 'Get in touch', prompt: 'How can I contact Loc?' }
  ];

  function getFeaturedProjectAction(card) {
    if (!card || typeof card !== 'object') return null;
    const title = typeof card.title === 'string' ? card.title.trim() : '';
    const url = typeof card.url === 'string' ? card.url.trim().toLowerCase() : '';

    if (url.startsWith('https://meridianstock.app') || /\bmeridian\b/i.test(title)) {
      return {
        id: 'meridian',
        label: "Ask how it's built",
        prompt: 'How is Meridian built?'
      };
    }
    if (url.startsWith('https://kanjicard.app') || /\bkanji\s*card\b/i.test(title)) {
      return {
        id: 'kanji-card',
        label: "Ask how it's built",
        prompt: 'How is Kanji Card built?'
      };
    }
    if (
      /portfolio-ai|interactive ai portfolio|\bai portfolio\b/i.test(title) ||
      url.startsWith('https://loc-phan.cloud.run')
    ) {
      return {
        id: 'portfolio-ai',
        label: "Ask how it's built",
        prompt: 'How is portfolio-ai built?'
      };
    }
    return null;
  }

  function sanitizeFollowUpChips(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const clean = [];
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
      const key = normalized.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      clean.push(normalized);
      if (clean.length >= MAX_FOLLOW_UPS) break;
    }
    return clean;
  }

  function sanitizePrompt(raw) {
    if (typeof raw !== 'string') return '';
    // Strip ASCII control characters, normalize whitespace/newlines to single spaces, and enforce length cap.
    const cleaned = raw
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim();
    if (!cleaned) return '';
    return cleaned.slice(0, MAX_USER_MESSAGE_CHARS).trim();
  }

  function parseCharacterParam(raw) {
    if (typeof raw !== 'string') return null;
    const normalized = raw.trim().toLowerCase();
    return VALID_CHARACTERS.has(normalized) ? normalized : null;
  }

  function parseUrlParams(search) {
    if (typeof search !== 'string' || !search) {
      return { char: null, q: null };
    }
    try {
      const params = new URLSearchParams(search);
      const char = parseCharacterParam(params.get('char'));
      const rawQ = params.get('q');
      const sanitizedQ = rawQ ? sanitizePrompt(rawQ) : '';
      return {
        char,
        q: sanitizedQ || null
      };
    } catch {
      return { char: null, q: null };
    }
  }

  function buildNewChatUrl(currentHref) {
    try {
      const url = new URL(currentHref);
      url.searchParams.delete('q');
      const validChar = parseCharacterParam(url.searchParams.get('char'));
      if (validChar) {
        url.searchParams.set('char', validChar);
      } else {
        url.searchParams.delete('char');
      }
      const query = url.searchParams.toString();
      return url.pathname + (query ? `?${query}` : '') + url.hash;
    } catch {
      return '/';
    }
  }

  function linkifyOwnerEmail(text) {
    if (typeof text !== 'string' || !text) return '';
    const mdLink = `[${OWNER_EMAIL}](mailto:${OWNER_EMAIL})`;
    if (text.includes(`mailto:${OWNER_EMAIL}`)) return text;
    return text.replaceAll(OWNER_EMAIL, mdLink);
  }

  function classifyChatError({ status, serverError, isTimeout, isOffline }) {
    const cleanServerError = typeof serverError === 'string' ? serverError.trim() : '';

    if (isTimeout) {
      return {
        kind: 'timeout',
        kicker: 'Request timed out',
        message: 'That took longer than expected — no reply arrived in time. Try again in a moment.'
      };
    }

    if (isOffline || status == null) {
      return {
        kind: 'network',
        kicker: 'Connection dropped',
        message: 'The connection dropped before a reply could arrive. Check your network and retry.'
      };
    }

    if (status === 503) {
      const base =
        cleanServerError ||
        `Today’s chat budget has been reached. You can still reach Loc directly at ${OWNER_EMAIL}.`;
      const withEmail = base.includes(OWNER_EMAIL)
        ? base
        : `${base} You can still reach Loc at ${OWNER_EMAIL}.`;
      return {
        kind: 'circuit_breaker',
        kicker: 'Daily limit reached',
        message: linkifyOwnerEmail(withEmail)
      };
    }

    if (status === 429) {
      return {
        kind: 'rate_limit',
        kicker: 'Rate limited',
        message: linkifyOwnerEmail(
          cleanServerError || 'Too many messages right now — please wait a moment and try again.'
        )
      };
    }

    const fallback =
      cleanServerError ||
      `Unable to reach the assistant right now. You can retry or email Loc at ${OWNER_EMAIL}.`;
    return {
      kind: 'http',
      kicker: 'Request hiccup',
      message: linkifyOwnerEmail(fallback)
    };
  }

  window.__portfolioClientHelpers = {
    MAX_USER_MESSAGE_CHARS,
    MAX_FOLLOW_UPS,
    MAX_FOLLOW_UP_CHARS,
    DEFAULT_CHAT_TIMEOUT_MS,
    OWNER_EMAIL,
    getFeaturedProjectAction,
    sanitizeFollowUpChips,
    sanitizePrompt,
    parseCharacterParam,
    parseUrlParams,
    buildNewChatUrl,
    linkifyOwnerEmail,
    classifyChatError
  };

  const canvas = document.getElementById('dotCanvas');
  const dotWindowEl = document.querySelector('.dot-window');
  const badgeEl = document.getElementById('statusBadge');
  const form = document.getElementById('chatForm');
  const input = document.getElementById('promptInput');
  const messagesWrapEl = document.getElementById('messagesWrap');
  const messagesEl = document.getElementById('messages');
  const sendBtn = document.getElementById('sendBtn');
  const newChatBtn = document.getElementById('newChatBtn');
  const chipsEl = document.getElementById('starterChips');
  const initialChipButtons = Array.from(document.querySelectorAll('#starterChips .chip'));
  const starterChips = initialChipButtons.length > 0
    ? initialChipButtons.map((chip) => ({
        label: (chip.textContent || '').trim(),
        prompt: chip.getAttribute('data-q') || (chip.textContent || '').trim()
      }))
    : DEFAULT_STARTER_CHIPS;
  let currentChipButtons = [...initialChipButtons];
  let projectAskButtons = [];

  if (!canvas || !form || !input || !messagesEl || !sendBtn) return;

  function syncMessagesTopFade() {
    if (!messagesWrapEl) return;
    messagesWrapEl.classList.toggle('has-top-fade', messagesEl.scrollTop > 4);
  }

  messagesEl.addEventListener('scroll', syncMessagesTopFade, { passive: true });
  if (typeof ResizeObserver === 'function') {
    const messagesResizeObserver = new ResizeObserver(syncMessagesTopFade);
    messagesResizeObserver.observe(messagesEl);
  } else {
    window.addEventListener('resize', syncMessagesTopFade, { passive: true });
  }
  syncMessagesTopFade();

  function generateUuidV4() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function detectSentiment(text) {
    const s = text.toLowerCase();
    if (/(haha|hehe|lol|lmao|rofl|funny|joke|hilarious|😂|🤣|😄)/.test(s)) {
      return { emo: 'laughing', tag: 'funny sentiment' };
    }
    if (/(hate|terrible|awful|horrible|ugly|worst|bad|sucks|trash|stupid|broken|boring|annoying|disappoint|sad|cry|outage|3\s*a\.?m|pager|fail|crash|😢|😭|😡|👎)/.test(s)) {
      return { emo: 'crying', tag: 'negative sentiment' };
    }
    if (/(love|amazing|awesome|great|cute|adorable|sweet|nice|good|best|brilliant|impressive|beautiful|fantastic|wonderful|clean|cool|thank|thanks|hire|appreciate|❤️|😍|🔥|✨)/.test(s)) {
      return { emo: 'love', tag: 'positive sentiment' };
    }
    if (/(whoa|woah|omg|insane|crazy|unbelievable|no way|mind.?blown|\?!|🤯|😮)/.test(s)) {
      return { emo: 'surprised', tag: 'surprised sentiment' };
    }
    return null;
  }

  const CHAT_SLEEPY_IDLE_MS = 5000;
  let sentimentLabel = '';
  let sessionId = generateUuidV4();
  let sessionToken = undefined;
  let history = [];
  let busy = false;
  let typingBaseEmo = 'excited';
  let typingSessionCount = 0;
  let isTypingLocked = false;
  let idleResumeTimer = null;
  let chatSleepyTimer = null;

  function clearChatSleepyTimer() {
    clearTimeout(chatSleepyTimer);
    chatSleepyTimer = null;
  }

  function scheduleChatSleepyTimer() {
    clearChatSleepyTimer();
    if (busy || history.length === 0) return;
    chatSleepyTimer = setTimeout(() => {
      chatSleepyTimer = null;
      if (busy || history.length === 0) return;
      isTypingLocked = false;
      sentimentLabel = '';
      engine.setEmotion('sleepy');
    }, CHAT_SLEEPY_IDLE_MS);
  }

  function setBusy(nextBusy) {
    busy = nextBusy;
    sendBtn.disabled = nextBusy;
    for (const chip of currentChipButtons) {
      chip.disabled = nextBusy;
    }
    for (const btn of projectAskButtons) {
      btn.disabled = nextBusy;
    }
    if (nextBusy) {
      clearChatSleepyTimer();
    } else {
      scheduleChatSleepyTimer();
    }
  }

  function syncChrome(snap) {
    document.body.className =
      `emo-${snap.emotion}` +
      (snap.thinking ? ' is-thinking' : '') +
      (snap.isChatting ? ' is-chatting' : '');
    document.body.dataset.showingCharacter = String(Boolean(snap.showingCharacter));
    if (snap.character) {
      document.body.dataset.character = snap.character;
    }

    if (!badgeEl) return;
    if (snap.thinking && snap.thinkMode === 'beacon') {
      badgeEl.textContent = 'click surface to move beacon';
      badgeEl.hidden = false;
    } else if (snap.thinking && snap.thinkMode === 'lake') {
      badgeEl.textContent = 'click water to drop a dribble';
      badgeEl.hidden = false;
    } else if (snap.isTyping && sentimentLabel) {
      badgeEl.textContent = sentimentLabel;
      badgeEl.hidden = false;
    } else {
      badgeEl.hidden = true;
    }
  }

  const initialParams = parseUrlParams(window.location ? window.location.search : '');

  const engine = window.createUnifiedDotEngine(canvas, {
    onStateChange: syncChrome,
    dotWindowEl,
    initialCharacter: initialParams.char
  });
  syncChrome(engine.getSnapshot());

  function appendInlineMarkdown(parent, text) {
    const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((?:https:\/\/[^\s)]+|mailto:[^\s)]+)\))/g;
    let lastIndex = 0;
    let match;

    while ((match = tokenRegex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      const token = match[0];
      if (token.startsWith('**') && token.endsWith('**')) {
        const strong = document.createElement('strong');
        strong.textContent = token.slice(2, -2);
        parent.appendChild(strong);
      } else if (token.startsWith('`') && token.endsWith('`')) {
        const code = document.createElement('code');
        code.textContent = token.slice(1, -1);
        parent.appendChild(code);
      } else if (token.startsWith('[')) {
        const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
        if (linkMatch) {
          const a = document.createElement('a');
          a.textContent = linkMatch[1];
          a.href = linkMatch[2];
          if (linkMatch[2].startsWith('https://')) {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
          }
          parent.appendChild(a);
        }
      }
      lastIndex = tokenRegex.lastIndex;
    }

    if (lastIndex < text.length) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }

  function renderSafeMarkdown(container, markdown) {
    container.textContent = '';
    const lines = String(markdown || '').split(/\r?\n/);
    let listEl = null;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        listEl = null;
        continue;
      }
      if (/^[-*]\s+/.test(line)) {
        if (!listEl) {
          listEl = document.createElement('ul');
          container.appendChild(listEl);
        }
        const li = document.createElement('li');
        appendInlineMarkdown(li, line.replace(/^[-*]\s+/, ''));
        listEl.appendChild(li);
      } else {
        listEl = null;
        const p = document.createElement('p');
        appendInlineMarkdown(p, line);
        container.appendChild(p);
      }
    }
  }

  function renderInlineCards(cards) {
    if (!Array.isArray(cards) || cards.length === 0) return null;
    const grid = document.createElement('div');
    grid.className = 'inline-cards';

    for (const card of cards) {
      const hasUrl = typeof card.url === 'string' && card.url.length > 0;
      const projectAction = getFeaturedProjectAction(card);
      const isProjectCard = Boolean(projectAction);
      const el = document.createElement(hasUrl && !isProjectCard ? 'a' : 'div');
      el.className = isProjectCard ? 'icard icard--project' : 'icard';
      if (isProjectCard && projectAction) {
        el.dataset.project = projectAction.id;
      } else if (hasUrl) {
        el.href = card.url;
        if (card.url.startsWith('https://')) {
          el.target = '_blank';
          el.rel = 'noopener noreferrer';
        }
      }

      if (card.kicker) {
        const k = document.createElement('span');
        k.className = 'icard__k';
        k.textContent = card.kicker;
        el.appendChild(k);
      }
      const title = document.createElement('span');
      title.className = 'icard__t';
      title.textContent = card.title;
      el.appendChild(title);

      const desc = document.createElement('span');
      desc.className = 'icard__d';
      desc.textContent = card.desc;
      el.appendChild(desc);

      if (isProjectCard && projectAction) {
        const actions = document.createElement('div');
        actions.className = 'icard__actions';

        const askBtn = document.createElement('button');
        askBtn.type = 'button';
        askBtn.className = 'icard__ask-btn';
        askBtn.dataset.prompt = projectAction.prompt;
        askBtn.setAttribute('data-prompt', projectAction.prompt);
        askBtn.setAttribute('aria-label', projectAction.prompt);
        askBtn.textContent = projectAction.label;
        askBtn.disabled = busy;
        askBtn.addEventListener('click', () => {
          void sendPrompt(projectAction.prompt);
        });
        projectAskButtons.push(askBtn);
        actions.appendChild(askBtn);

        if (hasUrl) {
          const extLink = document.createElement('a');
          extLink.className = 'icard__link';
          extLink.href = card.url;
          if (card.url.startsWith('https://')) {
            extLink.target = '_blank';
            extLink.rel = 'noopener noreferrer';
          }
          extLink.textContent = 'Visit site ↗';
          actions.appendChild(extLink);
        }

        el.appendChild(actions);
      }

      grid.appendChild(el);
    }

    return grid;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const GOOGLE_SYS_LAYERS = [
    {
      id: 'all',
      label: 'All',
      nodes: ['users', 'web', 'peers', 'rpc', 'store', 'model', 'train', 'pager'],
      edges: ['users-web', 'web-rpc', 'peers-rpc', 'rpc-store', 'rpc-model', 'train-model'],
      title: 'Google systems overview.',
      desc: 'Click any layer or node to trace how the Angular web app, RPC gateway, datastore, ML model server, and on-call pager connect.'
    },
    {
      id: '1',
      label: '01 Front end',
      nodes: ['users', 'web'],
      edges: ['users-web', 'web-rpc'],
      title: 'Front end.',
      desc: 'Angular and AngularDart features in a web app owned by Loc’s team and built on by other teams, rolled out incrementally behind feature flags.'
    },
    {
      id: '2',
      label: '02 Datastore',
      nodes: ['rpc', 'store'],
      edges: ['rpc-store'],
      title: 'Datastore.',
      desc: 'Ground-up large-scale datastore design — schema, normalized distributed SQL, access patterns, indexing, and capacity planning.'
    },
    {
      id: '3',
      label: '03 Migration',
      nodes: ['rpc', 'store'],
      edges: ['fork-old', 'fork-new'],
      mig: true,
      title: 'Live migration.',
      desc: 'One overloaded table split into a normalized schema with zero downtime — sequenced dual writes, backfills, and safe retirement of the old table.'
    },
    {
      id: '4',
      label: '04 RPC APIs',
      nodes: ['web', 'rpc', 'peers'],
      edges: ['web-rpc', 'peers-rpc'],
      title: 'RPC APIs.',
      desc: 'Versioned Protocol Buffer RPC service contracts with clean error semantics that calling partner teams depend on.'
    },
    {
      id: '5',
      label: '05 ML serving',
      nodes: ['rpc', 'model', 'train'],
      edges: ['rpc-model', 'train-model'],
      title: 'ML serving.',
      desc: 'Python training pipelines, dark launches, A/B experiments, and latency-bounded live inference including Two-Tower retrieval and ranking.'
    },
    {
      id: '6',
      label: '06 On-call',
      nodes: ['web', 'rpc', 'store', 'model', 'pager'],
      edges: ['web-pager', 'rpc-pager', 'store-pager', 'model-pager'],
      alert: true,
      title: 'On-call.',
      desc: '3 a.m. pager rotation, automated config workflows, runbooks, and observability so failures stay legible under pressure.'
    }
  ];

  const GOOGLE_SYS_EDGES = [
    { id: 'users-web', d: 'M100 160 H144', label: 'requests', lx: 122, ly: 128, anchor: 'middle' },
    { id: 'web-rpc', d: 'M292 160 H328', label: 'RPC', lx: 310, ly: 152, anchor: 'middle' },
    { id: 'peers-rpc', d: 'M396 80 V138', label: 'versioned calls', lx: 404, ly: 112 },
    { id: 'rpc-store', d: 'M464 152 C486 152 492 104 512 104', label: 'writes', lx: 496, ly: 136 },
    { id: 'rpc-model', d: 'M464 170 C488 170 492 240 512 240', label: 'infers', lx: 496, ly: 196 },
    { id: 'train-model', d: 'M578 310 V254', label: 'deploys', lx: 586, ly: 285 },
    { id: 'fork-old', d: 'M464 150 C490 146 490 42 512 42' },
    { id: 'fork-new', d: 'M464 158 C492 158 490 74 512 74', label: 'dual writes', lx: 470, ly: 178 },
    { id: 'store-pager', d: 'M520 126 C500 190 470 268 446 310', dash: true, label: 'pages', lx: 462, ly: 232, anchor: 'end' },
    { id: 'model-pager', d: 'M512 244 C484 250 462 300 452 326', dash: true },
    { id: 'web-pager', d: 'M218 182 C218 262 282 332 340 332', dash: true },
    { id: 'rpc-pager', d: 'M396 182 V310', dash: true }
  ];

  const GOOGLE_NODE_LAYER_MAP = {
    users: '1',
    web: '1',
    store: '2',
    peers: '4',
    rpc: '4',
    model: '5',
    train: '5',
    pager: '6'
  };

  function createSvgEl(tag, attrs, text) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
      }
    }
    if (typeof text === 'string') {
      el.textContent = text;
    }
    return el;
  }

  function renderGoogleSystemDiagram() {
    const figure = document.createElement('figure');
    figure.className = 'sysmap-card sysmap';
    figure.setAttribute('data-visual', 'google-system');

    const head = document.createElement('div');
    head.className = 'sysmap__head';
    const kicker = document.createElement('span');
    kicker.className = 'sysmap__kicker';
    kicker.textContent = 'GOOGLE · SYSTEM ARCHITECTURE';
    const meta = document.createElement('span');
    meta.className = 'sysmap__meta';
    meta.textContent = '2020–present';
    head.appendChild(kicker);
    head.appendChild(meta);
    figure.appendChild(head);

    const pillsWrap = document.createElement('div');
    pillsWrap.className = 'sysmap__pills';
    pillsWrap.setAttribute('role', 'tablist');
    pillsWrap.setAttribute('aria-label', 'Google system layers');
    const pillButtons = [];
    for (const layer of GOOGLE_SYS_LAYERS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sysmap__pill';
      btn.dataset.layer = layer.id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', 'false');
      btn.textContent = layer.label;
      pillsWrap.appendChild(btn);
      pillButtons.push(btn);
    }
    figure.appendChild(pillsWrap);

    const svg = createSvgEl('svg', {
      class: 'sysmap__svg',
      viewBox: '0 0 660 380',
      role: 'img',
      'aria-label':
        'Interactive architecture diagram of the systems Loc works on at Google: users reach an Angular web app, which calls an RPC gateway alongside other teams; the gateway writes to a datastore and queries a model server fed by training, and the web app, gateway, datastore, and model server all connect to the on-call pager.'
    });

    const edgeEls = [];
    for (const edge of GOOGLE_SYS_EDGES) {
      const g = createSvgEl('g', { class: 'edge', 'data-edge': edge.id });
      g.appendChild(
        createSvgEl('path', {
          class: edge.dash ? 'edge-base dash' : 'edge-base',
          d: edge.d,
          pathLength: 100
        })
      );
      g.appendChild(
        createSvgEl('path', {
          class: 'flow',
          d: edge.d,
          pathLength: 100
        })
      );
      if (edge.label) {
        const lblAttrs = { class: 'e-label', x: edge.lx, y: edge.ly };
        if (edge.anchor) lblAttrs['text-anchor'] = edge.anchor;
        g.appendChild(createSvgEl('text', lblAttrs, edge.label));
      }
      svg.appendChild(g);
      edgeEls.push(g);
    }

    const nodeEls = [];
    function addSimpleNode(id, x, y, w, h, label, opts = {}) {
      const g = createSvgEl('g', {
        class: 'node',
        'data-node': id,
        role: 'button',
        tabindex: '0',
        'aria-label': `Inspect ${label}`
      });
      if (opts.pulse) {
        g.appendChild(createSvgEl('rect', { class: 'pulse', x, y, width: w, height: h, rx: 10 }));
      }
      g.appendChild(createSvgEl('rect', { class: 'n-box', x, y, width: w, height: h, rx: 10 }));
      if (opts.tag) {
        g.appendChild(createSvgEl('text', { class: 'n-tag', x: x + 10, y: y + 17 }, opts.tag));
      }
      const textY = opts.tag ? y + 30 : y + 27;
      const textEl = createSvgEl('text', {
        class: 'n-label',
        x: x + w / 2,
        y: textY,
        'text-anchor': 'middle'
      });
      if (opts.alt) {
        textEl.appendChild(createSvgEl('tspan', { class: 'base' }, label));
        textEl.appendChild(createSvgEl('tspan', { class: 'alt' }, opts.alt));
      } else {
        textEl.textContent = label;
      }
      g.appendChild(textEl);
      svg.appendChild(g);
      nodeEls.push(g);
    }

    addSimpleNode('users', 12, 138, 88, 44, 'Users');
    addSimpleNode('web', 144, 138, 148, 44, 'Angular web app', { tag: '01', alt: 'Web app' });
    addSimpleNode('peers', 333, 36, 126, 44, 'Other teams', { tag: '04' });
    addSimpleNode('rpc', 328, 138, 136, 44, 'RPC gateway', { tag: '04' });

    // Datastore node with expandable dual-write migration view
    const storeG = createSvgEl('g', {
      class: 'node',
      'data-node': 'store',
      role: 'button',
      tabindex: '0',
      'aria-label': 'Inspect Datastore and live migration'
    });
    storeG.appendChild(createSvgEl('rect', { class: 'n-box', x: 512, y: 82, width: 132, height: 44, rx: 10 }));
    storeG.appendChild(
      createSvgEl('rect', { class: 'n-box n-box--mig', x: 512, y: 22, width: 132, height: 104, rx: 10 })
    );
    const tablesG = createSvgEl('g', { class: 'tables' });
    tablesG.appendChild(
      createSvgEl('text', { class: 'retire-note', x: 578, y: 14, 'text-anchor': 'middle' }, 'safe to delete')
    );
    const oldTableG = createSvgEl('g', { class: 'table table--old' });
    oldTableG.appendChild(createSvgEl('rect', { class: 't-box', x: 522, y: 30, width: 112, height: 24, rx: 6 }));
    oldTableG.appendChild(createSvgEl('text', { class: 't-label', x: 578, y: 46, 'text-anchor': 'middle' }, 'Old table'));
    tablesG.appendChild(oldTableG);
    const newTableG = createSvgEl('g', { class: 'table table--new' });
    newTableG.appendChild(createSvgEl('rect', { class: 't-box', x: 522, y: 62, width: 112, height: 24, rx: 6 }));
    newTableG.appendChild(
      createSvgEl('text', { class: 't-label', x: 578, y: 78, 'text-anchor': 'middle' }, 'New schema')
    );
    tablesG.appendChild(newTableG);
    storeG.appendChild(tablesG);
    storeG.appendChild(createSvgEl('text', { class: 'n-tag', x: 522, y: 99 }, '02 / 03'));
    storeG.appendChild(
      createSvgEl('text', { class: 'n-label', x: 578, y: 112, 'text-anchor': 'middle' }, 'Datastore')
    );
    svg.appendChild(storeG);
    nodeEls.push(storeG);

    addSimpleNode('model', 512, 210, 132, 44, 'Model server', { tag: '05' });
    addSimpleNode('train', 524, 310, 108, 44, 'Training');
    addSimpleNode('pager', 340, 310, 112, 44, 'Pager', { tag: '06', pulse: true });

    const body = document.createElement('div');
    body.className = 'sysmap__body';
    body.appendChild(svg);

    const caption = document.createElement('figcaption');
    caption.className = 'sysmap__cap';
    caption.setAttribute('aria-live', 'polite');
    body.appendChild(caption);

    figure.appendChild(body);

    let activeLayerId = 'all';
    let retireTimer = null;

    function setLayer(layerId) {
      const layer = GOOGLE_SYS_LAYERS.find((item) => item.id === layerId) || GOOGLE_SYS_LAYERS[0];
      activeLayerId = layer.id;

      figure.dataset.activeLayer = layer.id;
      figure.classList.toggle('mig', Boolean(layer.mig));
      figure.classList.toggle('is-alert', Boolean(layer.alert));
      figure.classList.remove('retired');
      clearTimeout(retireTimer);

      for (const btn of pillButtons) {
        const isOn = btn.dataset.layer === layer.id;
        btn.classList.toggle('is-active', isOn);
        btn.setAttribute('aria-selected', String(isOn));
      }

      for (const node of nodeEls) {
        const nodeId = node.getAttribute('data-node') || '';
        const isOn = layer.nodes.includes(nodeId);
        node.classList.toggle('on', isOn);
        node.classList.toggle('alert', isOn && Boolean(layer.alert));
      }

      for (const edge of edgeEls) {
        const edgeId = edge.getAttribute('data-edge') || '';
        const isOn = layer.edges.includes(edgeId);
        edge.classList.toggle('on', isOn);
        edge.classList.toggle('alert', isOn && Boolean(layer.alert));
      }

      caption.textContent = '';
      const strong = document.createElement('strong');
      strong.textContent = layer.title;
      caption.appendChild(strong);
      caption.appendChild(document.createTextNode(` ${layer.desc}`));

      if (layer.mig) {
        retireTimer = setTimeout(() => {
          if (figure.classList.contains('mig')) {
            figure.classList.add('retired');
          }
        }, engine.reduceMotion ? 400 : 2200);
      }
    }

    for (const btn of pillButtons) {
      btn.addEventListener('click', () => {
        setLayer(btn.dataset.layer || 'all');
      });
    }

    for (const node of nodeEls) {
      const activateNode = () => {
        const nodeId = node.getAttribute('data-node') || '';
        if (nodeId === 'store') {
          setLayer(activeLayerId === '2' ? '3' : '2');
          return;
        }
        const target = GOOGLE_NODE_LAYER_MAP[nodeId] || 'all';
        setLayer(target);
      };
      node.addEventListener('click', activateNode);
      node.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activateNode();
        }
      });
    }

    setLayer('all');
    return figure;
  }

  function renderVisual(visual) {
    if (visual === 'google-system') {
      return renderGoogleSystemDiagram();
    }
    return null;
  }

  function revealReply(aMsg, textEl, fullReply, cards, visual, isError) {
    const appendExtras = () => {
      const visualEl = renderVisual(visual);
      if (visualEl) aMsg.appendChild(visualEl);
      const cardsEl = renderInlineCards(cards);
      if (cardsEl) aMsg.appendChild(cardsEl);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      syncMessagesTopFade();
    };

    if (isError || engine.reduceMotion) {
      renderSafeMarkdown(textEl, fullReply);
      appendExtras();
      setBusy(false);
      return;
    }

    const words = fullReply.split(' ');
    let i = 0;
    const timer = setInterval(() => {
      i += 4;
      renderSafeMarkdown(textEl, words.slice(0, i).join(' '));
      messagesEl.scrollTop = messagesEl.scrollHeight;
      syncMessagesTopFade();
      if (i >= words.length) {
        clearInterval(timer);
        renderSafeMarkdown(textEl, fullReply);
        appendExtras();
        setBusy(false);
      }
    }, 22);
  }

  function handleTypingState() {
    if (busy) return;
    clearTimeout(idleResumeTimer);
    clearChatSleepyTimer();
    const val = input.value;
    if (val.length > 0) {
      if (!isTypingLocked) {
        if (engine.getSnapshot().emotion === 'sleepy') {
          typingBaseEmo = 'excited';
          typingSessionCount = 1;
        } else {
          typingBaseEmo = (typingSessionCount % 2 === 0) ? 'excited' : 'sleepy';
          typingSessionCount++;
        }
      }
      isTypingLocked = true;
      const sent = detectSentiment(val);
      sentimentLabel = sent ? sent.tag : '';
      engine.setTyping({
        typing: true,
        progress: Math.min(1, val.length / 34),
        emotion: sent ? sent.emo : typingBaseEmo,
        bounce: true
      });
    } else {
      isTypingLocked = false;
      sentimentLabel = '';
      engine.setTyping({ typing: false, progress: 0, emotion: 'idle' });
    }
    scheduleChatSleepyTimer();
  }

  function releaseTypingIfEmpty() {
    if (busy) return;
    if (input.value.trim().length > 0) return;
    clearTimeout(idleResumeTimer);
    idleResumeTimer = setTimeout(() => {
      if (input.value.trim().length === 0 && document.activeElement !== input && !busy) {
        isTypingLocked = false;
        sentimentLabel = '';
        if (engine.getSnapshot().emotion !== 'sleepy') {
          engine.setTyping({ typing: false, progress: 0, emotion: 'idle' });
        }
      }
    }, 1800);
  }

  input.addEventListener('input', handleTypingState);
  input.addEventListener('blur', releaseTypingIfEmpty);

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.activeElement === input) return;
    if (e.key.length === 1 && !busy) {
      input.focus();
    }
  });

  let activeErrorActionsEl = null;

  function clearStaleRetryActions() {
    if (activeErrorActionsEl) {
      activeErrorActionsEl.remove();
      activeErrorActionsEl = null;
    }
  }

  function createAiLabelEl() {
    const label = document.createElement('span');
    label.className = 'msg__label';
    const dot = document.createElement('i');
    label.appendChild(dot);
    label.appendChild(document.createTextNode('Loc’s AI'));
    return label;
  }

  function createThinkingRowEl() {
    const thinkRow = document.createElement('div');
    thinkRow.className = 'thinking-row';
    const dots = document.createElement('span');
    dots.className = 'thinking-dots';
    for (let i = 0; i < 3; i++) {
      dots.appendChild(document.createElement('span'));
    }
    const text = document.createElement('span');
    text.textContent = 'Thinking…';
    thinkRow.appendChild(dots);
    thinkRow.appendChild(text);
    return thinkRow;
  }

  function createRetryButton(onRetry) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'retry-btn';
    btn.setAttribute('aria-label', 'Retry last message');
    const icon = createSvgEl('svg', {
      width: 14,
      height: 14,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2.1,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    });
    icon.appendChild(createSvgEl('path', { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' }));
    icon.appendChild(createSvgEl('path', { d: 'M3 3v5h5' }));
    btn.appendChild(icon);
    const span = document.createElement('span');
    span.textContent = 'Retry';
    btn.appendChild(span);
    btn.addEventListener('click', onRetry);
    return btn;
  }

  function triggerEngineError() {
    if (typeof engine.triggerError === 'function') {
      engine.triggerError();
    } else {
      engine.stopThinking('crying');
    }
  }

  function renderErrorNotice(aMsg, promptText, errorInfo) {
    const noticeEl = document.createElement('div');
    noticeEl.className = 'msg__text msg__text--error';
    noticeEl.setAttribute('role', 'alert');
    noticeEl.dataset.errorKind = errorInfo.kind;

    const kickerEl = document.createElement('div');
    kickerEl.className = 'msg__error-kicker';
    kickerEl.textContent = errorInfo.kicker;
    noticeEl.appendChild(kickerEl);

    const bodyEl = document.createElement('div');
    bodyEl.className = 'msg__error-body';
    renderSafeMarkdown(bodyEl, errorInfo.message);
    noticeEl.appendChild(bodyEl);

    const actionsEl = document.createElement('div');
    actionsEl.className = 'msg__error-actions';
    const retryBtn = createRetryButton(() => {
      void retryPrompt(promptText, aMsg);
    });
    actionsEl.appendChild(retryBtn);
    noticeEl.appendChild(actionsEl);
    activeErrorActionsEl = actionsEl;

    aMsg.appendChild(noticeEl);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    syncMessagesTopFade();
    setBusy(false);
  }

  function getChatTimeoutMs() {
    if (
      typeof window.__PORTFOLIO_CHAT_TIMEOUT_MS === 'number' &&
      Number.isFinite(window.__PORTFOLIO_CHAT_TIMEOUT_MS) &&
      window.__PORTFOLIO_CHAT_TIMEOUT_MS > 0
    ) {
      return window.__PORTFOLIO_CHAT_TIMEOUT_MS;
    }
    return DEFAULT_CHAT_TIMEOUT_MS;
  }

  async function executeChatTurn(q, aMsg) {
    aMsg.textContent = '';
    const thinkRow = createThinkingRowEl();
    aMsg.appendChild(createAiLabelEl());
    aMsg.appendChild(thinkRow);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    syncMessagesTopFade();

    history.push({ role: 'user', content: q });
    engine.startThinking();

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let didTimeout = false;
    const timeoutId = controller
      ? setTimeout(() => {
          didTimeout = true;
          controller.abort();
        }, getChatTimeoutMs())
      : null;

    try {
      const fetchOpts = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          sessionToken,
          character: engine.getCharacter(),
          messages: history
        })
      };
      if (controller) {
        fetchOpts.signal = controller.signal;
      }

      const response = await fetch('/api/chat', fetchOpts);
      const data = await response.json().catch(() => ({}));
      thinkRow.remove();

      if (!response.ok) {
        history.pop();
        triggerEngineError();
        const errorInfo = classifyChatError({
          status: response.status,
          serverError: typeof data.error === 'string' ? data.error : '',
          isTimeout: false,
          isOffline: false
        });
        renderErrorNotice(aMsg, q, errorInfo);
        return;
      }

      const textEl = document.createElement('div');
      textEl.className = 'msg__text';
      aMsg.appendChild(textEl);

      if (typeof data.sessionToken === 'string') {
        sessionToken = data.sessionToken;
      }

      const replyText = data.reply || '';
      history.push({ role: 'assistant', content: replyText });

      // Thinking stops immediately the instant the answer arrives!
      engine.stopThinking(data.emotion || 'idle');
      updateFollowUpChips(data.followUps);
      revealReply(aMsg, textEl, replyText, data.cards || [], data.visual || null, false);
    } catch (err) {
      thinkRow.remove();
      history.pop();
      triggerEngineError();
      const isAbort = Boolean(didTimeout || (err && typeof err === 'object' && err.name === 'AbortError'));
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const errorInfo = classifyChatError({
        status: null,
        serverError: '',
        isTimeout: isAbort,
        isOffline
      });
      renderErrorNotice(aMsg, q, errorInfo);
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    }
  }

  function renderChipRow(items, mode) {
    if (!chipsEl) return;
    chipsEl.textContent = '';
    chipsEl.dataset.mode = mode;
    chipsEl.setAttribute(
      'aria-label',
      mode === 'followup' ? 'Suggested follow-up questions' : 'Suggested prompts'
    );
    currentChipButtons = [];

    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = mode === 'followup' ? 'chip chip--followup' : 'chip';
      btn.dataset.q = item.prompt;
      btn.setAttribute('data-q', item.prompt);
      btn.textContent = item.label;
      btn.disabled = busy;
      btn.addEventListener('click', () => {
        void sendPrompt(item.prompt);
      });
      chipsEl.appendChild(btn);
      currentChipButtons.push(btn);
    }
    chipsEl.scrollLeft = 0;
  }

  function updateFollowUpChips(rawFollowUps) {
    const clean = sanitizeFollowUpChips(rawFollowUps);
    if (clean.length > 0) {
      renderChipRow(
        clean.map((q) => ({ label: q, prompt: q })),
        'followup'
      );
    } else {
      renderChipRow(starterChips, 'starter');
    }
  }

  async function retryPrompt(promptText, aMsg) {
    if (busy || !promptText || !aMsg) return;
    clearStaleRetryActions();
    setBusy(true);
    clearTimeout(idleResumeTimer);
    isTypingLocked = false;
    sentimentLabel = '';
    await executeChatTurn(promptText, aMsg);
  }

  async function sendPrompt(raw) {
    const q = sanitizePrompt(raw);
    if (!q || busy) return;

    clearStaleRetryActions();
    setBusy(true);
    input.value = '';
    clearTimeout(idleResumeTimer);
    isTypingLocked = false;
    sentimentLabel = '';

    const uMsg = document.createElement('div');
    uMsg.className = 'msg msg--user';
    const bubble = document.createElement('div');
    bubble.className = 'msg__bubble';
    bubble.textContent = q;
    uMsg.appendChild(bubble);
    messagesEl.appendChild(uMsg);

    const aMsg = document.createElement('div');
    aMsg.className = 'msg msg--ai';
    messagesEl.appendChild(aMsg);

    await executeChatTurn(q, aMsg);
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void sendPrompt(input.value);
  });

  if (chipsEl) {
    chipsEl.dataset.mode = 'starter';
  }
  currentChipButtons.forEach((chip) => {
    chip.addEventListener('click', () => {
      void sendPrompt(chip.getAttribute('data-q') || chip.textContent || '');
    });
  });

  if (newChatBtn) {
    newChatBtn.addEventListener('click', () => {
      if (busy) return;
      clearTimeout(idleResumeTimer);
      clearChatSleepyTimer();
      clearStaleRetryActions();
      sessionId = generateUuidV4();
      sessionToken = undefined;
      history = [];
      projectAskButtons = [];
      isTypingLocked = false;
      sentimentLabel = '';
      messagesEl.textContent = '';
      messagesEl.scrollTop = 0;
      syncMessagesTopFade();
      renderChipRow(starterChips, 'starter');
      engine.resetToIdle();
      if (window.history && typeof window.history.replaceState === 'function' && window.location) {
        const cleanedUrl = buildNewChatUrl(window.location.href);
        window.history.replaceState(null, '', cleanedUrl);
      }
    });
  }

  if (initialParams.q) {
    void sendPrompt(initialParams.q);
  }
})();
