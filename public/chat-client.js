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
  const MAX_USER_TURNS_PER_SESSION = 12;
  const TURN_WARNING_THRESHOLD = 3;
  const MAX_NOTE_CONTACT_CHARS = 160;
  const MAX_FOLLOW_UPS = 3;
  const MAX_FOLLOW_UP_CHARS = 72;
  const DEFAULT_CHAT_TIMEOUT_MS = 28000;
  const OWNER_EMAIL = 'locphan2207@gmail.com';
  const TURN_LIMIT_PLACEHOLDER = '12-turn chat complete — tap Start new chat to keep going';
  const VALID_CHARACTERS = new Set(['cat', 'reindeer']);

  const DEFAULT_STARTER_CHIPS = [
    { label: 'Google systems', prompt: 'What does Loc build at Google?' },
    { label: 'Side projects', prompt: "Show me Loc's side projects." },
    { label: 'Work at Smarkets', prompt: 'What did Loc build at Smarkets?' },
    { label: 'Role fit check', prompt: "I'd like to check Loc's fit for a role. What should I share?" },
    { label: 'Leave Loc a note', action: 'leave-note' }
  ];

  function isAiPortfolioSelfUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return false;
    const url = rawUrl.trim();
    if (!url) return false;
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      const isRootPortfolioHost =
        parsed.protocol === 'https:' &&
        (host === 'loc-phan.cloud.run' || host === 'loc-phan.com' || host === 'www.loc-phan.com');
      const isClassicPortfolioPath = /^\/portfolio(?:\/|$)/i.test(parsed.pathname);
      return isRootPortfolioHost && !isClassicPortfolioPath;
    } catch {
      return false;
    }
  }

  function getFeaturedProjectAction(card) {
    if (!card || typeof card !== 'object') return null;
    const title = typeof card.title === 'string' ? card.title.trim() : '';
    const url = typeof card.url === 'string' ? card.url.trim().toLowerCase() : '';

    if (url.startsWith('https://aurelian.cloud.run') || /\baurelian\b/i.test(title)) {
      return {
        id: 'aurelian',
        label: "Ask how it's built",
        prompt: 'How is Aurelian built?'
      };
    }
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
    if (url.startsWith('https://vitrine.cloud.run') || /\bvitrine\b/i.test(title)) {
      return {
        id: 'vitrine',
        label: "Ask how it's built",
        prompt: 'How is Vitrine built?'
      };
    }
    const isClassicPortfolioTitle = /\bclassic\s+portfolio\b/i.test(title);
    const isSmarketsTitle = /\bsmarkets\b/i.test(title);
    const isEmployerTitle = /\bgoogle\b/i.test(title) || isSmarketsTitle;
    const isAiPortfolioTitle =
      !isClassicPortfolioTitle &&
      (/portfolio-ai|interactive ai portfolio|\bai portfolio\b/i.test(title) ||
        (!isEmployerTitle && isAiPortfolioSelfUrl(url) && /\bportfolio\b/i.test(title)));
    if (isAiPortfolioTitle) {
      return {
        id: 'portfolio-ai',
        label: "Ask how it's built",
        prompt: 'How is portfolio-ai built?'
      };
    }
    if (!isClassicPortfolioTitle && !isSmarketsTitle) {
      if (
        /\bagentic\b/i.test(title) ||
        /\bSKILLs\b/.test(title) ||
        /\bskills\b.*\b(google|agent|partner|tool|help\s*center|author|system|workflow)\b|\b(google|agent|partner|tool|author|authored)\b.*\bskills\b/i.test(
          title
        )
      ) {
        return {
          id: 'google-agentic',
          label: "Ask how it's built",
          prompt: "Tell me about Loc's agentic design and SKILLs work at Google."
        };
      }
      if (
        /\btwo-tower\b|\bml\b.*\b(serving|recommendation|platform|pipeline)|\brecommendation\s+(?:engine|serving)\b|\bllm\s+(?:recommendation|query\s+extraction)\b|\bknn\b/i.test(
          title
        )
      ) {
        return {
          id: 'google-ml-serving',
          label: "Ask how it's built",
          prompt: "How does Loc's Two-Tower ML and LLM recommendation serving work?"
        };
      }
      if (
        /\bcase\s+management\b|\b(?:database|datastore|sql|schema)\b.*\bmigrations?\b|\bmigrations?\b.*\b(?:database|datastore|sql|schema|rpc)\b|\brpc\b.*\b(?:migrations?|access|apis?)\b|\bzero-downtime\b/i.test(
          title
        )
      ) {
        return {
          id: 'google-db-migration',
          label: "Ask how it's built",
          prompt: 'How did Loc lead the database and RPC migration at Google?'
        };
      }
      if (/\benterprise\s+(?:sales|support|platform|search|ai)\b|\badmin\s+api\b|\bbulk\s+import\b/i.test(title)) {
        return {
          id: 'google-enterprise',
          label: "Ask how it's built",
          prompt: "What did Loc build on Google's Enterprise Sales & Support Platform?"
        };
      }
    }
    return null;
  }

  function getAnsweredArchitectureProjectIds(context) {
    const answered = new Set();
    if (!context || typeof context !== 'object') return answered;
    const visual = typeof context.visual === 'string' ? context.visual.trim().toLowerCase() : '';
    if (visual === 'meta-architecture') {
      answered.add('portfolio-ai');
    } else if (visual === 'aurelian-architecture') {
      answered.add('aurelian');
    } else if (visual === 'meridian-architecture') {
      answered.add('meridian');
    } else if (visual === 'kanji-card-architecture') {
      answered.add('kanji-card');
    } else if (visual === 'vitrine-architecture') {
      answered.add('vitrine');
    } else if (visual === 'agentic-system') {
      answered.add('google-agentic');
    } else if (visual === 'ml-serving') {
      answered.add('google-ml-serving');
    }
    const prompt = typeof context.prompt === 'string' ? context.prompt.trim() : '';
    if (!prompt) return answered;
    if (
      /\bagentic\b/i.test(prompt) ||
      /\bSKILLs\b/.test(prompt) ||
      /\bskills\b.*\b(google|agent|partner|tool|help\s*center|author|system|workflow)\b|\b(google|agent|partner|tool|author|authored)\b.*\bskills\b/i.test(
        prompt
      )
    ) {
      answered.add('google-agentic');
    }
    if (/\btwo-tower\b|\bml\b.*\bserving\b|\brecommendation\s+(?:engine|serving)\b|\bknn\b/i.test(prompt)) {
      answered.add('google-ml-serving');
    }
    if (
      /\bcase\s+management\b|\b(?:database|datastore|sql|schema|rpc)\b.*\bmigrations?\b|\bmigrations?\b.*\b(?:database|datastore|sql|schema|rpc)\b/i.test(
        prompt
      )
    ) {
      answered.add('google-db-migration');
    }
    if (/\benterprise\s+sales\b|\benterprise\s+(?:support\s+)?platform\b/i.test(prompt)) {
      answered.add('google-enterprise');
    }
    const hasBuildIntent =
      /\b(how\s+(?:is|was|are|does|did)\b|built\b|build\b|architect(?:ure|ed)?\b|tech\s*stack\b|stack\b|under\s+the\s+hood\b|works?\b)/i.test(
        prompt
      );
    if (!hasBuildIntent) return answered;
    if (/\baurelian\b/i.test(prompt)) {
      answered.add('aurelian');
    }
    if (/\bmeridian\b|\bmeridianstock\b/i.test(prompt)) {
      answered.add('meridian');
    }
    if (/\bkanji\s*card\b|\bkanjicard\b/i.test(prompt)) {
      answered.add('kanji-card');
    }
    if (/\bvitrine\b/i.test(prompt)) {
      answered.add('vitrine');
    }
    if (
      /\bportfolio-ai\b|\binteractive\s+ai\s+portfolio\b|\bai\s+portfolio\b|\bthis\s+(?:ai\s+)?(?:portfolio|site|website|app)\b/i.test(
        prompt
      )
    ) {
      answered.add('portfolio-ai');
    }
    return answered;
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
      if (/turn limit/i.test(cleanServerError)) {
        return {
          kind: 'turn_limit',
          kicker: 'Chat limit reached',
          message: linkifyOwnerEmail(cleanServerError)
        };
      }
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

  function getTurnCapState(userTurnCount, maxTurns = MAX_USER_TURNS_PER_SESSION) {
    const used = Math.max(0, Math.floor(Number(userTurnCount) || 0));
    const max = Math.max(1, Math.floor(Number(maxTurns) || MAX_USER_TURNS_PER_SESSION));
    const remaining = Math.max(0, max - used);
    if (remaining === 0) {
      return {
        used,
        max,
        remaining: 0,
        status: 'reached',
        counterText: `${max}/${max}`,
        hintText: `${max}-turn chat complete — short threads keep replies fast & focused. Start a new chat anytime.`
      };
    }
    if (remaining <= TURN_WARNING_THRESHOLD) {
      const noun = remaining === 1 ? 'turn' : 'turns';
      return {
        used,
        max,
        remaining,
        status: remaining === 1 ? 'final' : 'warning',
        counterText: `${remaining} left`,
        hintText: `${remaining} ${noun} left in this chat · ${max}-turn threads keep replies fast & focused (New chat resets anytime).`
      };
    }
    return {
      used,
      max,
      remaining,
      status: 'normal',
      counterText: '',
      hintText: ''
    };
  }

  const VERIFIED_PROFILE_LINKS = [
    { label: 'Portfolio', value: 'https://loc-phan.com' },
    { label: 'Classic portfolio', value: 'https://loc-phan.com/portfolio/' },
    { label: 'Email', value: OWNER_EMAIL },
    { label: 'GitHub', value: 'https://github.com/locphan2207' },
    { label: 'LinkedIn', value: 'https://linkedin.com/in/tanloc-phan/' }
  ];

  function hasCompletedAssistantReply(messages) {
    if (!Array.isArray(messages)) return false;
    return messages.some(
      (m) => m && m.role === 'assistant' && typeof m.content === 'string' && m.content.trim().length > 0
    );
  }

  function normalizeBriefText(raw) {
    return String(raw || '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function buildRecruiterBrief(messages) {
    if (!Array.isArray(messages) || messages.length === 0) return '';
    const pairs = [];
    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];
      if (!msg || msg.role !== 'user') continue;
      const next = messages[i + 1];
      if (!next || next.role !== 'assistant') continue;
      const q = normalizeBriefText(msg.content).replace(/\s+/g, ' ');
      const a = normalizeBriefText(next.content);
      if (q && a) {
        pairs.push({ q, a });
        i += 1;
      }
    }
    if (pairs.length === 0) return '';

    const lines = ['# Loc Phan — Conversation Brief', '', '## Highlights'];
    pairs.forEach((pair, idx) => {
      const indentedAnswer = pair.a
        .split('\n')
        .map((line, lineIdx) => (lineIdx === 0 ? line : `   ${line}`))
        .join('\n');
      lines.push(`${idx + 1}. **Q:** ${pair.q}`);
      lines.push(`   **A:** ${indentedAnswer}`);
      if (idx < pairs.length - 1) lines.push('');
    });

    lines.push('', '## Verified Links');
    for (const link of VERIFIED_PROFILE_LINKS) {
      lines.push(`- ${link.label}: ${link.value}`);
    }

    return lines.join('\n');
  }

  async function copyTextToClipboard(text) {
    if (typeof text !== 'string' || !text) return false;
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to execCommand fallback below.
      }
    }

    if (
      typeof document === 'undefined' ||
      !document.body ||
      typeof document.createElement !== 'function' ||
      typeof document.execCommand !== 'function'
    ) {
      return false;
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    if (textarea.style) {
      textarea.style.position = 'fixed';
      textarea.style.top = '-9999px';
      textarea.style.left = '-9999px';
      textarea.style.opacity = '0';
    }
    document.body.appendChild(textarea);
    try {
      if (typeof textarea.focus === 'function') textarea.focus();
      if (typeof textarea.select === 'function') textarea.select();
      return Boolean(document.execCommand('copy'));
    } catch {
      return false;
    } finally {
      textarea.remove();
    }
  }

  function sanitizeNoteMessageClient(raw) {
    if (typeof raw !== 'string') return '';
    const cleaned = raw
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .replace(/\r\n?/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!cleaned) return '';
    return cleaned.slice(0, MAX_USER_MESSAGE_CHARS).trim();
  }

  function sanitizeNoteContactClient(raw) {
    if (typeof raw !== 'string') return '';
    return raw
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_NOTE_CONTACT_CHARS)
      .trim();
  }

  function detectCameoTopic(input) {
    if (!input || typeof input !== 'object') return null;
    const prompt = typeof input.prompt === 'string' ? input.prompt : '';
    const reply = typeof input.reply === 'string' ? input.reply : '';
    const visual = typeof input.visual === 'string' ? input.visual.trim().toLowerCase() : '';
    const cards = Array.isArray(input.cards) ? input.cards : [];

    const kanjiRe = /\bkanji\s*card\b|\bkanjicard\b|\bflashcards?\b|\bspaced\s+repetition\b/i;
    const meridianRe = /\bmeridian\b|\bmeridianstock\b|\bsignal\s*read\b|\boption\s*chain\b|\bmarket\s*terminal\b/i;
    const nodesRe = /\bgoogle\b|\bagentic\b|\bdistributed\s+(?:sql|systems?)\b|\bml\s+serving\b|\btwo-tower\b|\brpc\b|\bdatastore\b|\blive\s+migration\b|\bdual\s+writes?\b|\bbackend\b|\bprotocol\s+buffers?\b/i;

    // 1. Explicit visual cues from backend
    if (visual === 'google-system' || visual === 'ml-serving' || visual === 'agentic-system') {
      return 'nodes';
    }
    if (visual === 'meridian-architecture') {
      return 'wave';
    }
    if (visual === 'kanji-card-architecture') {
      return 'card';
    }

    // 2. Explicit user prompt topic intent
    if (kanjiRe.test(prompt)) return 'card';
    if (meridianRe.test(prompt)) return 'wave';
    if (nodesRe.test(prompt)) return 'nodes';

    // 3. Single-project featured cards (e.g., asking specifically about one project)
    let hasKanjiCard = false;
    let hasMeridianCard = false;
    for (const card of cards) {
      if (!card || typeof card !== 'object') continue;
      const title = typeof card.title === 'string' ? card.title : '';
      const url = typeof card.url === 'string' ? card.url.toLowerCase() : '';
      if (url.startsWith('https://kanjicard.app') || /\bkanji\s*card\b/i.test(title)) {
        hasKanjiCard = true;
      }
      if (url.startsWith('https://meridianstock.app') || /\bmeridian\b/i.test(title)) {
        hasMeridianCard = true;
      }
    }
    if (hasKanjiCard && !hasMeridianCard) return 'card';
    if (hasMeridianCard && !hasKanjiCard) return 'wave';

    // 4. Reply text cues (when the reply clearly focuses on one of the three domains)
    const replyKanji = kanjiRe.test(reply);
    const replyMeridian = meridianRe.test(reply);
    const replyNodes = nodesRe.test(reply);
    if (replyKanji && !replyMeridian) return 'card';
    if (replyMeridian && !replyKanji) return 'wave';
    if (replyNodes && !replyKanji && !replyMeridian) return 'nodes';

    return null;
  }

  const INSPECTOR_ALLOWED_EMOTIONS = new Set([
    'idle',
    'neutral',
    'excited',
    'sleepy',
    'love',
    'laughing',
    'crying',
    'surprised',
    'error'
  ]);
  const INSPECTOR_ALLOWED_SENTIMENTS = new Set(['positive', 'negative', 'neutral', 'mixed']);
  const INSPECTOR_ALLOWED_VISUALS = new Set([
    'google-system',
    'career-timeline',
    'agentic-system',
    'ml-serving',
    'aurelian-architecture',
    'meridian-architecture',
    'kanji-card-architecture',
    'vitrine-architecture',
    'meta-architecture'
  ]);
  const INSPECTOR_EMPTY_PAYLOAD_TEXT = 'Send a message to inspect the next structured turn.';

  function buildSanitizedTurnTelemetry(rawData, latencyMs) {
    if (!rawData || typeof rawData !== 'object') return null;

    const rawEmotion = typeof rawData.emotion === 'string' ? rawData.emotion.trim().toLowerCase() : 'idle';
    const emotion = INSPECTOR_ALLOWED_EMOTIONS.has(rawEmotion) ? rawEmotion : 'idle';

    const rawSentiment = typeof rawData.sentiment === 'string' ? rawData.sentiment.trim().toLowerCase() : '';
    const sentiment = rawSentiment && INSPECTOR_ALLOWED_SENTIMENTS.has(rawSentiment) ? rawSentiment : null;

    const rawVisual = typeof rawData.visual === 'string' ? rawData.visual.trim().toLowerCase() : '';
    const visual = rawVisual && INSPECTOR_ALLOWED_VISUALS.has(rawVisual) ? rawVisual : null;

    const cardsCount = Array.isArray(rawData.cards) ? rawData.cards.length : 0;
    const followUpsCount = Array.isArray(rawData.followUps)
      ? sanitizeFollowUpChips(rawData.followUps).length
      : 0;
    const safeLatency =
      typeof latencyMs === 'number' && Number.isFinite(latencyMs) && latencyMs >= 0
        ? Math.round(latencyMs)
        : 0;

    return {
      emotion,
      sentiment,
      visual,
      cardsCount,
      followUpsCount,
      latencyMs: safeLatency
    };
  }

  window.__portfolioClientHelpers = {
    MAX_USER_MESSAGE_CHARS,
    MAX_USER_TURNS_PER_SESSION,
    TURN_WARNING_THRESHOLD,
    MAX_NOTE_CONTACT_CHARS,
    MAX_FOLLOW_UPS,
    MAX_FOLLOW_UP_CHARS,
    DEFAULT_CHAT_TIMEOUT_MS,
    OWNER_EMAIL,
    VERIFIED_PROFILE_LINKS,
    INSPECTOR_EMPTY_PAYLOAD_TEXT,
    isAiPortfolioSelfUrl,
    getFeaturedProjectAction,
    getAnsweredArchitectureProjectIds,
    detectCameoTopic,
    buildSanitizedTurnTelemetry,
    sanitizeFollowUpChips,
    sanitizePrompt,
    sanitizeNoteMessageClient,
    sanitizeNoteContactClient,
    parseCharacterParam,
    parseUrlParams,
    buildNewChatUrl,
    linkifyOwnerEmail,
    classifyChatError,
    getTurnCapState,
    hasCompletedAssistantReply,
    buildRecruiterBrief,
    copyTextToClipboard
  };

  const canvas = document.getElementById('dotCanvas');
  const dotWindowEl = document.querySelector('.dot-window');
  const badgeEl = document.getElementById('statusBadge');
  const form = document.getElementById('chatForm');
  const input = document.getElementById('promptInput');
  const turnCounterEl = document.getElementById('turnCounter');
  const turnHintEl = document.getElementById('turnHint');
  const messagesWrapEl = document.getElementById('messagesWrap');
  const messagesEl = document.getElementById('messages');
  const sendBtn = document.getElementById('sendBtn');
  const newChatBtn = document.getElementById('newChatBtn');
  const copyBriefBtn = document.getElementById('copyBriefBtn');
  const copyBriefStatusEl = document.getElementById('copyBriefStatus');
  const soundToggleBtn = document.getElementById('soundToggleBtn');
  const inspectorToggleBtn = document.getElementById('inspectorToggleBtn');
  const inspectorDrawerEl = document.getElementById('inspectorDrawer');
  const inspectorCloseBtn = document.getElementById('inspectorCloseBtn');
  const inspFpsEl = document.getElementById('inspFps');
  const inspDotsEl = document.getElementById('inspDots');
  const inspStateEl = document.getElementById('inspState');
  const inspCharEl = document.getElementById('inspChar');
  const inspEmoEl = document.getElementById('inspEmo');
  const inspPayloadEl = document.getElementById('inspPayload');
  const chipsEl = document.getElementById('starterChips');
  const initialChipButtons = Array.from(document.querySelectorAll('#starterChips .chip'));
  const starterChips = initialChipButtons.length > 0
    ? initialChipButtons.map((chip) => {
        const action = chip.getAttribute('data-action');
        return {
          label: (chip.textContent || '').trim(),
          prompt: chip.getAttribute('data-q') || (chip.textContent || '').trim(),
          action: action || null
        };
      })
    : DEFAULT_STARTER_CHIPS;
  let currentChipButtons = [...initialChipButtons];
  let projectAskButtons = [];
  let visualActionButtons = [];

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
  const defaultInputPlaceholder =
    (typeof input.getAttribute === 'function' && input.getAttribute('placeholder')) ||
    'Ask about Loc’s work, side projects, or say hi…';
  let sentimentLabel = '';
  let sessionId = generateUuidV4();
  let sessionToken = undefined;
  let history = [];
  let busy = false;
  let turnLimitReached = false;
  let limitCardRendered = false;
  let typingBaseEmo = 'excited';
  let typingSessionCount = 0;
  let isTypingLocked = false;
  let idleResumeTimer = null;
  let chatSleepyTimer = null;

  function getCompletedUserTurns() {
    let count = 0;
    for (const msg of history) {
      if (msg && msg.role === 'user') count += 1;
    }
    return count;
  }

  function syncTurnCapUi(forceReached) {
    const used = forceReached ? MAX_USER_TURNS_PER_SESSION : getCompletedUserTurns();
    const cap = getTurnCapState(used, MAX_USER_TURNS_PER_SESSION);
    turnLimitReached = Boolean(forceReached || cap.status === 'reached');

    if (form && form.classList) {
      form.classList.toggle('is-limit-reached', turnLimitReached);
    }
    input.disabled = turnLimitReached;
    if (typeof input.setAttribute === 'function') {
      input.setAttribute(
        'placeholder',
        turnLimitReached ? TURN_LIMIT_PLACEHOLDER : defaultInputPlaceholder
      );
    }

    if (turnCounterEl) {
      const showCounter = cap.status !== 'normal';
      turnCounterEl.hidden = !showCounter;
      turnCounterEl.textContent = cap.counterText;
      if (turnCounterEl.classList) {
        turnCounterEl.classList.toggle('is-final', cap.status === 'final');
        turnCounterEl.classList.toggle('is-reached', cap.status === 'reached');
      }
      if (typeof turnCounterEl.setAttribute === 'function') {
        turnCounterEl.setAttribute('title', cap.hintText || '');
      }
    }

    if (turnHintEl) {
      const showHint = cap.status !== 'normal';
      turnHintEl.hidden = !showHint;
      turnHintEl.textContent = cap.hintText;
      if (turnHintEl.classList) {
        turnHintEl.classList.toggle('is-final', cap.status === 'final');
        turnHintEl.classList.toggle('is-reached', cap.status === 'reached');
      }
    }

    return cap;
  }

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
    sendBtn.disabled = nextBusy || turnLimitReached;
    input.disabled = turnLimitReached;
    for (const chip of currentChipButtons) {
      const action = typeof chip.getAttribute === 'function' ? chip.getAttribute('data-action') : null;
      const allowAtLimit = action === 'new-chat' || action === 'leave-note';
      chip.disabled = nextBusy || (turnLimitReached && !allowAtLimit);
    }
    for (const btn of projectAskButtons) {
      btn.disabled = nextBusy || turnLimitReached;
    }
    for (const btn of visualActionButtons) {
      btn.disabled = nextBusy || turnLimitReached;
    }
    if (nextBusy) {
      clearChatSleepyTimer();
    } else {
      scheduleChatSleepyTimer();
    }
  }

  let copyBriefResetTimer = null;

  function setCopyBriefLabel(text) {
    if (!copyBriefBtn) return;
    const labelEl =
      typeof copyBriefBtn.querySelector === 'function'
        ? copyBriefBtn.querySelector('.copy-brief-btn__label')
        : null;
    if (labelEl) {
      labelEl.textContent = text;
    } else {
      copyBriefBtn.textContent = text;
    }
  }

  function resetCopyBriefFeedback() {
    clearTimeout(copyBriefResetTimer);
    copyBriefResetTimer = null;
    if (copyBriefBtn) {
      copyBriefBtn.classList.remove('is-copied');
      copyBriefBtn.classList.remove('is-copy-error');
      setCopyBriefLabel('Copy brief');
    }
    if (copyBriefStatusEl) {
      copyBriefStatusEl.textContent = '';
    }
  }

  function syncCopyBriefVisibility() {
    if (!copyBriefBtn) return;
    const visible = hasCompletedAssistantReply(history);
    copyBriefBtn.hidden = !visible;
    if (!visible) {
      resetCopyBriefFeedback();
    }
  }

  const soundEngine =
    typeof window.createSoundEngine === 'function'
      ? window.createSoundEngine()
      : {
          isEnabled: () => false,
          setEnabled: () => false,
          toggle: () => false,
          unlock: () => false,
          playMorph: () => {},
          playTypingTick: () => {},
          playChipClick: () => {},
          playLakeDrop: () => {},
          playBeaconPulse: () => {},
          getState: () => ({ enabled: false, unlocked: false, hasContext: false })
        };
  window.__portfolioSoundEngine = soundEngine;

  function syncSoundToggleUi() {
    if (!soundToggleBtn) return;
    const enabled = Boolean(soundEngine.isEnabled());
    soundToggleBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    soundToggleBtn.setAttribute('aria-label', enabled ? 'Mute sound effects' : 'Enable sound effects');
    soundToggleBtn.classList.toggle('is-enabled', enabled);
  }

  if (soundToggleBtn) {
    soundToggleBtn.addEventListener('click', () => {
      soundEngine.toggle();
      syncSoundToggleUi();
    });
    syncSoundToggleUi();
  }

  let inspectorOpen = false;
  let inspectorPollTimer = null;
  let lastTurnTelemetry = null;
  let prevDotSnap = null;

  function deriveFallbackStateLabel(snap) {
    if (!snap) return '--';
    if (typeof snap.stateLabel === 'string' && snap.stateLabel) return snap.stateLabel;
    if (snap.thinking) return `Thinking: ${snap.thinkLabel || snap.thinkMode || 'active'}`;
    if (snap.cameo) return `Cameo: ${snap.cameo}`;
    if (snap.errorActive || snap.emotion === 'error') return 'ErrorRecovery';
    if (snap.isTyping) return 'CharacterTyping';
    if (snap.showingCharacter) return 'CharacterIdle';
    return 'FlyingWave';
  }

  function formatDotCount(count) {
    const n = typeof count === 'number' && Number.isFinite(count) ? count : 6600;
    return n.toLocaleString('en-US');
  }

  const composerZoneEl = document.querySelector('.composer-zone');

  function syncInspectorBounds() {
    if (!inspectorDrawerEl || !inspectorOpen || !dotWindowEl) return;
    if (typeof dotWindowEl.getBoundingClientRect !== 'function') return;
    if (typeof window.innerHeight !== 'number' || window.innerHeight <= 0) return;
    const dotRect = dotWindowEl.getBoundingClientRect();
    const isNarrow = typeof window.innerWidth === 'number' && window.innerWidth <= 680;

    if (isNarrow && composerZoneEl && typeof composerZoneEl.getBoundingClientRect === 'function') {
      const compRect = composerZoneEl.getBoundingClientRect();
      const bottomOffset = Math.max(12, Math.ceil(window.innerHeight - compRect.top + 8));
      const availableBetween = Math.floor(compRect.top - dotRect.bottom - 16);
      if (inspectorDrawerEl.style) {
        inspectorDrawerEl.style.bottom = `${bottomOffset}px`;
        if (availableBetween > 40) {
          inspectorDrawerEl.style.maxHeight = `${Math.min(365, availableBetween)}px`;
        }
      }
      return;
    }

    if (inspectorDrawerEl.style) {
      inspectorDrawerEl.style.bottom = '';
    }
    const availableBelow = Math.floor(window.innerHeight - dotRect.bottom - 26);
    if (availableBelow >= 140) {
      const clamped = Math.min(400, availableBelow);
      if (inspectorDrawerEl.style) {
        inspectorDrawerEl.style.maxHeight = `${clamped}px`;
      }
    }
  }

  function renderInspectorTelemetry(snapArg) {
    if (!inspectorOpen || !inspectorDrawerEl) return;
    const snap = snapArg || (engine && typeof engine.getSnapshot === 'function' ? engine.getSnapshot() : null);
    if (snap) {
      if (inspFpsEl) {
        const fpsVal = typeof snap.fps === 'number' && snap.fps > 0 ? `${snap.fps} fps` : (engine.reduceMotion ? 'reduced' : '--');
        inspFpsEl.textContent = fpsVal;
      }
      if (inspDotsEl) {
        inspDotsEl.textContent = formatDotCount(snap.dotCount);
      }
      if (inspStateEl) {
        inspStateEl.textContent = deriveFallbackStateLabel(snap);
      }
      if (inspCharEl) {
        inspCharEl.textContent = snap.character || '--';
      }
      if (inspEmoEl) {
        inspEmoEl.textContent = snap.emotion || 'idle';
      }
    }
    if (inspPayloadEl) {
      inspPayloadEl.textContent = lastTurnTelemetry
        ? JSON.stringify(lastTurnTelemetry, null, 2)
        : INSPECTOR_EMPTY_PAYLOAD_TEXT;
    }
    syncInspectorBounds();
  }

  function setInspectorOpen(nextOpen) {
    if (!inspectorDrawerEl || !inspectorToggleBtn) return;
    const open = Boolean(nextOpen);
    inspectorOpen = open;
    inspectorDrawerEl.hidden = !open;
    inspectorToggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    inspectorToggleBtn.classList.toggle('is-active', open);
    if (document.body && document.body.classList) {
      document.body.classList.toggle('inspector-open', open);
    }

    if (inspectorPollTimer !== null) {
      clearInterval(inspectorPollTimer);
      inspectorPollTimer = null;
    }

    if (open) {
      renderInspectorTelemetry();
      inspectorPollTimer = setInterval(() => {
        if (!inspectorOpen) {
          clearInterval(inspectorPollTimer);
          inspectorPollTimer = null;
          return;
        }
        renderInspectorTelemetry();
      }, 250);
    }
  }

  if (inspectorToggleBtn && inspectorDrawerEl) {
    inspectorDrawerEl.hidden = true;
    inspectorToggleBtn.setAttribute('aria-expanded', 'false');
    inspectorToggleBtn.addEventListener('click', () => {
      soundEngine.playChipClick();
      setInspectorOpen(!inspectorOpen);
    });
  }
  if (inspectorCloseBtn) {
    inspectorCloseBtn.addEventListener('click', () => {
      soundEngine.playChipClick();
      setInspectorOpen(false);
    });
  }
  window.addEventListener('resize', () => {
    if (inspectorOpen) syncInspectorBounds();
  }, { passive: true });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && inspectorOpen) {
      setInspectorOpen(false);
      if (inspectorToggleBtn && typeof inspectorToggleBtn.focus === 'function') {
        inspectorToggleBtn.focus();
      }
    }
  });

  function syncChrome(snap) {
    document.body.className =
      `emo-${snap.emotion}` +
      (snap.thinking ? ' is-thinking' : '') +
      (snap.isChatting ? ' is-chatting' : '') +
      (inspectorOpen ? ' inspector-open' : '');
    document.body.dataset.showingCharacter = String(Boolean(snap.showingCharacter));
    if (snap.character) {
      document.body.dataset.character = snap.character;
    }

    if (prevDotSnap) {
      if (!prevDotSnap.thinking && snap.thinking) {
        soundEngine.playMorph('to-thinking');
      } else if (prevDotSnap.thinking && !snap.thinking) {
        soundEngine.playMorph('to-character');
      } else if (!prevDotSnap.cameo && snap.cameo) {
        soundEngine.playMorph('cameo');
      } else if (!prevDotSnap.errorActive && snap.errorActive) {
        soundEngine.playMorph('error');
      } else if (
        !snap.thinking &&
        !prevDotSnap.thinking &&
        prevDotSnap.showingCharacter !== snap.showingCharacter
      ) {
        soundEngine.playMorph(snap.showingCharacter ? 'to-character' : 'to-wave');
      }
    }
    prevDotSnap = {
      thinking: Boolean(snap.thinking),
      showingCharacter: Boolean(snap.showingCharacter),
      cameo: snap.cameo || null,
      errorActive: Boolean(snap.errorActive)
    };

    if (inspectorOpen) {
      renderInspectorTelemetry(snap);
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

  function handleDotInteraction(evt) {
    if (!evt || typeof evt !== 'object') return;
    if (evt.kind === 'lake') {
      soundEngine.playLakeDrop(evt.u, evt.v);
    } else if (evt.kind === 'beacon') {
      soundEngine.playBeaconPulse(evt.u, evt.v);
    }
  }

  const initialParams = parseUrlParams(window.location ? window.location.search : '');

  const engine = window.createUnifiedDotEngine(canvas, {
    onStateChange: syncChrome,
    onInteraction: handleDotInteraction,
    dotWindowEl,
    initialCharacter: initialParams.char
  });
  window.__portfolioDotEngine = engine;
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

  function renderInlineCards(cards, context) {
    if (!Array.isArray(cards) || cards.length === 0) return null;
    const answeredProjectIds = getAnsweredArchitectureProjectIds(context);
    const grid = document.createElement('div');
    grid.className = 'inline-cards';

    for (const card of cards) {
      const rawUrl = typeof card.url === 'string' ? card.url.trim() : '';
      const projectAction = getFeaturedProjectAction(card);
      const isSelfPortfolioCard = Boolean(projectAction && projectAction.id === 'portfolio-ai');
      const isAlreadyAnswered = Boolean(projectAction && answeredProjectIds.has(projectAction.id));

      // Avoid repeating a self-referential portfolio-ai card right below an answer
      // that already explained how portfolio-ai is built.
      if (isSelfPortfolioCard && isAlreadyAnswered) {
        continue;
      }

      const effectiveAction = isAlreadyAnswered ? null : projectAction;
      const isProjectCard = Boolean(effectiveAction);
      const hasExternalUrl = rawUrl.length > 0 && !isAiPortfolioSelfUrl(rawUrl);
      const el = document.createElement(hasExternalUrl && !isProjectCard ? 'a' : 'div');
      el.className = isProjectCard ? 'icard icard--project' : 'icard';
      if (isProjectCard && effectiveAction) {
        el.dataset.project = effectiveAction.id;
      } else if (hasExternalUrl) {
        el.href = rawUrl;
        if (rawUrl.startsWith('https://')) {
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

      if (isProjectCard && effectiveAction) {
        const actions = document.createElement('div');
        actions.className = 'icard__actions';

        const askBtn = document.createElement('button');
        askBtn.type = 'button';
        askBtn.className = 'icard__ask-btn';
        askBtn.dataset.prompt = effectiveAction.prompt;
        askBtn.setAttribute('data-prompt', effectiveAction.prompt);
        askBtn.setAttribute('aria-label', effectiveAction.prompt);
        askBtn.textContent = effectiveAction.label;
        askBtn.disabled = busy;
        askBtn.addEventListener('click', () => {
          soundEngine.playChipClick();
          void sendPrompt(effectiveAction.prompt);
        });
        projectAskButtons.push(askBtn);
        actions.appendChild(askBtn);

        if (hasExternalUrl) {
          const extLink = document.createElement('a');
          extLink.className = 'icard__link';
          extLink.href = rawUrl;
          if (rawUrl.startsWith('https://')) {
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

    return grid.children.length > 0 ? grid : null;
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

  const CAREER_TIMELINE_SPEC = {
    visualId: 'career-timeline',
    extraClass: 'sysmap--stacked sysmap--timeline',
    kicker: 'CAREER · TIMELINE',
    meta: '2018–present',
    tablistLabel: 'Career timeline milestones',
    svgAriaLabel:
      'Interactive career timeline of Loc Phan across two companies: Smarkets (2018 to 2020) and continuous tenure at Google (2020 to present, Software Engineer L4), containing Google Core Engineering Foundations (2020 to present) and major Google projects Customer Support Case Management (2022 to Early 2025) and Enterprise AI (2025 to present).',
    viewBox: '0 0 660 228',
    groups: [
      {
        id: 'google',
        x: 196,
        y: 8,
        w: 452,
        h: 178,
        rx: 13,
        label: 'GOOGLE · 2020–PRESENT · SWE (L4)',
        sectionLabel: { text: 'MAJOR PROJECTS INSIDE GOOGLE', x: 422, y: 98 },
        layers: ['all', 'foundations', 'case-mgmt', 'enterprise']
      }
    ],
    layers: [
      {
        id: 'all',
        label: 'All',
        nodes: ['smarkets', 'foundations', 'case-mgmt', 'enterprise'],
        edges: ['smarkets-google', 'projects-flow', 'seg-1', 'seg-2', 'seg-3', 'seg-now'],
        title: 'Career progression (2018–present).',
        desc: 'Two companies — Smarkets (2018–2020) and continuous L4 tenure at Google (2020–present), including major Google projects in Case Management and Enterprise AI.'
      },
      {
        id: 'smarkets',
        label: '2018 Smarkets',
        nodes: ['smarkets'],
        edges: ['smarkets-google', 'seg-1'],
        title: 'Smarkets (May 2018–Feb 2020).',
        desc: 'Software Engineer building a cross-platform React Native app from early stages to App Store launch (0 to 9,000 users), Redux Saga live-odds WebSocket flows, Flask/React geofencing, and Django/Redis social APIs.',
        followUp: {
          label: 'Ask about Smarkets',
          prompt: 'What did Loc build at Smarkets?'
        }
      },
      {
        id: 'foundations',
        label: 'Google · Core',
        nodes: ['foundations'],
        edges: ['smarkets-google', 'seg-2', 'seg-3', 'seg-now'],
        title: 'Google · Core Foundations (2020–present).',
        desc: 'Continuous L4 tenure at Google spanning Angular and AngularDart web apps, ground-up large-scale datastore design, zero-downtime live schema migrations, versioned Protocol Buffer RPC APIs, Python ML pipelines, and 3 a.m. on-call reliability.',
        followUp: {
          label: 'Ask about Google systems',
          prompt: 'What does Loc build at Google?'
        }
      },
      {
        id: 'case-mgmt',
        label: 'Google · Case Mgmt',
        nodes: ['case-mgmt'],
        edges: ['projects-flow', 'seg-2'],
        mig: true,
        title: 'Google · Customer Support Case Management (2022–Early 2025).',
        desc: 'Major project inside Google: owned a multi-year database and typed RPC access migration across 10+ teams (~100 engineers), automated on-call config generation, migrated 4 production ML models via dark launches and A/B tests, and led Dart null-safety to 100%.',
        followUp: {
          label: 'Ask about the DB migration',
          prompt: 'How did Loc lead the database and RPC migration at Google?'
        }
      },
      {
        id: 'enterprise',
        label: 'Google · Enterprise AI',
        nodes: ['enterprise'],
        edges: ['projects-flow', 'seg-3', 'seg-now'],
        title: 'Google · Enterprise Sales & Support Platform (2025–present).',
        desc: 'Major project inside Google: building an externally customer-facing agentic system reaching millions of customers, authoring partner-tool SKILLs, and shipping end-to-end Two-Tower ML + LLM recommendation serving, A/B experimentation, and Admin bulk import APIs.',
        followUps: [
          {
            label: 'Ask about Agentic & SKILLs',
            prompt: "Tell me about Loc's agentic design and SKILLs work at Google."
          },
          {
            label: 'Ask about Two-Tower ML',
            prompt: "How does Loc's Two-Tower ML and LLM recommendation serving work?"
          }
        ]
      }
    ],
    edges: [
      { id: 'smarkets-google', d: 'M156 97 H196', label: '2020', lx: 176, ly: 88, anchor: 'middle' },
      { id: 'projects-flow', d: 'M410 141 H434' },
      { id: 'seg-1', d: 'M84 206 H212' },
      { id: 'seg-2', d: 'M212 206 H309' },
      { id: 'seg-3', d: 'M309 206 H535' },
      { id: 'seg-now', d: 'M535 206 H636', dash: true }
    ],
    nodes: [
      {
        id: 'smarkets',
        x: 12,
        y: 57,
        w: 144,
        h: 80,
        tag: '2018–2020',
        label: 'Smarkets',
        sub: 'React Native · APIs',
        dotY: 206,
        dotLabel: '2018',
        layerId: 'smarkets'
      },
      {
        id: 'foundations',
        x: 208,
        y: 36,
        w: 428,
        h: 48,
        layout: 'banner',
        tag: '2020–present · ONGOING',
        label: 'Core Foundations',
        sub: 'Angular · SQL · RPC · ML',
        dotX: 212,
        stemFromY: 186,
        dotY: 206,
        dotLabel: '2020',
        layerId: 'foundations'
      },
      {
        id: 'case-mgmt',
        x: 208,
        y: 106,
        w: 202,
        h: 70,
        tag: '2022–Early 2025',
        label: 'Case Management',
        sub: 'DB Migration · RPC · ML',
        dotY: 206,
        dotLabel: '2022',
        layerId: 'case-mgmt'
      },
      {
        id: 'enterprise',
        x: 434,
        y: 106,
        w: 202,
        h: 70,
        tag: '2025–present',
        label: 'Enterprise AI',
        sub: 'Agentic · Two-Tower · LLM',
        dotY: 206,
        dotLabel: '2025',
        layerId: 'enterprise'
      }
    ]
  };

  const AGENTIC_SYSTEM_SPEC = {
    visualId: 'agentic-system',
    extraClass: 'sysmap--stacked sysmap--agentic',
    kicker: 'GOOGLE · AGENTIC SYSTEM & SKILLS',
    meta: 'Q4 2026–present',
    tablistLabel: 'Agentic system and SKILLs components',
    svgAriaLabel:
      'Interactive architecture diagram of Loc’s customer-facing agentic system at Google: an external Customer Query enters the Agentic Orchestrator and Authored SKILLs, which gather live information and data from Partner-Team Tools and fetch Help Center Articles to synthesize the answer users need.',
    viewBox: '0 0 660 242',
    layers: [
      {
        id: 'all',
        label: 'All',
        nodes: ['customer', 'skills', 'partner-tools', 'help-center', 'answer'],
        edges: ['customer-skills', 'skills-tools', 'skills-docs', 'skills-answer'],
        title: 'Customer-facing agentic system & SKILLs.',
        desc: 'Click any component to trace how authored SKILLs gather live partner-team tool data and fetch help center articles to synthesize answers for millions of customers.'
      },
      {
        id: 'customer',
        label: '01 Query',
        nodes: ['customer'],
        edges: ['customer-skills'],
        title: 'External Customer Query.',
        desc: 'Externally customer-facing agentic system on Google’s Enterprise Sales & Support Platform, reaching millions of customers.'
      },
      {
        id: 'skills',
        label: '02 SKILLs',
        nodes: ['customer', 'skills'],
        edges: ['customer-skills', 'skills-tools', 'skills-docs'],
        title: 'Agentic Orchestrator & Authored SKILLs.',
        desc: 'Authoring SKILLs that coordinate retrieval and tool execution across partner-team data sources and help center documentation.'
      },
      {
        id: 'partner-tools',
        label: '03 Partner Tools',
        nodes: ['skills', 'partner-tools'],
        edges: ['skills-tools'],
        title: 'Partner-Team Tools.',
        desc: 'Authored SKILLs gather live information and data from partner-team tools so customer answers reflect up-to-date context.'
      },
      {
        id: 'help-center',
        label: '04 Help Center',
        nodes: ['skills', 'help-center'],
        edges: ['skills-docs'],
        title: 'Help Center Articles.',
        desc: 'Authored SKILLs fetch relevant help center documentation alongside live tool data to ground each response.'
      },
      {
        id: 'answer',
        label: '05 Synthesis',
        nodes: ['skills', 'partner-tools', 'help-center', 'answer'],
        edges: ['skills-tools', 'skills-docs', 'skills-answer'],
        mig: true,
        title: 'Synthesized Answer.',
        desc: 'Combines live partner-team tool data and fetched help center articles through authored SKILLs to deliver the answer users need.'
      }
    ],
    edges: [
      { id: 'customer-skills', d: 'M192 56 H230', label: 'query', lx: 211, ly: 46, anchor: 'middle' },
      { id: 'skills-tools', d: 'M296 90 C296 122 179 118 179 152', label: 'tool data', lx: 214, ly: 120, anchor: 'end' },
      { id: 'skills-docs', d: 'M364 90 C364 122 481 118 481 152', label: 'help articles', lx: 446, ly: 120, anchor: 'start' },
      { id: 'skills-answer', d: 'M430 56 H468', label: 'reply', lx: 449, ly: 46, anchor: 'middle' }
    ],
    nodes: [
      { id: 'customer', x: 14, y: 22, w: 178, h: 68, tag: '01 ENTRY', label: 'Customer Query', sub: 'millions of customers', layerId: 'customer' },
      { id: 'skills', x: 230, y: 22, w: 200, h: 68, tag: '02 AGENTIC', label: 'Agentic SKILLs', sub: 'orchestrate & synthesize', layerId: 'skills' },
      { id: 'answer', x: 468, y: 22, w: 178, h: 68, tag: '05 OUTPUT', label: 'Synthesized Answer', sub: 'what users need', layerId: 'answer' },
      { id: 'partner-tools', x: 56, y: 152, w: 246, h: 68, tag: '03 LIVE DATA', label: 'Partner-Team Tools', sub: 'live info & data', layerId: 'partner-tools' },
      { id: 'help-center', x: 358, y: 152, w: 246, h: 68, tag: '04 DOCS', label: 'Help Center Articles', sub: 'support documentation', layerId: 'help-center' }
    ]
  };

  const ML_SERVING_SPEC = {
    visualId: 'ml-serving',
    extraClass: 'sysmap--stacked sysmap--ml',
    kicker: 'GOOGLE · ML RECOMMENDATION SERVING',
    meta: 'Two-Tower + KNN live serving',
    tablistLabel: 'ML serving pipeline stages',
    svgAriaLabel:
      'Interactive end-to-end ML serving pipeline: Unstructured Query flows into LLM Query Extraction and Semantic Search, then Two-Tower Item Embeddings and Live Multi-Service Feature Fetching, then KNN Ranking, and finally Staged Percentage Rollouts, Telemetry, and A/B Experimentation.',
    viewBox: '0 0 660 254',
    layers: [
      {
        id: 'all',
        label: 'All',
        nodes: ['query', 'llm', 'twotower', 'knn', 'rollout'],
        edges: ['query-llm', 'llm-twotower', 'twotower-knn', 'knn-rollout', 'rollout-feedback'],
        title: 'End-to-end ML & LLM recommendation serving.',
        desc: 'Click any stage to inspect how unstructured customer communications move through LLM query extraction, Two-Tower embeddings, KNN ranking, and staged A/B rollouts.'
      },
      {
        id: 'query',
        label: '01 Query',
        nodes: ['query'],
        edges: ['query-llm'],
        title: 'Unstructured Query.',
        desc: 'Unstructured customer communications enter the live serving path under strict latency budgets to surface relevant recommendations and search results.'
      },
      {
        id: 'llm',
        label: '02 LLM Extract',
        nodes: ['query', 'llm'],
        edges: ['query-llm', 'llm-twotower'],
        title: 'LLM Query Extraction & Semantic Search.',
        desc: 'Runs LLM query extraction and semantic search over unstructured customer communications so downstream retrieval operates on clean signals.'
      },
      {
        id: 'twotower',
        label: '03 Two-Tower',
        nodes: ['llm', 'twotower'],
        edges: ['llm-twotower', 'twotower-knn'],
        title: 'Two-Tower Item Embeddings & Live Feature Fetching.',
        desc: 'Pairs real-time query serving with item embeddings and live multi-service feature fetching to prepare candidate vectors for scoring.'
      },
      {
        id: 'knn',
        label: '04 KNN Rank',
        nodes: ['twotower', 'knn'],
        edges: ['twotower-knn', 'knn-rollout'],
        title: 'KNN Ranking.',
        desc: 'K-nearest-neighbor (KNN) ranking scores and orders candidate recommendations in real time for enterprise search UX and recommendation cards.'
      },
      {
        id: 'rollout',
        label: '05 Rollout & A/B',
        nodes: ['knn', 'rollout'],
        edges: ['knn-rollout', 'rollout-feedback'],
        mig: true,
        title: 'Staged Rollouts, Telemetry & A/B Experimentation.',
        desc: 'Telemetry pipelines, dark launches, staged percentage rollouts, and structured A/B experimentation evaluate model updates before launch — shipped on time with zero production incidents.'
      }
    ],
    edges: [
      { id: 'query-llm', d: 'M202 58 H236', label: 'extract', lx: 219, ly: 16, anchor: 'middle' },
      { id: 'llm-twotower', d: 'M424 58 H458', label: 'semantic', lx: 441, ly: 16, anchor: 'middle' },
      { id: 'twotower-knn', d: 'M551 90 C551 122 230 112 230 144', label: 'embed + fetch', lx: 392, ly: 108, anchor: 'middle' },
      { id: 'knn-rollout', d: 'M330 176 H384', label: 'ranked', lx: 357, ly: 168, anchor: 'middle' },
      { id: 'rollout-feedback', d: 'M510 208 C510 232 470 232 280 232 C100 232 64 232 64 176 V90', dash: true, label: 'telemetry & A/B feedback', lx: 280, ly: 247, anchor: 'middle' }
    ],
    nodes: [
      { id: 'query', x: 16, y: 26, w: 186, h: 64, tag: '01', label: 'Unstructured Query', sub: 'customer comms', layerId: 'query' },
      { id: 'llm', x: 236, y: 26, w: 188, h: 64, tag: '02', label: 'LLM Extraction', sub: 'semantic search', layerId: 'llm' },
      { id: 'twotower', x: 458, y: 26, w: 186, h: 64, tag: '03', label: 'Two-Tower & Features', sub: 'embeddings + live fetch', layerId: 'twotower' },
      { id: 'knn', x: 130, y: 144, w: 200, h: 64, tag: '04', label: 'KNN Ranking', sub: 'real-time scoring', layerId: 'knn' },
      { id: 'rollout', x: 384, y: 144, w: 252, h: 64, tag: '05', label: 'Rollouts, Telemetry & A/B', sub: 'staged % launch', layerId: 'rollout' }
    ]
  };

  const AURELIAN_ARCH_SPEC = {
    visualId: 'aurelian-architecture',
    extraClass: 'sysmap--stacked sysmap--aurelian',
    kicker: 'AURELIAN · ARCHITECTURE',
    meta: 'aurelian.cloud.run',
    tablistLabel: 'Aurelian architecture layers',
    svgAriaLabel:
      'Interactive architecture diagram of Aurelian: a React 19 and Google Maps web app connects to a Node.js server on Cloud Run backed by Firebase Auth and Cloud Firestore, populated by a Python Cloud Run Job grading pipeline that fuses RentCast listings and sold comps with cached public geospatial and market feeds in Google Cloud Storage.',
    viewBox: '0 0 660 236',
    layers: [
      {
        id: 'all',
        label: 'All',
        nodes: ['web', 'server', 'job', 'data'],
        edges: ['web-server', 'job-server', 'data-job', 'data-server'],
        title: 'How Aurelian is built.',
        desc: 'Click any layer to inspect the React 19 + Google Maps frontend, Node.js Cloud Run web server & Firestore rules, Python Cloud Run Job grading pipeline, and cached public geospatial/market feeds.'
      },
      {
        id: 'web',
        label: '01 React + Maps',
        nodes: ['web'],
        edges: ['web-server'],
        title: 'React 19, TypeScript & Google Maps UI.',
        desc: 'Built with React 19, TypeScript, Vite, and @vis.gl/react-google-maps — offering swipe, list, interactive map, 7 self-explaining check cards, safety-cap banners, rate toggle, and side-by-side comparison.'
      },
      {
        id: 'server',
        label: '02 Cloud Run Web',
        nodes: ['web', 'server'],
        edges: ['web-server', 'job-server', 'data-server'],
        title: 'Node.js Server, Firestore & Auth (aurelian-web).',
        desc: 'web/server.mjs on Google Cloud Run serves the SPA, map overlays, Places autocomplete, and auth-protected refresh triggers — backed by Firebase Auth (Google Sign-In) and Cloud Firestore (public read-only grades/listings, backend-only sold_comps, owner-only saved/skipped).'
      },
      {
        id: 'job',
        label: '03 Python Grader',
        nodes: ['job', 'data'],
        edges: ['data-job', 'job-server'],
        mig: true,
        title: 'Causal Comp Model & 7-Check Pipeline (aurelian-refresh).',
        desc: 'Python Cloud Run Job (grader.py, tools/run_job.py with shapely, pyarrow, pandas, numpy) runs a strictly causal Cauchy-kernel comp model with Tukey-biweight trimming — backtested on 8,328 OC sales (~8.9% median miss) and grading 2,600+ active listings across 47 cities.'
      },
      {
        id: 'data',
        label: '04 Public Data',
        nodes: ['data', 'job'],
        edges: ['data-job', 'data-server'],
        title: 'Cached Geospatial & Market Feeds (GCS).',
        desc: 'Fuses RentCast listings and sold comps with cached public datasets in Google Cloud Storage: Zillow ZIP indices, FEMA flood zones, CA quake/tsunami/oil-well maps, Overture Maps roads & footprints, Census tracts, CDE school ratings, Freddie Mac rates, and HUD FY2026 SAFMR rents.'
      }
    ],
    edges: [
      { id: 'web-server', d: 'M284 60 H376', label: 'API + Auth', lx: 330, ly: 50, anchor: 'middle' },
      { id: 'job-server', d: 'M509 146 V96', label: 'Firestore grades', lx: 517, ly: 125 },
      { id: 'data-job', d: 'M284 182 H376', label: 'spatial fusion', lx: 330, ly: 172, anchor: 'middle' },
      { id: 'data-server', d: 'M284 162 C332 132 354 102 376 80', dash: true, label: 'map overlays', lx: 326, ly: 112, anchor: 'end' }
    ],
    nodes: [
      { id: 'web', x: 18, y: 24, w: 266, h: 72, tag: '01 FRONTEND', label: 'React 19 & Google Maps', sub: 'Swipe · map · 7-check compare', layerId: 'web' },
      { id: 'server', x: 376, y: 24, w: 266, h: 72, tag: '02 CLOUD RUN WEB', label: 'Node.js Server & Firestore', sub: 'aurelian-web · Firebase Auth', layerId: 'server' },
      { id: 'data', x: 18, y: 146, w: 266, h: 72, tag: '04 PUBLIC DATA + GCS', label: 'Geospatial & Market Feeds', sub: 'FEMA · Overture · HUD · CDE', layerId: 'data' },
      { id: 'job', x: 376, y: 146, w: 266, h: 72, tag: '03 PYTHON GRADER', label: 'Causal Comp & 7-Check Job', sub: 'aurelian-refresh · 8,328 backtest', layerId: 'job' }
    ]
  };

  const MERIDIAN_ARCH_SPEC = {
    visualId: 'meridian-architecture',
    extraClass: 'sysmap--stacked sysmap--meridian',
    kicker: 'MERIDIAN · ARCHITECTURE',
    meta: 'meridianstock.app',
    tablistLabel: 'Meridian architecture layers',
    svgAriaLabel:
      'Interactive architecture diagram of Meridian: a SvelteKit SPA with hand-rolled SVG charts calls thin server API routes that normalize and cache public market data, pairs with pure Vitest-tested Signal Read domain logic, and supports optional Identity Platform and Cloud Firestore accounts and watchlists.',
    viewBox: '0 0 660 236',
    layers: [
      {
        id: 'all',
        label: 'All',
        nodes: ['spa', 'api', 'domain', 'accounts'],
        edges: ['spa-api', 'spa-domain', 'api-domain', 'api-accounts'],
        title: 'How Meridian is built.',
        desc: 'Click any layer to inspect the SvelteKit SPA and hand-rolled SVG UI, thin public-data server API routes, pure Signal Read domain logic, and optional accounts.'
      },
      {
        id: 'spa',
        label: '01 SvelteKit UI',
        nodes: ['spa'],
        edges: ['spa-api', 'spa-domain'],
        title: 'SvelteKit SPA & Hand-Rolled SVG UI.',
        desc: 'Built with SvelteKit (Svelte 5 runes), TypeScript, and Vite on adapter-node — rendering live quotes, option chain, market map, screener, and macro views with hand-rolled SVG over CSS tokens.'
      },
      {
        id: 'api',
        label: '02 API Routes',
        nodes: ['spa', 'api'],
        edges: ['spa-api', 'api-domain', 'api-accounts'],
        title: 'Thin Server API Routes (src/routes/api/).',
        desc: 'Fetches, normalizes, caches, and composes real public market data from Nasdaq, SEC EDGAR XBRL, State Street, Federal Reserve, US Treasury, CNN, Stocktwits, GDELT, and Wikidata/Wikipedia — no simulated figures or user API keys required.'
      },
      {
        id: 'domain',
        label: '03 Signal Read',
        nodes: ['spa', 'domain'],
        edges: ['spa-domain', 'api-domain'],
        mig: true,
        title: 'Pure Domain Logic (src/lib/domain/).',
        desc: 'Free of Svelte imports and unit-tested with Vitest; reduces 11 independent per-symbol checks into one plain-English Signal Read stance and conviction count, showing missing upstream values as an em dash (never zero).'
      },
      {
        id: 'accounts',
        label: '04 Watchlists',
        nodes: ['api', 'accounts'],
        edges: ['api-accounts'],
        title: 'Optional Accounts & Watchlists.',
        desc: 'Optional user accounts and personal watchlists run on Identity Platform and Cloud Firestore.'
      }
    ],
    edges: [
      { id: 'spa-api', d: 'M284 60 H376', label: 'API routes', lx: 330, ly: 50, anchor: 'middle' },
      { id: 'spa-domain', d: 'M151 96 V146', label: 'Signal Read', lx: 159, ly: 125 },
      { id: 'api-domain', d: 'M376 80 C354 142 332 182 284 182', dash: true, label: 'public feeds', lx: 334, ly: 122, anchor: 'end' },
      { id: 'api-accounts', d: 'M509 96 V146', label: 'watchlists', lx: 517, ly: 125 }
    ],
    nodes: [
      { id: 'spa', x: 18, y: 24, w: 266, h: 72, tag: '01 FRONTEND', label: 'SvelteKit SPA & SVG UI', sub: 'Svelte 5 runes · adapter-node', layerId: 'spa' },
      { id: 'api', x: 376, y: 24, w: 266, h: 72, tag: '02 SERVER ROUTES', label: 'Thin Server API Routes', sub: 'src/routes/api · public feeds', layerId: 'api' },
      { id: 'domain', x: 18, y: 146, w: 266, h: 72, tag: '03 DOMAIN LOGIC', label: 'Pure Domain & Signal Read', sub: '11 checks · Vitest · em dash', layerId: 'domain' },
      { id: 'accounts', x: 376, y: 146, w: 266, h: 72, tag: '04 OPTIONAL AUTH', label: 'Accounts & Watchlists', sub: 'Identity Platform · Firestore', layerId: 'accounts' }
    ]
  };

  const KANJI_CARD_ARCH_SPEC = {
    visualId: 'kanji-card-architecture',
    extraClass: 'sysmap--stacked sysmap--kanji',
    kicker: 'KANJI CARD · ARCHITECTURE',
    meta: 'kanjicard.app',
    tablistLabel: 'Kanji Card architecture stages',
    svgAriaLabel:
      'Interactive architecture diagram of Kanji Card: Open Datasets feed an offline deterministic Python pipeline that compiles 2,524 kanji and 263 kana slots into 24 on-demand JS deck files loaded by a zero-build vanilla JS and CSS 3D static web app on GitHub Pages behind Cloudflare DNS.',
    viewBox: '0 0 660 236',
    layers: [
      {
        id: 'all',
        label: 'All',
        nodes: ['datasets', 'pipeline', 'decks', 'webapp'],
        edges: ['datasets-pipeline', 'pipeline-decks', 'decks-webapp'],
        title: 'How Kanji Card is built.',
        desc: 'Click any stage to trace how open Japanese datasets are compiled offline by Python into 24 on-demand JS deck files for a zero-build vanilla JS and CSS 3D web app.'
      },
      {
        id: 'datasets',
        label: '01 Open Data',
        nodes: ['datasets'],
        edges: ['datasets-pipeline'],
        title: 'Open Datasets.',
        desc: 'Sources Japanese language and stroke-order data from KANJIDIC2, JMdict, KanjiVG stroke paths, and JLPT/WaniKani lists.'
      },
      {
        id: 'pipeline',
        label: '02 Python Build',
        nodes: ['datasets', 'pipeline'],
        edges: ['datasets-pipeline', 'pipeline-decks'],
        title: 'Offline Deterministic Python Pipeline.',
        desc: 'tools/build_cards.py and tools/build_kana.py deterministically compile 2,524 kanji across JLPT N5–N1 plus 263 kana slots across hiragana and katakana.'
      },
      {
        id: 'decks',
        label: '03 24 JS Decks',
        nodes: ['pipeline', 'decks'],
        edges: ['pipeline-decks', 'decks-webapp'],
        mig: true,
        title: '24 On-Demand JS Deck Files.',
        desc: 'Decks are split into 24 small per-deck JS files (~3–100 KB gzipped each) loaded on demand via <script> tags so the app even runs directly from file://.'
      },
      {
        id: 'webapp',
        label: '04 Static App',
        nodes: ['decks', 'webapp'],
        edges: ['decks-webapp'],
        title: 'Zero-Build Static Web App.',
        desc: 'Zero-build, zero-server web app in vanilla JavaScript, HTML <template> elements, and CSS 3D measured from a physical reference card so every card scales as one drawing; hosted on GitHub Pages behind Cloudflare DNS.'
      }
    ],
    edges: [
      { id: 'datasets-pipeline', d: 'M284 60 H376', label: 'compile', lx: 330, ly: 50, anchor: 'middle' },
      { id: 'pipeline-decks', d: 'M509 96 V146', label: '2,524 kanji', lx: 517, ly: 125 },
      { id: 'decks-webapp', d: 'M376 182 H284', label: 'on demand', lx: 330, ly: 172, anchor: 'middle' }
    ],
    nodes: [
      { id: 'datasets', x: 18, y: 24, w: 266, h: 72, tag: '01 OPEN DATA', label: 'Open Datasets', sub: 'KANJIDIC2 · JMdict · KanjiVG', layerId: 'datasets' },
      { id: 'pipeline', x: 376, y: 24, w: 266, h: 72, tag: '02 OFFLINE BUILD', label: 'Deterministic Python Pipeline', sub: 'build_cards.py · build_kana.py', layerId: 'pipeline' },
      { id: 'decks', x: 376, y: 146, w: 266, h: 72, tag: '03 ON-DEMAND DECKS', label: '24 Per-Deck JS Files', sub: '~3–100 KB gz · file:// ready', layerId: 'decks' },
      { id: 'webapp', x: 18, y: 146, w: 266, h: 72, tag: '04 ZERO-BUILD APP', label: 'Static Vanilla JS & CSS 3D', sub: 'GitHub Pages · Cloudflare DNS', layerId: 'webapp' }
    ]
  };

  const VITRINE_ARCH_SPEC = {
    visualId: 'vitrine-architecture',
    extraClass: 'sysmap--stacked sysmap--vitrine',
    kicker: 'VITRINE · ARCHITECTURE',
    meta: 'vitrine.cloud.run',
    tablistLabel: 'Vitrine architecture layers',
    svgAriaLabel:
      'Interactive architecture diagram of Vitrine: a zero-build single-file vanilla HTML/CSS/JS magazine UI renders cover-selected stories and photos from a static FROM scratch Go HTTP server on Google Cloud Run, reading from a read-only mounted private GCS bucket curated weekly by an autonomous Cloud Run Job (curate.py + Vertex AI) triggered by Cloud Scheduler through dry-run-by-default review.py with generation preconditions and keyless auth.',
    viewBox: '0 0 660 236',
    layers: [
      {
        id: 'all',
        label: 'All',
        nodes: ['ui', 'server', 'cli', 'storage'],
        edges: ['ui-server', 'storage-server', 'cli-storage'],
        title: 'How Vitrine is built.',
        desc: 'Click any layer to inspect the single-file magazine UI, FROM scratch Go server on Cloud Run, autonomous weekly Vertex AI curator & review CLI, and private GCS storage with keyless auth.'
      },
      {
        id: 'ui',
        label: '01 Magazine UI',
        nodes: ['ui'],
        edges: ['ui-server'],
        title: 'Single-File Magazine UI (site/index.html).',
        desc: 'Zero-build ~13 KB vanilla HTML, CSS, and JavaScript page fetching items.json and /img/<10-hex>[-big].jpg copies — selecting the newest wide, large (b: 1, w > h) story marked cover: true for the full-screen top header (falling back to the newest wide non-DIY story without reusing it as a fallback room door), alongside six room doors, mixed-size spreads, per-photo mobile focus cropping, and Bodoni Moda + Hanken Grotesk typography.'
      },
      {
        id: 'server',
        label: '02 Scratch Go',
        nodes: ['ui', 'server'],
        edges: ['ui-server', 'storage-server'],
        mig: true,
        title: 'FROM scratch Go Server on Cloud Run (server/main.go).',
        desc: 'Static Go 1.27 (CGO_ENABLED=0) HTTP binary packaged into an empty FROM scratch image (non-root 65532:65532, zero shell or OS packages). Enforces strict path allowlisting (/, /robots.txt, /items.json, regex-validated /img/[0-9a-f]{10}(-big)?.jpg, 404 default), bounded concurrent reads (maxReads = 64), read timeouts, and Cache-Control over a read-only GCS mount (implicit-dirs=false).'
      },
      {
        id: 'cli',
        label: '03 AI Curator & CLI',
        nodes: ['cli', 'storage'],
        edges: ['cli-storage'],
        title: 'Autonomous Weekly AI Curator & CLI (curate.py, collect.py, review.py).',
        desc: 'Cloud Scheduler (vitrine-weekly-curate) triggers the vitrine-curator Cloud Run Job (curator/Dockerfile, Python 3.12 + Pillow) via the reviewer SA: collect.py pulls feeds, Vertex AI visually inspects photos (filtering ads/renders, verifying headlines/rooms/focus, picking cover: true headers), and dry-run-by-default review.py (--yes, --cover/--no-cover) publishes photos before site/items.json.'
      },
      {
        id: 'storage',
        label: '04 GCS & IAM',
        nodes: ['storage', 'server'],
        edges: ['cli-storage', 'storage-server'],
        title: 'Private GCS & Keyless Auth (storage.py, cloudbuild.yaml, infra/).',
        desc: 'storage.py uses native Cloud Run metadata-server tokens in Cloud Run and keyless IAM Credentials reviewer SA impersonation locally (zero static keys), plus GCS generation preconditions and 90-day soft-delete / old-lists/ rollback. cloudbuild.yaml builds server/Dockerfile and curator/Dockerfile, tested via Go/Python unit tests (including offline tests/test_curate.py) and Playwright (tests/check.js).'
      }
    ],
    edges: [
      { id: 'ui-server', d: 'M376 60 H284', label: 'items + img', lx: 330, ly: 50, anchor: 'middle' },
      { id: 'storage-server', d: 'M509 146 V96', label: 'read-only mount', lx: 517, ly: 125 },
      { id: 'cli-storage', d: 'M284 182 H376', label: 'photos + list', lx: 330, ly: 172, anchor: 'middle' }
    ],
    nodes: [
      { id: 'ui', x: 18, y: 24, w: 266, h: 72, tag: '01 SINGLE-FILE UI', label: 'Vanilla Magazine UI', sub: 'site/index.html · cover · rooms', layerId: 'ui' },
      { id: 'server', x: 376, y: 24, w: 266, h: 72, tag: '02 CLOUD RUN · GO', label: 'Scratch Go HTTP Server', sub: 'FROM scratch · allowlist · 64 cap', layerId: 'server' },
      { id: 'cli', x: 18, y: 146, w: 266, h: 72, tag: '03 AI CURATOR · JOB', label: 'AI Curator & Review CLI', sub: 'curate.py · Vertex AI · review.py', layerId: 'cli' },
      { id: 'storage', x: 376, y: 146, w: 266, h: 72, tag: '04 PRIVATE GCS + IAM', label: 'Private GCS & Keyless Auth', sub: 'gen match · metadata · keyless', layerId: 'storage' }
    ]
  };

  const META_ARCH_SPEC = {
    visualId: 'meta-architecture',
    extraClass: 'sysmap--stacked sysmap--meta',
    kicker: 'PORTFOLIO-AI · ARCHITECTURE',
    meta: 'Self-referential stack',
    tablistLabel: 'portfolio-ai architecture layers',
    svgAriaLabel:
      'Interactive architecture diagram of portfolio-ai: a 6,600-dot 3D HTML5 Canvas frontend calls a Node.js and TypeScript API with guardrails on Google Cloud Run, which persists flagged feedback to Cloud Firestore behind Firebase Auth for /admin, all verified by a 2-tier EDD quality gate.',
    viewBox: '0 0 660 228',
    layers: [
      {
        id: 'all',
        label: 'All',
        nodes: ['canvas', 'api', 'data', 'edd'],
        edges: ['canvas-api', 'api-data', 'edd-api'],
        title: 'How portfolio-ai is built.',
        desc: 'Click any layer to inspect the 6,600-dot 3D canvas engine, Cloud Run API guardrails, Firestore & Firebase Auth inbox, and 2-tier EDD quality gate.'
      },
      {
        id: 'canvas',
        label: '01 Dot Canvas',
        nodes: ['canvas'],
        edges: ['canvas-api'],
        title: '6,600-Dot 3D Canvas Frontend.',
        desc: 'Vanilla HTML, CSS, and JavaScript engine conserving 100% of its 6,600-dot pool across the ambient wave, Cute Cat and Reindeer expressions, live typing sentiment reactions, 5 rotating 3D thinking animations, and error recovery over #030407.'
      },
      {
        id: 'api',
        label: '02 Cloud Run API',
        nodes: ['canvas', 'api'],
        edges: ['canvas-api', 'api-data'],
        title: 'Cloud Run API & Guardrails.',
        desc: 'Node.js, Express, and TypeScript service on Google Cloud Run enforcing structured JSON outputs, Zod schema validation, server-side prompt guardrails, verified URL allowlisting, and per-IP plus daily rate limits.'
      },
      {
        id: 'data',
        label: '03 Firestore & Auth',
        nodes: ['api', 'data'],
        edges: ['api-data'],
        title: 'Cloud Firestore & Firebase Auth /admin.',
        desc: 'Persists only substantive positive or negative visitor feedback behind HMAC-signed session tokens in Cloud Firestore, reviewed through a Google-Sign-In /admin inbox locked to Loc’s email.'
      },
      {
        id: 'edd',
        label: '04 EDD Gate',
        nodes: ['edd', 'api'],
        edges: ['edd-api'],
        mig: true,
        title: '2-Tier EDD Quality Gate.',
        desc: 'Eval-Driven Development suite enforcing 100% Tier 1 hard gates (grounding, privacy, prompt-injection defense, URL allowlist, visual triggers) and Tier 2 rubric scoring (>= 4.0 / 5) before prompt or backend changes release.'
      }
    ],
    edges: [
      { id: 'canvas-api', d: 'M278 59 H382', label: 'POST /api/chat', lx: 330, ly: 50, anchor: 'middle' },
      { id: 'api-data', d: 'M512 94 V142', label: 'flagged turns', lx: 520, ly: 122 },
      { id: 'edd-api', d: 'M278 177 C344 177 352 78 382 78', dash: true, label: 'pre-release', lx: 336, ly: 122, anchor: 'end' }
    ],
    nodes: [
      { id: 'canvas', x: 18, y: 24, w: 260, h: 70, tag: '01 FRONTEND', label: '6,600-Dot 3D Canvas', sub: 'Vanilla JS · #030407', layerId: 'canvas' },
      { id: 'api', x: 382, y: 24, w: 260, h: 70, tag: '02 CLOUD RUN', label: 'API & Guardrails', sub: 'Express · TS · Zod · limits', layerId: 'api' },
      { id: 'data', x: 382, y: 142, w: 260, h: 70, tag: '03 PERSISTENCE', label: 'Firestore & Auth /admin', sub: 'flagged sessions · inbox', layerId: 'data' },
      { id: 'edd', x: 18, y: 142, w: 260, h: 70, tag: '04 QUALITY GATE', label: '2-Tier EDD Eval Gate', sub: 'hard gates · rubric >= 4.0', layerId: 'edd' }
    ]
  };

  function renderInteractiveDiagram(spec) {
    const figure = document.createElement('figure');
    figure.className = `sysmap-card sysmap ${spec.extraClass || ''}`.trim();
    figure.setAttribute('data-visual', spec.visualId);

    const head = document.createElement('div');
    head.className = 'sysmap__head';
    const kicker = document.createElement('span');
    kicker.className = 'sysmap__kicker';
    kicker.textContent = spec.kicker;
    const meta = document.createElement('span');
    meta.className = 'sysmap__meta';
    meta.textContent = spec.meta;
    head.appendChild(kicker);
    head.appendChild(meta);
    figure.appendChild(head);

    const pillsWrap = document.createElement('div');
    pillsWrap.className = 'sysmap__pills';
    pillsWrap.setAttribute('role', 'tablist');
    pillsWrap.setAttribute('aria-label', spec.tablistLabel);
    const pillButtons = [];
    for (const layer of spec.layers) {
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
      viewBox: spec.viewBox,
      role: 'img',
      'aria-label': spec.svgAriaLabel
    });

    const groupEls = [];
    for (const group of spec.groups || []) {
      const g = createSvgEl('g', {
        class: 'sysmap-group',
        'data-group': group.id
      });
      g.appendChild(
        createSvgEl('rect', {
          class: 'g-box',
          x: group.x,
          y: group.y,
          width: group.w,
          height: group.h,
          rx: typeof group.rx === 'number' ? group.rx : 13
        })
      );
      if (group.label) {
        g.appendChild(
          createSvgEl(
            'text',
            {
              class: 'g-title',
              x: group.x + 14,
              y: group.y + 18
            },
            group.label
          )
        );
      }
      if (group.sectionLabel) {
        g.appendChild(
          createSvgEl(
            'text',
            {
              class: 'g-section',
              x: group.sectionLabel.x,
              y: group.sectionLabel.y,
              'text-anchor': 'middle'
            },
            group.sectionLabel.text
          )
        );
      }
      svg.appendChild(g);
      groupEls.push({ el: g, layers: group.layers || [] });
    }

    const edgeEls = [];
    for (const edge of spec.edges) {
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
    for (const node of spec.nodes) {
      const isBanner = node.layout === 'banner';
      const g = createSvgEl('g', {
        class: isBanner ? 'node node--banner' : 'node',
        'data-node': node.id,
        'data-layer': node.layerId,
        role: 'button',
        tabindex: '0',
        'aria-label': `Inspect ${node.label}`
      });
      if (typeof node.dotY === 'number') {
        const cx = typeof node.dotX === 'number' ? node.dotX : node.x + node.w / 2;
        const stemStartY = typeof node.stemFromY === 'number' ? node.stemFromY : node.y + node.h;
        g.appendChild(
          createSvgEl('line', {
            class: 'edge-base',
            x1: cx,
            y1: stemStartY,
            x2: cx,
            y2: node.dotY - 6
          })
        );
        g.appendChild(createSvgEl('circle', { class: 't-dot', cx, cy: node.dotY, r: 5.5 }));
        if (node.dotLabel) {
          g.appendChild(
            createSvgEl(
              'text',
              {
                class: 't-year',
                x: cx,
                y: node.dotY + 17,
                'text-anchor': 'middle'
              },
              node.dotLabel
            )
          );
        }
      }
      g.appendChild(
        createSvgEl('rect', {
          class: 'n-box',
          x: node.x,
          y: node.y,
          width: node.w,
          height: node.h,
          rx: isBanner ? 9 : 10
        })
      );
      if (node.tag) {
        g.appendChild(
          createSvgEl(
            'text',
            { class: 'n-tag', x: node.x + (isBanner ? 12 : 11), y: node.y + (isBanner ? 16 : 18) },
            node.tag
          )
        );
      }
      if (isBanner) {
        g.appendChild(
          createSvgEl(
            'text',
            {
              class: 'n-label',
              x: node.x + 12,
              y: node.y + 36,
              'text-anchor': 'start'
            },
            node.label
          )
        );
        if (node.sub) {
          g.appendChild(
            createSvgEl(
              'text',
              {
                class: 'n-sub',
                x: node.x + node.w - 12,
                y: node.y + 35,
                'text-anchor': 'end'
              },
              node.sub
            )
          );
        }
      } else {
        const centerX = node.x + node.w / 2;
        const labelY = node.sub ? node.y + (node.tag ? 40 : 32) : node.y + node.h / 2 + 5;
        g.appendChild(
          createSvgEl(
            'text',
            {
              class: 'n-label',
              x: centerX,
              y: labelY,
              'text-anchor': 'middle'
            },
            node.label
          )
        );
        if (node.sub) {
          g.appendChild(
            createSvgEl(
              'text',
              {
                class: 'n-sub',
                x: centerX,
                y: labelY + 18,
                'text-anchor': 'middle'
              },
              node.sub
            )
          );
        }
      }
      svg.appendChild(g);
      nodeEls.push(g);
    }

    const body = document.createElement('div');
    body.className = 'sysmap__body';
    body.appendChild(svg);

    const caption = document.createElement('figcaption');
    caption.className = 'sysmap__cap';
    caption.setAttribute('aria-live', 'polite');
    body.appendChild(caption);

    figure.appendChild(body);

    let activeFollowUpBtns = [];

    function setLayer(layerId) {
      const layer = spec.layers.find((item) => item.id === layerId) || spec.layers[0];
      figure.dataset.activeLayer = layer.id;
      figure.classList.toggle('mig', Boolean(layer.mig));

      for (const btn of pillButtons) {
        const isOn = btn.dataset.layer === layer.id;
        btn.classList.toggle('is-active', isOn);
        btn.setAttribute('aria-selected', String(isOn));
      }

      for (const group of groupEls) {
        const isOn = group.layers.includes(layer.id);
        group.el.classList.toggle('on', isOn);
      }

      for (const node of nodeEls) {
        const nodeId = node.getAttribute('data-node') || '';
        const isOn = layer.nodes.includes(nodeId);
        node.classList.toggle('on', isOn);
      }

      for (const edge of edgeEls) {
        const edgeId = edge.getAttribute('data-edge') || '';
        const isOn = layer.edges.includes(edgeId);
        edge.classList.toggle('on', isOn);
      }

      for (const prevBtn of activeFollowUpBtns) {
        const idx = visualActionButtons.indexOf(prevBtn);
        if (idx >= 0) visualActionButtons.splice(idx, 1);
      }
      activeFollowUpBtns = [];

      caption.textContent = '';
      const strong = document.createElement('strong');
      strong.textContent = layer.title;
      caption.appendChild(strong);
      caption.appendChild(document.createTextNode(` ${layer.desc}`));

      const followUps = Array.isArray(layer.followUps)
        ? layer.followUps
        : layer.followUp
          ? [layer.followUp]
          : [];
      if (followUps.length > 0) {
        const actions = document.createElement('div');
        actions.className = 'sysmap__cap-actions';
        for (const item of followUps) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'sysmap__followup-btn';
          btn.dataset.prompt = item.prompt;
          btn.setAttribute('data-prompt', item.prompt);
          btn.textContent = item.label;
          btn.disabled = busy;
          btn.addEventListener('click', () => {
            void sendPrompt(item.prompt);
          });
          actions.appendChild(btn);
          activeFollowUpBtns.push(btn);
          visualActionButtons.push(btn);
        }
        caption.appendChild(actions);
      }
    }

    for (const btn of pillButtons) {
      btn.addEventListener('click', () => {
        setLayer(btn.dataset.layer || 'all');
      });
    }

    for (const node of nodeEls) {
      const activateNode = () => {
        const target = node.getAttribute('data-layer') || 'all';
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
    if (visual === 'career-timeline') {
      return renderInteractiveDiagram(CAREER_TIMELINE_SPEC);
    }
    if (visual === 'agentic-system') {
      return renderInteractiveDiagram(AGENTIC_SYSTEM_SPEC);
    }
    if (visual === 'ml-serving') {
      return renderInteractiveDiagram(ML_SERVING_SPEC);
    }
    if (visual === 'aurelian-architecture') {
      return renderInteractiveDiagram(AURELIAN_ARCH_SPEC);
    }
    if (visual === 'meridian-architecture') {
      return renderInteractiveDiagram(MERIDIAN_ARCH_SPEC);
    }
    if (visual === 'kanji-card-architecture') {
      return renderInteractiveDiagram(KANJI_CARD_ARCH_SPEC);
    }
    if (visual === 'vitrine-architecture') {
      return renderInteractiveDiagram(VITRINE_ARCH_SPEC);
    }
    if (visual === 'meta-architecture') {
      return renderInteractiveDiagram(META_ARCH_SPEC);
    }
    return null;
  }

  function revealReply(aMsg, textEl, fullReply, cards, visual, isError, onDone, promptText) {
    const appendExtras = () => {
      const visualEl = renderVisual(visual);
      if (visualEl) aMsg.appendChild(visualEl);
      const cardsEl = renderInlineCards(cards, { prompt: promptText, visual });
      if (cardsEl) aMsg.appendChild(cardsEl);
      if (typeof onDone === 'function') {
        onDone();
      }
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
    if (busy || turnLimitReached) return;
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
      soundEngine.playTypingTick();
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
    const active = document.activeElement;
    if (
      active === input ||
      (active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable))
    ) {
      return;
    }
    if (e.key.length === 1 && !busy && !turnLimitReached) {
      input.focus();
    }
  });

  let activeErrorActionsEl = null;
  let activeNoteComposer = null;

  function clearStaleRetryActions() {
    if (activeErrorActionsEl) {
      activeErrorActionsEl.remove();
      activeErrorActionsEl = null;
    }
  }

  function enterChatSurface(emotion) {
    if (typeof engine.enterChatMode === 'function') {
      engine.enterChatMode(emotion);
    } else {
      document.body.classList.add('is-chatting');
      if (emotion && typeof engine.setEmotion === 'function') {
        engine.setEmotion(emotion);
      }
    }
  }

  function openNoteComposer() {
    if (busy) return;
    if (activeNoteComposer && activeNoteComposer.msgEl && activeNoteComposer.msgEl.parentNode) {
      if (typeof activeNoteComposer.textarea.focus === 'function') {
        activeNoteComposer.textarea.focus();
      }
      messagesEl.scrollTop = messagesEl.scrollHeight;
      syncMessagesTopFade();
      return;
    }

    clearTimeout(idleResumeTimer);
    clearChatSleepyTimer();
    isTypingLocked = false;
    sentimentLabel = '';
    enterChatSurface('excited');

    const msgEl = document.createElement('div');
    msgEl.className = 'msg msg--ai msg--note';
    msgEl.appendChild(createAiLabelEl());

    const noteForm = document.createElement('form');
    noteForm.className = 'note-card';
    noteForm.setAttribute('aria-label', 'Leave a note for Loc');

    const head = document.createElement('div');
    head.className = 'note-card__head';
    const kicker = document.createElement('span');
    kicker.className = 'note-card__kicker';
    kicker.textContent = 'Direct note for Loc';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'note-card__close';
    closeBtn.textContent = 'Cancel';
    closeBtn.setAttribute('aria-label', 'Cancel note');
    head.appendChild(kicker);
    head.appendChild(closeBtn);
    noteForm.appendChild(head);

    const textarea = document.createElement('textarea');
    textarea.className = 'note-card__textarea';
    textarea.setAttribute('rows', '3');
    textarea.setAttribute('maxlength', String(MAX_USER_MESSAGE_CHARS));
    textarea.setAttribute('placeholder', 'Write a note, feedback, or hello for Loc…');
    textarea.setAttribute('aria-label', 'Your note for Loc');
    noteForm.appendChild(textarea);

    const contactInput = document.createElement('input');
    contactInput.type = 'text';
    contactInput.className = 'note-card__contact';
    contactInput.setAttribute('maxlength', String(MAX_NOTE_CONTACT_CHARS));
    contactInput.setAttribute('placeholder', 'Optional: your email or LinkedIn for a reply');
    contactInput.setAttribute('aria-label', 'Optional reply contact');
    noteForm.appendChild(contactInput);

    const errorEl = document.createElement('div');
    errorEl.className = 'note-card__error';
    errorEl.setAttribute('role', 'alert');
    errorEl.hidden = true;
    noteForm.appendChild(errorEl);

    const footer = document.createElement('div');
    footer.className = 'note-card__footer';
    const countEl = document.createElement('span');
    countEl.className = 'note-card__count';
    countEl.textContent = `0 / ${MAX_USER_MESSAGE_CHARS}`;
    const submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'note-card__submit';
    submitBtn.textContent = 'Send note';
    footer.appendChild(countEl);
    footer.appendChild(submitBtn);
    noteForm.appendChild(footer);

    msgEl.appendChild(noteForm);
    messagesEl.appendChild(msgEl);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    syncMessagesTopFade();

    activeNoteComposer = { msgEl, noteForm, textarea, contactInput, submitBtn };

    const updateCount = () => {
      const len = String(textarea.value || '').length;
      countEl.textContent = `${len} / ${MAX_USER_MESSAGE_CHARS}`;
    };
    textarea.addEventListener('input', updateCount);

    closeBtn.addEventListener('click', () => {
      if (busy) return;
      msgEl.remove();
      if (activeNoteComposer && activeNoteComposer.msgEl === msgEl) {
        activeNoteComposer = null;
      }
      if (history.length === 0 && messagesEl.children.length === 0) {
        engine.resetToIdle();
      }
      syncMessagesTopFade();
    });

    noteForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;

      const cleanMessage = sanitizeNoteMessageClient(textarea.value);
      const cleanContact = sanitizeNoteContactClient(contactInput.value);

      if (!cleanMessage) {
        errorEl.textContent = 'Please write a short note before sending.';
        errorEl.hidden = false;
        if (typeof textarea.focus === 'function') textarea.focus();
        return;
      }

      errorEl.hidden = true;
      errorEl.textContent = '';
      setBusy(true);
      textarea.disabled = true;
      contactInput.disabled = true;
      submitBtn.disabled = true;
      closeBtn.disabled = true;
      submitBtn.textContent = 'Sending…';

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
            message: cleanMessage,
            contact: cleanContact
          })
        };
        if (controller) {
          fetchOpts.signal = controller.signal;
        }

        const response = await fetch('/api/note', fetchOpts);
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          triggerEngineError();
          const errText =
            typeof data.error === 'string' && data.error.trim()
              ? data.error.trim()
              : `Could not send your note right now. Please try again or email ${OWNER_EMAIL}.`;
          errorEl.textContent = errText;
          errorEl.hidden = false;
          textarea.disabled = false;
          contactInput.disabled = false;
          submitBtn.disabled = false;
          closeBtn.disabled = false;
          submitBtn.textContent = 'Send note';
          setBusy(false);
          return;
        }

        if (typeof data.sessionToken === 'string') {
          sessionToken = data.sessionToken;
        }

        const confirmation =
          typeof data.reply === 'string' && data.reply.trim()
            ? data.reply.trim()
            : "Thanks for leaving a note! I've tucked it into Loc's inbox.";

        const sentCard = document.createElement('div');
        sentCard.className = 'note-card note-card--sent';
        sentCard.setAttribute('role', 'status');

        const sentHead = document.createElement('div');
        sentHead.className = 'note-card__head';
        const sentKicker = document.createElement('span');
        sentKicker.className = 'note-card__kicker';
        sentKicker.textContent = 'Note sent to Loc';
        sentHead.appendChild(sentKicker);
        sentCard.appendChild(sentHead);

        const sentBody = document.createElement('p');
        sentBody.className = 'note-card__sent-body';
        sentBody.textContent = confirmation;
        sentCard.appendChild(sentBody);

        const sentQuote = document.createElement('p');
        sentQuote.className = 'note-card__sent-quote';
        sentQuote.textContent = cleanContact
          ? `${cleanMessage}\n— Reply contact: ${cleanContact}`
          : cleanMessage;
        sentCard.appendChild(sentQuote);

        noteForm.remove();
        msgEl.appendChild(sentCard);
        if (activeNoteComposer && activeNoteComposer.msgEl === msgEl) {
          activeNoteComposer = null;
        }

        engine.setEmotion(data.emotion || 'love');
        messagesEl.scrollTop = messagesEl.scrollHeight;
        syncMessagesTopFade();
        setBusy(false);
      } catch (err) {
        triggerEngineError();
        const isAbort = Boolean(didTimeout || (err && typeof err === 'object' && err.name === 'AbortError'));
        errorEl.textContent = isAbort
          ? 'Sending timed out — please try again in a moment.'
          : `Connection dropped before your note could be sent. Try again or email ${OWNER_EMAIL}.`;
        errorEl.hidden = false;
        textarea.disabled = false;
        contactInput.disabled = false;
        submitBtn.disabled = false;
        closeBtn.disabled = false;
        submitBtn.textContent = 'Send note';
        setBusy(false);
      } finally {
        if (timeoutId !== null) {
          clearTimeout(timeoutId);
        }
      }
    });

    if (typeof textarea.focus === 'function') {
      textarea.focus();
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

  function createNewChatActionButton(onNewChat) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'retry-btn retry-btn--new-chat';
    btn.setAttribute('aria-label', 'Start a new chat');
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
    icon.appendChild(createSvgEl('path', { d: 'M12 5v14' }));
    icon.appendChild(createSvgEl('path', { d: 'M5 12h14' }));
    btn.appendChild(icon);
    const span = document.createElement('span');
    span.textContent = 'Start new chat';
    btn.appendChild(span);
    btn.addEventListener('click', onNewChat);
    return btn;
  }

  function createLeaveNoteActionButton(onLeaveNote) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'retry-btn retry-btn--note';
    btn.setAttribute('aria-label', 'Leave Loc a note');
    const span = document.createElement('span');
    span.textContent = 'Leave Loc a note';
    btn.appendChild(span);
    btn.addEventListener('click', onLeaveNote);
    return btn;
  }

  function buildTurnLimitCardEl(kickerText, messageText) {
    const noticeEl = document.createElement('div');
    noticeEl.className = 'msg__text msg__text--limit';
    noticeEl.setAttribute('role', 'status');
    noticeEl.dataset.errorKind = 'turn_limit';

    const kickerEl = document.createElement('div');
    kickerEl.className = 'msg__error-kicker';
    kickerEl.textContent = kickerText;
    noticeEl.appendChild(kickerEl);

    const bodyEl = document.createElement('div');
    bodyEl.className = 'msg__error-body';
    renderSafeMarkdown(bodyEl, linkifyOwnerEmail(messageText));
    noticeEl.appendChild(bodyEl);

    const actionsEl = document.createElement('div');
    actionsEl.className = 'msg__error-actions';
    actionsEl.appendChild(
      createNewChatActionButton(() => {
        startNewChat();
      })
    );
    actionsEl.appendChild(
      createLeaveNoteActionButton(() => {
        openNoteComposer();
      })
    );
    noticeEl.appendChild(actionsEl);
    return noticeEl;
  }

  function renderLimitReachedChips() {
    renderChipRow(
      [
        { label: 'Start new chat', action: 'new-chat' },
        { label: 'Leave Loc a note', action: 'leave-note' }
      ],
      'limit'
    );
  }

  function appendProactiveTurnLimitWrapUp() {
    if (limitCardRendered) return;
    limitCardRendered = true;
    const wrapMsg = document.createElement('div');
    wrapMsg.className = 'msg msg--ai msg--limit-wrap';
    wrapMsg.appendChild(
      buildTurnLimitCardEl(
        `${MAX_USER_TURNS_PER_SESSION}-turn chat complete`,
        `Each chat is capped at ${MAX_USER_TURNS_PER_SESSION} turns to keep replies fast and context focused. Start a fresh chat anytime to keep exploring — or reach Loc at ${OWNER_EMAIL}.`
      )
    );
    messagesEl.appendChild(wrapMsg);
  }

  function triggerEngineError() {
    if (typeof engine.triggerError === 'function') {
      engine.triggerError();
    } else {
      engine.stopThinking('crying');
    }
  }

  function renderErrorNotice(aMsg, promptText, errorInfo) {
    if (errorInfo.kind === 'turn_limit') {
      limitCardRendered = true;
      syncTurnCapUi(true);
      renderLimitReachedChips();
      const limitCard = buildTurnLimitCardEl(errorInfo.kicker, errorInfo.message);
      aMsg.appendChild(limitCard);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      syncMessagesTopFade();
      setBusy(false);
      return;
    }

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
      const turnStartMs =
        typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now();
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
      const turnEndMs =
        typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now();
      thinkRow.remove();

      if (!response.ok) {
        history.pop();
        const errorInfo = classifyChatError({
          status: response.status,
          serverError: typeof data.error === 'string' ? data.error : '',
          isTimeout: false,
          isOffline: false
        });
        if (errorInfo.kind === 'turn_limit') {
          engine.stopThinking('idle');
        } else {
          triggerEngineError();
        }
        renderErrorNotice(aMsg, q, errorInfo);
        return;
      }

      lastTurnTelemetry = buildSanitizedTurnTelemetry(data, Math.max(0, turnEndMs - turnStartMs));
      if (inspectorOpen) {
        renderInspectorTelemetry();
      }

      const textEl = document.createElement('div');
      textEl.className = 'msg__text';
      aMsg.appendChild(textEl);

      if (typeof data.sessionToken === 'string') {
        sessionToken = data.sessionToken;
      }

      const replyText = typeof data.reply === 'string' ? data.reply.trim() : '';
      if (replyText) {
        history.push({ role: 'assistant', content: replyText });
      }
      syncCopyBriefVisibility();
      const turnCap = syncTurnCapUi(false);

      // Thinking stops immediately the instant the answer arrives!
      engine.stopThinking(data.emotion || 'idle');
      const cameoKind = detectCameoTopic({
        prompt: q,
        reply: replyText,
        visual: data.visual || null,
        cards: data.cards || []
      });
      if (cameoKind && typeof engine.triggerCameo === 'function') {
        engine.triggerCameo(cameoKind);
      }
      if (turnCap.status === 'reached') {
        renderLimitReachedChips();
        revealReply(
          aMsg,
          textEl,
          replyText,
          data.cards || [],
          data.visual || null,
          false,
          () => {
            appendProactiveTurnLimitWrapUp();
          },
          q
        );
      } else {
        updateFollowUpChips(data.followUps);
        revealReply(aMsg, textEl, replyText, data.cards || [], data.visual || null, false, undefined, q);
      }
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
      mode === 'followup'
        ? 'Suggested follow-up questions'
        : mode === 'limit'
          ? 'Session actions'
          : 'Suggested prompts'
    );
    currentChipButtons = [];

    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isNoteAction = item.action === 'leave-note';
      const isNewChatAction = item.action === 'new-chat';
      btn.className =
        mode === 'followup'
          ? 'chip chip--followup'
          : isNewChatAction
            ? 'chip chip--primary'
            : isNoteAction
              ? 'chip chip--note'
              : 'chip';
      if (isNoteAction) {
        btn.dataset.action = 'leave-note';
        btn.setAttribute('data-action', 'leave-note');
      } else if (isNewChatAction) {
        btn.dataset.action = 'new-chat';
        btn.setAttribute('data-action', 'new-chat');
      } else {
        btn.dataset.q = item.prompt;
        btn.setAttribute('data-q', item.prompt);
      }
      btn.textContent = item.label;
      btn.disabled = busy || (turnLimitReached && !isNoteAction && !isNewChatAction);
      btn.addEventListener('click', () => {
        soundEngine.playChipClick();
        if (isNoteAction) {
          openNoteComposer();
        } else if (isNewChatAction) {
          startNewChat();
        } else {
          void sendPrompt(item.prompt);
        }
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
    if (busy || turnLimitReached || !promptText || !aMsg) return;
    clearStaleRetryActions();
    setBusy(true);
    clearTimeout(idleResumeTimer);
    isTypingLocked = false;
    sentimentLabel = '';
    await executeChatTurn(promptText, aMsg);
  }

  async function sendPrompt(raw) {
    const q = sanitizePrompt(raw);
    if (!q || busy || turnLimitReached) return;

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
      soundEngine.playChipClick();
      if (chip.getAttribute('data-action') === 'leave-note') {
        openNoteComposer();
      } else {
        void sendPrompt(chip.getAttribute('data-q') || chip.textContent || '');
      }
    });
  });

  syncCopyBriefVisibility();
  syncTurnCapUi(false);

  if (copyBriefBtn) {
    copyBriefBtn.addEventListener('click', async () => {
      const brief = buildRecruiterBrief(history);
      if (!brief) return;
      clearTimeout(copyBriefResetTimer);
      copyBriefBtn.classList.remove('is-copied');
      copyBriefBtn.classList.remove('is-copy-error');
      const copied = await copyTextToClipboard(brief);
      if (copied) {
        copyBriefBtn.classList.add('is-copied');
        setCopyBriefLabel('Copied');
        if (copyBriefStatusEl) {
          copyBriefStatusEl.textContent = 'Conversation brief copied to clipboard.';
        }
      } else {
        copyBriefBtn.classList.add('is-copy-error');
        setCopyBriefLabel('Copy failed');
        if (copyBriefStatusEl) {
          copyBriefStatusEl.textContent = 'Unable to copy brief to clipboard.';
        }
      }
      copyBriefResetTimer = setTimeout(() => {
        resetCopyBriefFeedback();
      }, 2000);
    });
  }

  function startNewChat() {
    if (busy) return;
    soundEngine.playChipClick();
    clearTimeout(idleResumeTimer);
    clearChatSleepyTimer();
    clearStaleRetryActions();
    activeNoteComposer = null;
    lastTurnTelemetry = null;
    sessionId = generateUuidV4();
    sessionToken = undefined;
    history = [];
    turnLimitReached = false;
    limitCardRendered = false;
    projectAskButtons = [];
    visualActionButtons = [];
    isTypingLocked = false;
    sentimentLabel = '';
    messagesEl.textContent = '';
    messagesEl.scrollTop = 0;
    syncMessagesTopFade();
    syncCopyBriefVisibility();
    syncTurnCapUi(false);
    setBusy(false);
    renderChipRow(starterChips, 'starter');
    engine.resetToIdle();
    if (inspectorOpen) {
      renderInspectorTelemetry();
    }
    if (window.history && typeof window.history.replaceState === 'function' && window.location) {
      const cleanedUrl = buildNewChatUrl(window.location.href);
      window.history.replaceState(null, '', cleanedUrl);
    }
  }

  if (newChatBtn) {
    newChatBtn.addEventListener('click', startNewChat);
  }

  if (initialParams.q) {
    void sendPrompt(initialParams.q);
  }
})();
