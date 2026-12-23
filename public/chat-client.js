/*
 * Live chat client wiring the exact 6,600-dot 3D engine to POST /api/chat
 * - Exact live sentiment typing analyzer & alternating Excited / Sleepy sessions
 * - Global keydown-to-focus so typing anywhere immediately wakes the companion
 * - Thinking stops immediately when the backend answer arrives, then reveals smoothly
 * - Safe DOM Markdown rendering (bold, inline code, links, lists — zero raw HTML)
 */
(function () {
  'use strict';

  const canvas = document.getElementById('dotCanvas');
  const dotWindowEl = document.querySelector('.dot-window');
  const badgeEl = document.getElementById('statusBadge');
  const form = document.getElementById('chatForm');
  const input = document.getElementById('promptInput');
  const messagesEl = document.getElementById('messages');
  const sendBtn = document.getElementById('sendBtn');
  const newChatBtn = document.getElementById('newChatBtn');
  const chipButtons = Array.from(document.querySelectorAll('#starterChips .chip'));

  if (!canvas || !form || !input || !messagesEl || !sendBtn) return;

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

  let sentimentLabel = '';
  let sessionId = generateUuidV4();
  let sessionToken = undefined;
  let history = [];
  let busy = false;
  let typingBaseEmo = 'excited';
  let typingSessionCount = 0;
  let isTypingLocked = false;
  let idleResumeTimer = null;

  function setBusy(nextBusy) {
    busy = nextBusy;
    sendBtn.disabled = nextBusy;
    for (const chip of chipButtons) {
      chip.disabled = nextBusy;
    }
  }

  function syncChrome(snap) {
    document.body.className =
      `emo-${snap.emotion}` +
      (snap.thinking ? ' is-thinking' : '') +
      (snap.isChatting ? ' is-chatting' : '');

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

  const engine = window.createUnifiedDotEngine(canvas, {
    onStateChange: syncChrome,
    dotWindowEl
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
      const el = document.createElement(hasUrl ? 'a' : 'div');
      el.className = 'icard';
      if (hasUrl) {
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

      grid.appendChild(el);
    }

    return grid;
  }

  function revealReply(aMsg, textEl, fullReply, cards, isError) {
    if (isError || engine.reduceMotion) {
      renderSafeMarkdown(textEl, fullReply);
      const cardsEl = renderInlineCards(cards);
      if (cardsEl) aMsg.appendChild(cardsEl);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      setBusy(false);
      return;
    }

    const words = fullReply.split(' ');
    let i = 0;
    const timer = setInterval(() => {
      i += 3;
      renderSafeMarkdown(textEl, words.slice(0, i).join(' '));
      messagesEl.scrollTop = messagesEl.scrollHeight;
      if (i >= words.length) {
        clearInterval(timer);
        renderSafeMarkdown(textEl, fullReply);
        const cardsEl = renderInlineCards(cards);
        if (cardsEl) aMsg.appendChild(cardsEl);
        messagesEl.scrollTop = messagesEl.scrollHeight;
        setBusy(false);
      }
    }, 24);
  }

  function handleTypingState() {
    if (busy) return;
    clearTimeout(idleResumeTimer);
    const val = input.value;
    if (val.length > 0) {
      if (!isTypingLocked) {
        typingBaseEmo = (typingSessionCount % 2 === 0) ? 'excited' : 'sleepy';
        typingSessionCount++;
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
  }

  function releaseTypingIfEmpty() {
    if (busy) return;
    if (input.value.trim().length > 0) return;
    clearTimeout(idleResumeTimer);
    idleResumeTimer = setTimeout(() => {
      if (input.value.trim().length === 0 && document.activeElement !== input && !busy) {
        isTypingLocked = false;
        sentimentLabel = '';
        engine.setTyping({ typing: false, progress: 0, emotion: 'idle' });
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

  async function sendPrompt(raw) {
    const q = raw.trim();
    if (!q || busy) return;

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
    const label = document.createElement('span');
    label.className = 'msg__label';
    label.innerHTML = '<i></i>Loc’s AI';
    const thinkRow = document.createElement('div');
    thinkRow.className = 'thinking-row';
    thinkRow.innerHTML = '<span class="thinking-dots"><span></span><span></span><span></span></span><span>Thinking…</span>';
    aMsg.appendChild(label);
    aMsg.appendChild(thinkRow);
    messagesEl.appendChild(aMsg);
    messagesEl.scrollTop = messagesEl.scrollHeight;

    history.push({ role: 'user', content: q });
    engine.startThinking();

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          sessionToken,
          character: engine.getCharacter(),
          messages: history
        })
      });

      const data = await response.json().catch(() => ({}));
      thinkRow.remove();

      const textEl = document.createElement('div');
      textEl.className = 'msg__text';
      aMsg.appendChild(textEl);

      if (!response.ok) {
        const errMsg =
          typeof data.error === 'string'
            ? data.error
            : 'Unable to reach the assistant right now. Please email Loc at locphan2207@gmail.com.';
        textEl.classList.add('msg__text--error');
        engine.stopThinking('crying');
        history.pop();
        revealReply(aMsg, textEl, errMsg, [], true);
        return;
      }

      if (typeof data.sessionToken === 'string') {
        sessionToken = data.sessionToken;
      }

      const replyText = data.reply || '';
      history.push({ role: 'assistant', content: replyText });

      // Thinking stops immediately the instant the answer arrives!
      engine.stopThinking(data.emotion || 'idle');
      revealReply(aMsg, textEl, replyText, data.cards || [], false);
    } catch {
      thinkRow.remove();
      const textEl = document.createElement('div');
      textEl.className = 'msg__text msg__text--error';
      aMsg.appendChild(textEl);
      engine.stopThinking('crying');
      history.pop();
      revealReply(
        aMsg,
        textEl,
        'Connection hiccup — please try again in a moment or email Loc at [locphan2207@gmail.com](mailto:locphan2207@gmail.com).',
        [],
        true
      );
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void sendPrompt(input.value);
  });

  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      void sendPrompt(chip.getAttribute('data-q') || chip.textContent || '');
    });
  });

  if (newChatBtn) {
    newChatBtn.addEventListener('click', () => {
      if (busy) return;
      sessionId = generateUuidV4();
      sessionToken = undefined;
      history = [];
      isTypingLocked = false;
      sentimentLabel = '';
      messagesEl.textContent = '';
      engine.resetToIdle();
    });
  }
})();
