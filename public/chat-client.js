/*
 * Client-side chat controller for Loc Phan's AI portfolio
 * - Connects Gemini-style chat UI with the 6,600-dot 3D engine
 * - Live typing reactions (alternates Excited / Sleepy + live sentiment preview)
 * - Full JSON /api/chat calls with instant thinking stop & emotion morph
 * - Safe DOM Markdown rendering (no raw HTML injection)
 */
(function () {
  'use strict';

  const canvas = document.getElementById('dotCanvas');
  const form = document.getElementById('chatForm');
  const input = document.getElementById('chatInput');
  const sendBtn = document.getElementById('sendBtn');
  const thread = document.getElementById('chatThread');
  const starterChips = document.getElementById('starterChips');
  const newChatBtn = document.getElementById('newChatBtn');

  if (!canvas || !form || !input || !sendBtn || !thread) return;

  const engine = new window.DotPortfolioEngine(canvas);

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

  let sessionId = generateUuidV4();
  let sessionToken = undefined;
  let messages = [];
  let inFlight = false;
  let neutralTypingMode = 'excited';
  let blurIdleTimer = null;

  const SENTIMENT_PATTERNS = [
    {
      emotion: 'love',
      regex: /\b(love|amazing|awesome|incredible|brilliant|fantastic|impressive|cool|great|beautiful|hire|recruiter|admire|wow\s+cool)\b/i,
    },
    {
      emotion: 'laughing',
      regex: /\b(haha|hehe|lol|lmao|rofl|funny|hilarious|joke|lmao|xd)\b/i,
    },
    {
      emotion: 'crying',
      regex: /\b(bad|awful|terrible|hate|broken|bug|sucks|disappointed|sad|worst|boring|ugly|annoying)\b/i,
    },
    {
      emotion: 'surprised',
      regex: /\b(whoa|woah|wtf|really\?|no way|insane|mind blown|crazy|surprised|3 a\.m\.|3am)\b|!\?|\?!/i,
    },
  ];

  function detectLiveEmotion(text) {
    for (const rule of SENTIMENT_PATTERNS) {
      if (rule.regex.test(text)) {
        return rule.emotion;
      }
    }
    return neutralTypingMode;
  }

  function resizeTextarea() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
  }

  function syncSendButton() {
    sendBtn.disabled = inFlight || input.value.trim().length === 0;
  }

  function enterChatMode() {
    document.body.classList.add('is-chatting');
    thread.hidden = false;
    newChatBtn.hidden = false;
    engine.setChatting(true);
  }

  function appendInlineMarkdown(parent, text) {
    // Supports **bold**, `code`, and [label](https://... or mailto:...) safely via DOM nodes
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

  function renderCards(cards) {
    if (!Array.isArray(cards) || cards.length === 0) return null;
    const grid = document.createElement('div');
    grid.className = 'cards';

    for (const card of cards) {
      const hasUrl = typeof card.url === 'string' && card.url.length > 0;
      const el = document.createElement(hasUrl ? 'a' : 'div');
      el.className = 'card';
      if (hasUrl) {
        el.href = card.url;
        if (card.url.startsWith('https://')) {
          el.target = '_blank';
          el.rel = 'noopener noreferrer';
        }
      }

      if (card.kicker) {
        const kicker = document.createElement('span');
        kicker.className = 'card__kicker';
        kicker.textContent = card.kicker;
        el.appendChild(kicker);
      }

      const title = document.createElement('span');
      title.className = 'card__title';
      title.textContent = card.title;
      el.appendChild(title);

      const desc = document.createElement('span');
      desc.className = 'card__desc';
      desc.textContent = card.desc;
      el.appendChild(desc);

      if (hasUrl) {
        const link = document.createElement('span');
        link.className = 'card__link';
        link.textContent = card.url.startsWith('mailto:') ? 'Email ↗' : 'Visit ↗';
        el.appendChild(link);
      }

      grid.appendChild(el);
    }

    return grid;
  }

  function appendMessage({ role, content, cards, isError = false }) {
    const wrap = document.createElement('article');
    wrap.className = `msg msg--${role}${isError ? ' msg--error' : ''}`;

    const bubble = document.createElement('div');
    bubble.className = 'msg__bubble';
    if (role === 'user') {
      bubble.textContent = content;
    } else {
      renderSafeMarkdown(bubble, content);
    }
    wrap.appendChild(bubble);

    const cardsEl = renderCards(cards);
    if (cardsEl) wrap.appendChild(cardsEl);

    thread.appendChild(wrap);
    thread.scrollTop = thread.scrollHeight;
    return wrap;
  }

  function appendThinkingIndicator() {
    const wrap = document.createElement('div');
    wrap.className = 'msg msg--assistant';
    const pill = document.createElement('div');
    pill.className = 'thinking-pill';
    const dots = document.createElement('span');
    dots.className = 'thinking-pill__dots';
    dots.innerHTML = '<span></span><span></span><span></span>';
    const label = document.createElement('span');
    label.textContent = 'Thinking…';
    pill.appendChild(dots);
    pill.appendChild(label);
    wrap.appendChild(pill);
    thread.appendChild(wrap);
    thread.scrollTop = thread.scrollHeight;
    return wrap;
  }

  async function sendMessage(rawText) {
    const text = rawText.trim();
    if (!text || inFlight) return;

    inFlight = true;
    clearTimeout(blurIdleTimer);
    enterChatMode();
    appendMessage({ role: 'user', content: text });
    messages.push({ role: 'user', content: text });

    input.value = '';
    resizeTextarea();
    syncSendButton();

    const thinkingNode = appendThinkingIndicator();
    engine.startThinking();

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          sessionToken,
          character: engine.getCharacter(),
          messages,
        }),
      });

      const data = await response.json().catch(() => ({}));
      thinkingNode.remove();

      if (!response.ok) {
        const errMsg =
          typeof data.error === 'string'
            ? data.error
            : 'Unable to reach the assistant right now. Please email Loc at locphan2207@gmail.com.';
        engine.stopThinking('crying');
        appendMessage({ role: 'assistant', content: errMsg, isError: true });
        messages.pop();
        return;
      }

      if (typeof data.sessionToken === 'string') {
        sessionToken = data.sessionToken;
      }

      // Stop thinking immediately and morph straight into the character with the returned emotion
      engine.stopThinking(data.emotion || 'neutral');
      appendMessage({
        role: 'assistant',
        content: data.reply || '',
        cards: data.cards || [],
      });
      messages.push({ role: 'assistant', content: data.reply || '' });
    } catch {
      thinkingNode.remove();
      engine.stopThinking('crying');
      appendMessage({
        role: 'assistant',
        content:
          'Connection hiccup — please try again in a moment or email Loc directly at [locphan2207@gmail.com](mailto:locphan2207@gmail.com).',
        isError: true,
      });
      messages.pop();
    } finally {
      inFlight = false;
      syncSendButton();
      // Alternate default neutral typing expression for the next user typing session
      neutralTypingMode = neutralTypingMode === 'excited' ? 'sleepy' : 'excited';
    }
  }

  input.addEventListener('input', () => {
    clearTimeout(blurIdleTimer);
    resizeTextarea();
    syncSendButton();

    const val = input.value;
    if (val.length > 0) {
      const progress = Math.min(val.length / 45, 1) * 2 - 1;
      engine.setTypingState({
        typing: true,
        progress,
        emotion: detectLiveEmotion(val),
        keystroke: true,
      });
    } else {
      engine.setTypingState({ typing: false, progress: 0, emotion: 'neutral' });
    }
  });

  input.addEventListener('blur', () => {
    if (input.value.trim().length === 0 && !inFlight) {
      clearTimeout(blurIdleTimer);
      blurIdleTimer = setTimeout(() => {
        engine.setTypingState({ typing: false, progress: 0, emotion: 'neutral' });
      }, 1800);
    }
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!sendBtn.disabled) {
        void sendMessage(input.value);
      }
    }
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void sendMessage(input.value);
  });

  if (starterChips) {
    starterChips.addEventListener('click', (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      const prompt = btn.getAttribute('data-prompt') || btn.textContent || '';
      void sendMessage(prompt);
    });
  }

  newChatBtn.addEventListener('click', () => {
    if (inFlight) return;
    sessionId = generateUuidV4();
    sessionToken = undefined;
    messages = [];
    thread.innerHTML = '';
    thread.hidden = true;
    newChatBtn.hidden = true;
    document.body.classList.remove('is-chatting');
    engine.resetToIdle();
    input.value = '';
    resizeTextarea();
    syncSendButton();
  });

  syncSendButton();
})();
