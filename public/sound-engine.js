/*
 * Opt-in procedural Web Audio soundscape for the 6,600-dot portfolio engine.
 *
 * - Strictly muted by default (enabled = false unless persisted as 'true').
 * - Never initializes AudioContext on page load; creates/resumes only after
 *   an explicit user gesture (pointerdown/keydown/toggle click).
 * - Zero external audio assets: pure Web Audio oscillators, envelopes, and filters.
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'portfolio_ai_sound_enabled';
  const TYPING_THROTTLE_MS = 58;

  function safeReadStorage(storage, key) {
    if (!storage || typeof storage.getItem !== 'function') return null;
    try {
      return storage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeWriteStorage(storage, key, value) {
    if (!storage || typeof storage.setItem !== 'function') return;
    try {
      storage.setItem(key, value);
    } catch {
      // Ignore private-mode / quota storage failures cleanly.
    }
  }

  function createSoundEngine(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const storageKey = typeof opts.storageKey === 'string' && opts.storageKey ? opts.storageKey : STORAGE_KEY;
    const storage =
      opts.storage !== undefined
        ? opts.storage
        : (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null);
    const getNowMs =
      typeof opts.nowMs === 'function'
        ? opts.nowMs
        : () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
    const AudioCtxCtor =
      opts.AudioContext ||
      (typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext || null) : null);

    const savedPref = safeReadStorage(storage, storageKey);
    let enabled = savedPref === 'true';
    let audioCtx = null;
    let unlocked = false;
    let lastTypingTickMs = -Infinity;
    let typingStep = 0;
    let gestureArmed = false;

    function ensureAudioContextFromGesture() {
      if (!AudioCtxCtor) return null;
      try {
        if (!audioCtx) {
          audioCtx = new AudioCtxCtor();
        }
        if (audioCtx && audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
          const p = audioCtx.resume();
          if (p && typeof p.catch === 'function') {
            p.catch(() => {});
          }
        }
        unlocked = Boolean(audioCtx);
        return audioCtx;
      } catch {
        return null;
      }
    }

    function disarmGestureUnlock() {
      if (!gestureArmed || typeof window === 'undefined' || typeof window.removeEventListener !== 'function') return;
      gestureArmed = false;
      window.removeEventListener('pointerdown', handleFirstGesture, true);
      window.removeEventListener('keydown', handleFirstGesture, true);
    }

    function handleFirstGesture() {
      disarmGestureUnlock();
      if (!enabled) return;
      ensureAudioContextFromGesture();
    }

    function armGestureUnlockIfNeeded() {
      if (
        !enabled ||
        unlocked ||
        gestureArmed ||
        typeof window === 'undefined' ||
        typeof window.addEventListener !== 'function'
      ) {
        return;
      }
      gestureArmed = true;
      window.addEventListener('pointerdown', handleFirstGesture, { capture: true, passive: true });
      window.addEventListener('keydown', handleFirstGesture, { capture: true, passive: true });
    }

    // Returning visitors who previously unmuted still never create AudioContext on load;
    // instead, we resume gracefully on their first pointer or keyboard gesture.
    if (enabled) {
      armGestureUnlockIfNeeded();
    }

    function getReadyContext() {
      if (!enabled || !unlocked || !audioCtx) return null;
      if (audioCtx.state === 'closed') return null;
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        try {
          const p = audioCtx.resume();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          return null;
        }
      }
      return audioCtx;
    }

    function scheduleTone(ctx, config) {
      try {
        const now = typeof ctx.currentTime === 'number' ? ctx.currentTime : 0;
        const start = now + (config.delay || 0);
        const duration = Math.max(0.02, config.duration || 0.16);
        const attack = Math.min(duration * 0.4, Math.max(0.004, config.attack || 0.01));
        const peakGain = Math.min(0.08, Math.max(0.001, config.gain || 0.03));

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = config.type || 'sine';

        const freqStart = Math.max(60, config.freqStart || 440);
        const freqEnd = Math.max(60, config.freqEnd || freqStart);
        osc.frequency.setValueAtTime(freqStart, start);
        if (freqEnd !== freqStart && typeof osc.frequency.exponentialRampToValueAtTime === 'function') {
          osc.frequency.exponentialRampToValueAtTime(freqEnd, start + duration);
        }

        let targetNode = gain;
        if (config.filterFreq && typeof ctx.createBiquadFilter === 'function') {
          const filter = ctx.createBiquadFilter();
          filter.type = config.filterType || 'lowpass';
          filter.frequency.setValueAtTime(config.filterFreq, start);
          if (typeof config.filterQ === 'number') {
            filter.Q.setValueAtTime(config.filterQ, start);
          }
          osc.connect(filter);
          filter.connect(gain);
        } else {
          osc.connect(targetNode);
        }

        gain.gain.setValueAtTime(0.0001, start);
        if (typeof gain.gain.linearRampToValueAtTime === 'function') {
          gain.gain.linearRampToValueAtTime(peakGain, start + attack);
        }
        if (typeof gain.gain.exponentialRampToValueAtTime === 'function') {
          gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
        }

        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + duration + 0.015);
      } catch {
        // Never allow audio synthesis errors to interrupt UI interactions.
      }
    }

    function playMorph(kind) {
      const ctx = getReadyContext();
      if (!ctx) return;

      if (kind === 'to-thinking') {
        scheduleTone(ctx, { type: 'sine', freqStart: 392.0, duration: 0.22, gain: 0.034, filterFreq: 1800 });
        scheduleTone(ctx, { type: 'triangle', freqStart: 523.25, delay: 0.065, duration: 0.26, gain: 0.026, filterFreq: 1600 });
        return;
      }
      if (kind === 'to-wave') {
        scheduleTone(ctx, { type: 'sine', freqStart: 440.0, freqEnd: 392.0, duration: 0.24, gain: 0.028, filterFreq: 1400 });
        scheduleTone(ctx, { type: 'sine', freqStart: 329.63, delay: 0.08, duration: 0.28, gain: 0.022, filterFreq: 1200 });
        return;
      }
      if (kind === 'cameo') {
        scheduleTone(ctx, { type: 'sine', freqStart: 587.33, duration: 0.20, gain: 0.030, filterFreq: 2200 });
        scheduleTone(ctx, { type: 'sine', freqStart: 880.0, delay: 0.055, duration: 0.28, gain: 0.022, filterFreq: 2400 });
        return;
      }
      if (kind === 'error') {
        scheduleTone(ctx, { type: 'triangle', freqStart: 220.0, freqEnd: 185.0, duration: 0.16, gain: 0.030, filterFreq: 900 });
        return;
      }
      if (kind === 'enable') {
        scheduleTone(ctx, { type: 'sine', freqStart: 440.0, duration: 0.16, gain: 0.034, filterFreq: 2000 });
        scheduleTone(ctx, { type: 'sine', freqStart: 659.25, delay: 0.055, duration: 0.22, gain: 0.030, filterFreq: 2200 });
        return;
      }
      // Default: 'to-character' warm resolving dyad
      scheduleTone(ctx, { type: 'sine', freqStart: 523.25, duration: 0.24, gain: 0.030, filterFreq: 1900 });
      scheduleTone(ctx, { type: 'sine', freqStart: 659.25, delay: 0.05, duration: 0.26, gain: 0.024, filterFreq: 2000 });
    }

    function playTypingTick() {
      const ctx = getReadyContext();
      if (!ctx) return;
      const now = getNowMs();
      if (now - lastTypingTickMs < TYPING_THROTTLE_MS) return;
      lastTypingTickMs = now;

      const pitches = [540, 590, 560, 620, 575];
      const baseFreq = pitches[typingStep % pitches.length];
      typingStep = (typingStep + 1) % pitches.length;

      scheduleTone(ctx, {
        type: 'triangle',
        freqStart: baseFreq,
        freqEnd: baseFreq * 0.78,
        attack: 0.004,
        duration: 0.032,
        gain: 0.020,
        filterFreq: 1500
      });
    }

    function playChipClick() {
      const ctx = getReadyContext();
      if (!ctx) return;
      scheduleTone(ctx, {
        type: 'sine',
        freqStart: 700,
        freqEnd: 520,
        attack: 0.004,
        duration: 0.048,
        gain: 0.028,
        filterFreq: 1800
      });
    }

    function playLakeDrop(u, v) {
      const ctx = getReadyContext();
      if (!ctx) return;
      const normU = typeof u === 'number' && Number.isFinite(u) ? Math.max(-1, Math.min(1, u)) : 0;
      const normV = typeof v === 'number' && Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
      const base = 460 + normU * 70 - normV * 40;
      scheduleTone(ctx, {
        type: 'sine',
        freqStart: base,
        freqEnd: base * 2.15,
        attack: 0.006,
        duration: 0.14,
        gain: 0.044,
        filterType: 'bandpass',
        filterFreq: base * 1.8,
        filterQ: 2.2
      });
      scheduleTone(ctx, {
        type: 'sine',
        freqStart: base * 1.5,
        freqEnd: base * 1.42,
        delay: 0.035,
        attack: 0.01,
        duration: 0.20,
        gain: 0.018,
        filterFreq: 2000
      });
    }

    function playBeaconPulse(u, v) {
      const ctx = getReadyContext();
      if (!ctx) return;
      const normU = typeof u === 'number' && Number.isFinite(u) ? Math.max(-1, Math.min(1, u)) : 0;
      const normV = typeof v === 'number' && Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
      const root = 330 + normU * 48 - normV * 24;
      scheduleTone(ctx, {
        type: 'sine',
        freqStart: root,
        freqEnd: root * 1.03,
        attack: 0.014,
        duration: 0.30,
        gain: 0.040,
        filterFreq: 1400
      });
      scheduleTone(ctx, {
        type: 'sine',
        freqStart: root * 2.0,
        delay: 0.025,
        attack: 0.012,
        duration: 0.24,
        gain: 0.018,
        filterFreq: 1800
      });
    }

    function unlock() {
      if (!enabled) return false;
      disarmGestureUnlock();
      return Boolean(ensureAudioContextFromGesture());
    }

    function setEnabled(nextEnabled, fromGesture) {
      const next = Boolean(nextEnabled);
      enabled = next;
      safeWriteStorage(storage, storageKey, next ? 'true' : 'false');

      if (next) {
        if (fromGesture !== false) {
          disarmGestureUnlock();
          ensureAudioContextFromGesture();
          playMorph('enable');
        } else {
          armGestureUnlockIfNeeded();
        }
      } else {
        disarmGestureUnlock();
        if (audioCtx && audioCtx.state === 'running' && typeof audioCtx.suspend === 'function') {
          try {
            const p = audioCtx.suspend();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch {
            // Ignore suspend errors.
          }
        }
      }
      return enabled;
    }

    function toggle() {
      return setEnabled(!enabled, true);
    }

    return {
      isEnabled: () => enabled,
      setEnabled,
      toggle,
      unlock,
      playMorph,
      playTypingTick,
      playChipClick,
      playLakeDrop,
      playBeaconPulse,
      getState: () => ({
        enabled,
        unlocked,
        hasContext: Boolean(audioCtx),
        storageKey
      })
    };
  }

  window.createSoundEngine = createSoundEngine;
})();
