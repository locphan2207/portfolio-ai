/*
 * Exact Unified 6,600-Dot 3D Particle Engine ported verbatim from
 * prototype design/loc_ai_unified_dots.html
 *
 * - 100 x 66 (6,600) conserved particle pool over #030407
 * - Randomly selects Cute Cat or Reindeer on page load
 * - Rotates all 5 thinking animations (random initial offset, no back-to-back repeats)
 * - Exact character geometry, direct dot-matrix face features, back-pole emotion FX,
 *   idle auto-cycle (7.5s character <-> 6.0s flying dots wave), and interactive Beacon/Lake clicks
 */
(function () {
  'use strict';

  const THINK_ROTATION = ['gemini3', 'threebody', 'beacon', 'freq', 'lake'];
  const THINK_LABELS = {
    gemini3: 'Gemini 3 Dots',
    threebody: '3-Body Spheres',
    beacon: 'Beacon Surface',
    freq: '3D Frequency Waves',
    lake: 'Lake Surface'
  };

  function createUnifiedDotEngine(canvas, options) {
    const onStateChange = (options && options.onStateChange) || function () {};
    const dotWindowEl = (options && options.dotWindowEl) || document.querySelector('.dot-window');
    const ctx = canvas.getContext('2d');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let W = 0, H = 0, DPR = Math.min(window.devicePixelRatio || 1, 2);
    let chatWindowTop = 48;
    let chatWindowBottom = 220;

    function measureDotWindow() {
      if (dotWindowEl) {
        const rect = dotWindowEl.getBoundingClientRect();
        if (rect.height > 0) {
          chatWindowTop = rect.top;
          chatWindowBottom = rect.bottom;
          return;
        }
      }
      chatWindowTop = 48;
      chatWindowBottom = Math.min(H * 0.42, 360);
    }

    function resize() {
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = Math.floor(W * DPR);
      canvas.height = Math.floor(H * DPR);
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      measureDotWindow();
    }
    resize();
    window.addEventListener('resize', resize);
    if (dotWindowEl && typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(measureDotWindow).observe(dotWindowEl);
    }

    const COLS = 100, ROWS = 66, TOTAL = COLS * ROWS;

    /* ── Equal-area symmetric spherical dot-matrix builder (any dot count!) ── */
    function buildEqualAreaRings(count) {
      const R = Math.max(8, Math.round(Math.sqrt((count * Math.PI) / 4)));
      const dPhi = Math.PI / R;
      const ringCounts = [];
      let sum = 0;
      for (let r = 0; r < R; r++) {
        const phi = (r + 0.5) * dPhi;
        const n = Math.max(1, Math.round((2 * Math.PI * Math.sin(phi)) / dPhi));
        ringCounts.push(n);
        sum += n;
      }
      let diff = count - sum;
      let ptr = Math.floor(R * 0.25);
      while (diff !== 0) {
        if (diff > 0) { ringCounts[ptr]++; diff--; }
        else if (ringCounts[ptr] > 4) { ringCounts[ptr]--; diff++; }
        ptr = (ptr + 1) % R;
      }
      const out = [];
      for (let r = 0; r < R; r++) {
        const phi = (r + 0.5) * dPhi;
        const sinP = Math.sin(phi);
        const y = -Math.cos(phi);
        const n = ringCounts[r];
        for (let j = 0; j < n; j++) {
          const theta = ((j + 0.5) / n - 0.5) * Math.PI * 2;
          out.push({
            x: sinP * Math.sin(theta),
            y,
            z: sinP * Math.cos(theta)
          });
        }
      }
      return out;
    }

    /* ── Build 3D tubular branched Reindeer Antlers (300 spaced dots: 150 left + 150 right) ── */
    function buildAntlerPoints(count) {
      const half = Math.floor(count / 2);
      const out = [];
      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const s = sideIdx === 0 ? -1 : 1;
        let written = 0;
        function addTube(ptsCurve, rings, perRing, radBase, radTip) {
          for (let r = 0; r < rings && written < half; r++) {
            const u = r / Math.max(1, rings - 1);
            const f = u * (ptsCurve.length - 1);
            const i0 = Math.min(ptsCurve.length - 2, Math.floor(f));
            const frac = f - i0;
            const p0 = ptsCurve[i0], p1 = ptsCurve[i0 + 1];
            const cx = p0[0] + (p1[0] - p0[0]) * frac;
            const cy = p0[1] + (p1[1] - p0[1]) * frac;
            const cz = p0[2] + (p1[2] - p0[2]) * frac;
            const rad = radBase + (radTip - radBase) * u;
            for (let k = 0; k < perRing && written < half; k++) {
              const ang = (k / perRing) * Math.PI * 2 + r * 0.5;
              out.push({
                x: s * (cx + Math.cos(ang) * rad),
                y: cy + Math.sin(ang) * rad * 0.45,
                z: cz + Math.sin(ang) * rad
              });
              written++;
            }
          }
        }
        addTube([[0.34, -0.82, 0.04], [0.44, -1.04, 0.05], [0.58, -1.24, 0.02], [0.66, -1.42, -0.02]], 16, 5, 0.040, 0.020);
        addTube([[0.45, -1.06, 0.05], [0.36, -1.22, 0.14], [0.30, -1.34, 0.18]], 9, 4, 0.030, 0.016);
        addTube([[0.55, -1.19, 0.03], [0.72, -1.24, 0.02], [0.82, -1.33, 0.00]], 8, 4, 0.028, 0.015);
        while (written < half) {
          const u = written / half;
          out.push({ x: s * (0.48 + u * 0.16), y: -1.12 - u * 0.24, z: 0.04 });
          written++;
        }
      }
      return out;
    }

    const MINI_DOTS_PER_SPHERE = 900;
    const miniSpherePts = buildEqualAreaRings(MINI_DOTS_PER_SPHERE);

    const rawHead = buildEqualAreaRings(TOTAL);
    const charSphere = rawHead.map(({ x, y, z }) => {
      const absX = Math.abs(x);
      const signX = x >= 0 ? 1 : -1;

      // 1) Cute Cat head
      const dEar = Math.hypot((absX - 0.54) / 0.30, (y + 0.72) / 0.30, (z - 0.04) / 0.42);
      let cxCat = x * 1.09, cyCat = y * 0.91 + 0.06, czCat = z * 0.94;
      let isCatInnerEar = false;
      if (dEar < 1.0 && y < -0.34) {
        const lift = Math.pow(1 - dEar, 1.38) * 0.48;
        cxCat += signX * lift * 0.30;
        cyCat -= lift * 0.96;
        czCat += lift * 0.05;
        if (z > 0.04 && dEar < 0.54 && y < -0.52) isCatInnerEar = true;
      }
      if (y > 0.05 && y < 0.65) {
        cxCat *= (1 + Math.sin(((y - 0.05) / 0.60) * Math.PI) * 0.065);
      }

      // 2) Reindeer head
      const dREar = Math.hypot((absX - 0.78) / 0.24, (y + 0.42) / 0.24, (z - 0.02) / 0.34);
      let cxDeer = x * 1.02, cyDeer = y * 0.96 + 0.06, czDeer = z * 0.96;
      let isDeerInnerEar = false;
      if (dREar < 1.0 && absX > 0.54) {
        const liftR = Math.pow(1 - dREar, 1.35) * 0.34;
        cxDeer += signX * liftR * 0.96;
        cyDeer -= liftR * 0.28;
        if (z > 0.05 && dREar < 0.55) isDeerInnerEar = true;
      }

      return {
        x, y, z,
        cxCat, cyCat, czCat, isCatInnerEar,
        cxDeer, cyDeer, czDeer, isDeerInnerEar
      };
    });

    const ANTLER_COUNT = 300;
    const FX_COUNT = 160;
    const antlerPts = buildAntlerPoints(ANTLER_COUNT);

    const backOrder = charSphere
      .map((sp, i) => ({ i, z: sp.z }))
      .sort((a, b) => a.z - b.z);
    const fxRankArr = new Int32Array(TOTAL).fill(-1);
    const antlerRankArr = new Int32Array(TOTAL).fill(-1);
    for (let k = 0; k < FX_COUNT; k++) fxRankArr[backOrder[k].i] = k;
    for (let k = 0; k < ANTLER_COUNT; k++) antlerRankArr[backOrder[FX_COUNT + k].i] = k;

    const pts = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const idx = r * COLS + c;
        const u = (c / (COLS - 1)) * 2 - 1;
        const v = (r / (ROWS - 1)) * 2 - 1;

        const bodyId = idx % 3;
        const localIdx = Math.floor(idx / 3);
        const isMiniSurface = localIdx < MINI_DOTS_PER_SPHERE;
        const mp = isMiniSurface ? miniSpherePts[localIdx] : { x: 0, y: 0, z: 0 };
        const extraIdx = Math.max(0, localIdx - MINI_DOTS_PER_SPHERE);

        const gwIdx = bodyId * 1300 + extraIdx;
        const gwU = ((gwIdx % 78) / 77) * 2 - 1;
        const gwV = (Math.floor(gwIdx / 78) / 49) * 2 - 1;

        const cs = charSphere[idx];
        pts.push({
          u, v, r, c,
          dist: Math.hypot(u, v),
          sx: cs.x, sy: cs.y, sz: cs.z,
          cxCat: cs.cxCat, cyCat: cs.cyCat, czCat: cs.czCat, isCatInnerEar: cs.isCatInnerEar,
          cxDeer: cs.cxDeer, cyDeer: cs.cyDeer, czDeer: cs.czDeer, isDeerInnerEar: cs.isDeerInnerEar,
          fxRank: fxRankArr[idx],
          antlerRank: antlerRankArr[idx],
          bodyId, isMiniSurface, lx: mp.x, ly: mp.y, lz: mp.z,
          gwU, gwV,
          px: u * 1.38, py: v * 1.18, pz: 0
        });
      }
    }

    const ambientDribbles = [
      { baseU: -0.52, baseV: -0.22, offset: 0.00, speed: 0.19 },
      { baseU:  0.46, baseV:  0.18, offset: 0.18, speed: 0.17 },
      { baseU: -0.14, baseV:  0.34, offset: 0.36, speed: 0.21 },
      { baseU:  0.22, baseV: -0.36, offset: 0.54, speed: 0.18 },
      { baseU: -0.68, baseV:  0.28, offset: 0.72, speed: 0.16 },
      { baseU:  0.64, baseV: -0.16, offset: 0.88, speed: 0.20 }
    ];
    let userDribble = { u: 0, v: 0, startT: -99 };

    /* ── Production State Machine ── */
    // Select Cute Cat or Reindeer from validated URL preference or randomly on page load (DESIGN.md §2.3)
    const requestedChar =
      options && typeof options.initialCharacter === 'string'
        ? options.initialCharacter.trim().toLowerCase()
        : '';
    const hasExplicitChar = requestedChar === 'cat' || requestedChar === 'reindeer';
    const charStyle = hasExplicitChar
      ? requestedChar
      : (Math.random() < 0.5 ? 'cat' : 'reindeer');
    // Random starting offset in the 5-animation rotation (DESIGN.md §2.5)
    let thinkRotationCursor = Math.floor(Math.random() * THINK_ROTATION.length);
    let thinkMode = THINK_ROTATION[thinkRotationCursor];
    let activeEmo = 'idle'; // 'idle' | 'excited' | 'sleepy' | 'love' | 'laughing' | 'crying' | 'surprised' | 'error'
    let isThinkingState = false;
    let isChatting = false;
    let isTypingLocked = false;
    let typingProgress = 0;
    let keyBounce = 0;

    const ERROR_GLITCH_SEC = 0.65;
    const ERROR_RECOVERY_MS = 3800;
    let errorGlitchAmt = 0;
    let errorRecoveryTimer = null;

    function clearErrorRecovery() {
      if (errorRecoveryTimer) {
        clearTimeout(errorRecoveryTimer);
        errorRecoveryTimer = null;
      }
      errorGlitchAmt = 0;
    }

    const CHAR_CYCLE_SEC = 7.5;
    const WAVE_CYCLE_SEC = 6.0;
    let cycleElapsed = 0;
    let autoShowsChar = reduceMotion || hasExplicitChar;

    let thinkBlend = 0;
    let charBlend = reduceMotion ? 1 : 0;
    let headYaw = 0, headPitch = 0, headRoll = 0;

    let t = 0.6;
    let lastFrameMs = performance.now();
    let mouseX = 0, mouseY = 0, smoothMX = 0, smoothMY = 0;
    let beaconU = 0.12, beaconV = -0.08;

    const fineHoverQuery = window.matchMedia('(hover: hover) and (pointer: fine)');

    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || !fineHoverQuery.matches) return;
      mouseX = (e.clientX / Math.max(1, W)) * 2 - 1;
      mouseY = (e.clientY / Math.max(1, H)) * 2 - 1;
    }, { passive: true });

    function resetTouchPointer(e) {
      if (e.pointerType === 'touch' || !fineHoverQuery.matches) {
        mouseX = 0;
        mouseY = 0;
      }
    }
    window.addEventListener('pointerup', resetTouchPointer, { passive: true });
    window.addEventListener('pointercancel', resetTouchPointer, { passive: true });

    canvas.addEventListener('pointerdown', (e) => {
      if (!isThinkingState) return;
      const cu = ((e.clientX / Math.max(1, W)) * 2 - 1) * 0.9;
      const cv = ((e.clientY / Math.max(1, H)) * 2 - 1) * 0.9;
      if (thinkMode === 'beacon') {
        beaconU = cu;
        beaconV = cv;
      } else if (thinkMode === 'lake') {
        userDribble = { u: cu, v: cv, startT: t };
      }
    });

    function shouldShowCharacter() {
      if (isThinkingState) return false;
      if (isTypingLocked || isChatting) return true;
      return autoShowsChar;
    }

    /* ── Evaluate Dot-Matrix Face for the 2 Animal Characters (Cute Cat, Reindeer) ── */
    function evalFaceMatrix(p, emo, time, blinkAmt, style) {
      const sx = p.sx, sy = p.sy, sz = p.sz;
      const isCat = (style === 'cat');
      const isDeer = (style === 'reindeer');

      if (isCat && p.isCatInnerEar) {
        return { rC: 255, gC: 146, bC: 186, bright: 0.72, sz: 1.24, popZ: 0.012 };
      }
      if (isDeer && p.isDeerInnerEar) {
        return { rC: 255, gC: 186, bC: 142, bright: 0.72, sz: 1.22, popZ: 0.012 };
      }

      if (sz <= 0.14) return null;

      const exL = -0.34, exR = 0.34;
      const eyBase = (emo === 'excited') ? 0.03 : 0.00;
      const isRight = sx >= 0;
      const ex = isRight ? exR : exL;
      const dx = sx - ex;
      const dy = sy - eyBase;

      let hitEye = false, hitGlint = false, hitMouth = false;
      let hitNose = false, hitCheek = false, hitWhisker = false;
      let inDarkMargin = false;

      if (emo === 'laughing') {
        const halfW = 0.155;
        if (Math.abs(dx) <= halfW) {
          const yArc = (eyBase + 0.025) - Math.cos((dx / halfW) * Math.PI * 0.5) * 0.11;
          const d = Math.abs(sy - yArc);
          if (d <= 0.034) hitEye = true;
          else if (d <= 0.085) inDarkMargin = true;
        } else if (Math.hypot(dx, sy - (eyBase + 0.01)) <= 0.19) {
          inDarkMargin = true;
        }
      } else if (emo === 'crying') {
        const halfW = 0.15;
        if (Math.abs(dx) <= halfW) {
          const droop = (isRight ? dx : -dx) * 0.32;
          const yArc = eyBase + droop - Math.cos((dx / halfW) * Math.PI * 0.5) * 0.042;
          const d = Math.abs(sy - yArc);
          if (d <= 0.034) hitEye = true;
          else if (d <= 0.085) inDarkMargin = true;
        } else if (Math.hypot(dx, sy - eyBase) <= 0.19) {
          inDarkMargin = true;
        }
      } else if (emo === 'love') {
        const beat = 1 + Math.pow(Math.max(0, Math.sin(time * 4.4)), 4) * 0.13;
        const hx = dx / (0.145 * beat);
        const hy = -(sy - eyBase) / (0.145 * beat);
        const vHeart = Math.pow(hx * hx + hy * hy - 1, 3) - hx * hx * hy * hy * hy;
        if (vHeart <= 0.05) hitEye = true;
        else if (Math.hypot(dx, sy - eyBase) <= 0.21) inDarkMargin = true;
      } else if (emo === 'surprised') {
        const d = Math.hypot(dx, sy - eyBase);
        if (Math.abs(d - 0.132) <= 0.031) hitEye = true;
        else if (d <= 0.044) hitGlint = true;
        else if (d <= 0.195) inDarkMargin = true;
      } else if (emo === 'sleepy') {
        const halfW = 0.15;
        if (Math.abs(dx) <= halfW) {
          const yArc = (eyBase + 0.01) + Math.cos((dx / halfW) * Math.PI * 0.5) * 0.065;
          const d = Math.abs(sy - yArc);
          if (d <= 0.034) hitEye = true;
          else if (d <= 0.085) inDarkMargin = true;
        } else if (Math.hypot(dx, sy - (eyBase + 0.02)) <= 0.19) {
          inDarkMargin = true;
        }
      } else if (emo === 'excited') {
        const cRad = 0.132;
        const cCenterY = eyBase + 0.045;
        const cd = Math.hypot(dx, sy - cCenterY);
        if (sy <= cCenterY + 0.015 && Math.abs(cd - cRad) <= 0.034) {
          hitEye = true;
        } else if (sy <= cCenterY + 0.05 && cd <= cRad + 0.075) {
          inDarkMargin = true;
        }
      } else if (emo === 'error') {
        const tilt = reduceMotion ? 0 : Math.sin(time * 4.2) * 0.22;
        const tc = Math.cos(tilt), ts = Math.sin(tilt);
        const rx = dx * tc - dy * ts;
        const ry = dx * ts + dy * tc;
        const d1 = Math.abs(rx - ry) * 0.7071;
        const d2 = Math.abs(rx + ry) * 0.7071;
        const rad = Math.hypot(dx, dy);
        if (rad <= 0.14 && (d1 <= 0.032 || d2 <= 0.032)) {
          hitEye = true;
        } else if (rad <= 0.195) {
          inDarkMargin = true;
        }
      } else {
        const rx = 0.125;
        const ry = Math.max(0.028, 0.138 * (1 - blinkAmt * 0.88));
        const eNorm = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
        if (eNorm <= 1.0) {
          const g1 = Math.hypot(dx + 0.040, dy + 0.044);
          if (blinkAmt < 0.3 && g1 <= 0.043) hitGlint = true;
          else hitEye = true;
        } else if (Math.hypot(dx / (rx + 0.058), dy / (ry + 0.058)) <= 1.0) {
          inDarkMargin = true;
        }
      }

      if (isCat) {
        const ny = (emo === 'excited') ? 0.105 : 0.085;
        if (Math.hypot(sx / 0.048, (sy - ny) / 0.032) <= 1.0) hitNose = true;
      } else if (isDeer) {
        const ny = (emo === 'excited') ? 0.115 : 0.095;
        const nD = Math.hypot(sx / 0.098, (sy - ny) / 0.078);
        if (nD <= 1.0) {
          if (Math.hypot(sx + 0.032, sy - (ny - 0.024)) <= 0.028) hitGlint = true;
          else hitNose = true;
        } else if (nD <= 1.48) {
          inDarkMargin = true;
        }
      }

      const mShift = isDeer ? 0.06 : 0.0;
      if (emo === 'laughing') {
        if (Math.abs(sx) <= 0.18) {
          const yArc = (0.185 + mShift) + Math.cos((sx / 0.18) * Math.PI * 0.5) * 0.115;
          const d = Math.abs(sy - yArc);
          if (d <= 0.035) hitMouth = true;
          else if (d <= 0.085) inDarkMargin = true;
        }
      } else if (emo === 'excited') {
        if (isCat) {
          if (Math.abs(sx) <= 0.175) {
            const lobe = Math.abs(Math.sin((sx / 0.175) * Math.PI));
            const yCatM = 0.175 + lobe * 0.072;
            const d = Math.abs(sy - yCatM);
            if (d <= 0.034) hitMouth = true;
            else if (d <= 0.082) inDarkMargin = true;
          }
        } else {
          if (Math.abs(sx) <= 0.155) {
            const yArc = (0.185 + mShift) + Math.cos((sx / 0.155) * Math.PI * 0.5) * 0.085;
            const d = Math.abs(sy - yArc);
            if (d <= 0.035) hitMouth = true;
            else if (d <= 0.082) inDarkMargin = true;
          }
        }
      } else if (emo === 'crying') {
        if (Math.abs(sx) <= 0.175) {
          const qv = Math.sin(time * 14 + sx * 12) * 0.008;
          const yArc = (0.28 + mShift) - Math.cos((sx / 0.175) * Math.PI * 0.5) * 0.090 + qv;
          const d = Math.abs(sy - yArc);
          if (d <= 0.035) hitMouth = true;
          else if (d <= 0.082) inDarkMargin = true;
        }
      } else if (emo === 'error') {
        if (Math.abs(sx) <= 0.165) {
          const wavePhase = reduceMotion ? 0 : time * 7.5;
          const yArc = (0.225 + mShift) + Math.sin(sx * 24 + wavePhase) * 0.024;
          const d = Math.abs(sy - yArc);
          if (d <= 0.034) hitMouth = true;
          else if (d <= 0.082) inDarkMargin = true;
        }
      } else if (emo === 'surprised') {
        const oNorm = Math.hypot(sx / 0.072, (sy - (0.22 + mShift)) / 0.098);
        if (Math.abs(oNorm - 1.0) <= 0.34) hitMouth = true;
        else if (oNorm <= 1.55) inDarkMargin = true;
      } else if (emo === 'sleepy') {
        const rB = 0.046 + Math.sin(time * 1.5) * 0.012;
        const d = Math.hypot(sx, sy - (0.21 + mShift));
        if (d <= rB) hitMouth = true;
        else if (d <= rB + 0.056) inDarkMargin = true;
      } else {
        if (isCat) {
          if (Math.abs(sx) <= 0.185) {
            const lobe = Math.abs(Math.sin((sx / 0.185) * Math.PI));
            const yCatM = 0.165 + lobe * 0.068;
            const d = Math.abs(sy - yCatM);
            if (d <= 0.033) hitMouth = true;
            else if (d <= 0.080) inDarkMargin = true;
          }
        } else {
          const halfW = emo === 'love' ? 0.17 : 0.148;
          const depth = emo === 'love' ? 0.082 : 0.060;
          if (Math.abs(sx) <= halfW) {
            const yArc = (0.185 + mShift) + Math.cos((sx / halfW) * Math.PI * 0.5) * depth;
            const d = Math.abs(sy - yArc);
            if (d <= 0.035) hitMouth = true;
            else if (d <= 0.080) inDarkMargin = true;
          }
        }
      }

      const chY = (emo === 'excited') ? 0.18 : 0.15;
      const chX = 0.50;
      const chNorm = Math.hypot((Math.abs(sx) - chX) / 0.10, (sy - chY) / 0.054);
      if (chNorm <= 1.0 && !hitEye && !hitMouth && emo !== 'crying' && emo !== 'error') hitCheek = true;

      if (isCat && Math.abs(sx) >= 0.58 && Math.abs(sx) <= 0.84) {
        const wx = Math.abs(sx) - 0.58;
        const w1 = Math.abs(sy - (0.09 - wx * 0.12));
        const w2 = Math.abs(sy - (0.21 + wx * 0.14));
        if (w1 <= 0.025 || w2 <= 0.025) hitWhisker = true;
      }

      if (hitGlint) return { rC: 255, gC: 255, bC: 245, bright: 1.32, sz: 1.65, popZ: 0.034 };
      if (hitEye) {
        if (emo === 'love') return { rC: 255, gC: 96, bC: 148, bright: 1.18, sz: 1.48, popZ: 0.028 };
        if (emo === 'laughing') return { rC: 255, gC: 215, bC: 112, bright: 1.18, sz: 1.50, popZ: 0.028 };
        if (emo === 'excited') return { rC: 255, gC: 232, bC: 146, bright: 1.20, sz: 1.48, popZ: 0.028 };
        if (emo === 'crying') return { rC: 138, gC: 212, bC: 255, bright: 1.15, sz: 1.46, popZ: 0.026 };
        if (emo === 'error') return { rC: 255, gC: 174, bC: 138, bright: 1.18, sz: 1.48, popZ: 0.028 };
        if (emo === 'sleepy') return { rC: 175, gC: 196, bC: 240, bright: 0.98, sz: 1.38, popZ: 0.022 };
        return { rC: 185, gC: 228, bC: 255, bright: 1.10, sz: 1.42, popZ: 0.026 };
      }
      if (hitNose) {
        if (isDeer) {
          const pulseN = 1.0 + Math.sin(time * 3.2) * 0.14;
          return { rC: 255, gC: 72, bC: 88, bright: 1.18 * pulseN, sz: 1.50, popZ: 0.038 };
        }
        return { rC: 255, gC: 142, bC: 180, bright: 1.08, sz: 1.40, popZ: 0.028 };
      }
      if (hitMouth) {
        if (emo === 'love') return { rC: 255, gC: 128, bC: 170, bright: 1.12, sz: 1.42, popZ: 0.024 };
        if (emo === 'laughing') return { rC: 255, gC: 205, bC: 108, bright: 1.15, sz: 1.44, popZ: 0.024 };
        if (emo === 'excited') return { rC: 255, gC: 162, bC: 192, bright: 1.12, sz: 1.42, popZ: 0.024 };
        if (emo === 'crying') return { rC: 126, gC: 196, bC: 255, bright: 1.08, sz: 1.40, popZ: 0.022 };
        if (emo === 'error') return { rC: 255, gC: 150, bC: 172, bright: 1.08, sz: 1.40, popZ: 0.022 };
        if (emo === 'surprised') return { rC: 238, gC: 248, bC: 255, bright: 1.12, sz: 1.40, popZ: 0.022 };
        if (emo === 'sleepy') return { rC: 165, gC: 188, bC: 232, bright: 0.90, sz: 1.34, popZ: 0.018 };
        if (isDeer) return { rC: 255, gC: 196, bC: 148, bright: 1.04, sz: 1.38, popZ: 0.022 };
        return { rC: 255, gC: 168, bC: 198, bright: 1.06, sz: 1.40, popZ: 0.022 };
      }
      if (hitCheek) {
        const strong = (emo === 'excited' || emo === 'laughing' || emo === 'love');
        return { rC: 255, gC: 128, bC: 168, bright: strong ? 0.82 : 0.52, sz: strong ? 1.28 : 1.16, popZ: 0.014 };
      }
      if (hitWhisker) {
        return { rC: 165, gC: 205, bC: 250, bright: 0.62, sz: 1.18, popZ: 0.014 };
      }
      if (inDarkMargin) {
        return { rC: 18, gC: 28, bC: 50, bright: 0.032, sz: 0.78, popZ: -0.008 };
      }
      return null;
    }

    /* ── Spaced-Dot Emotion FX (160 dots peeled from hidden back pole) ── */
    function evalBackFxDot(fxRank, emo, time, bounce) {
      if (emo === 'crying') {
        if (fxRank >= 44) return null;
        const isR = fxRank % 2 === 0;
        const lane = Math.floor(fxRank / 2);
        const stream = ((lane / 22) + time * 0.44 + (isR ? 0.25 : 0)) % 1;
        const colJitter = ((lane % 3) - 1) * 0.024;
        return {
          x: (isR ? 0.165 : -0.165) + colJitter + Math.sin(stream * 8 + lane) * 0.008,
          y: 0.05 + stream * 0.42,
          z: 0.36,
          rC: 115, gC: 208, bC: 255,
          bright: Math.sin(stream * Math.PI) * 1.08,
          sz: 1.48 * (1 - stream * 0.25)
        };
      }
      if (emo === 'laughing') {
        if (fxRank >= 48) return null;
        const sp = (fxRank / 48 + time * 0.48) % 1;
        const side = fxRank % 2 === 0 ? 1 : -1;
        const ang = (side > 0 ? -0.25 : Math.PI + 0.25) + ((fxRank * 0.618) % 1 - 0.5) * 1.15;
        const dist = 0.50 + sp * 0.22;
        return {
          x: Math.cos(ang) * dist,
          y: Math.sin(ang) * dist - 0.12 - sp * 0.08,
          z: 0.16,
          rC: 255, gC: 215, bC: 112,
          bright: Math.sin(sp * Math.PI) * 1.05,
          sz: 1.42
        };
      }
      if (emo === 'excited') {
        if (fxRank >= 28) return null;
        const sp = (fxRank / 28 + time * 0.40) % 1;
        const ang = -Math.PI * 0.5 + (((fxRank * 1.618) % 1) - 0.5) * 1.4;
        const dist = 0.54 + sp * (0.14 + bounce * 0.12);
        return {
          x: Math.cos(ang) * dist,
          y: Math.sin(ang) * dist - 0.08,
          z: 0.12,
          rC: 255, gC: 224, bC: 132,
          bright: Math.sin(sp * Math.PI) * (0.55 + bounce * 0.55),
          sz: 1.32 + bounce * 0.35
        };
      }
      if (emo === 'sleepy') {
        if (fxRank >= 54) return null;
        const zGroup = Math.floor(fxRank / 18);
        const zDot = fxRank % 18;
        const drift = (time * 0.20 + zGroup * 0.33) % 1;
        const zx0 = 0.46 + drift * 0.24;
        const zy0 = -0.16 - drift * 0.34;
        const zSize = 0.06 + drift * 0.055;
        let lx = 0, ly = 0;
        if (zDot < 6) { const s = zDot / 5; lx = (s - 0.5) * zSize; ly = -zSize * 0.5; }
        else if (zDot < 12) { const s = (zDot - 6) / 5; lx = (0.5 - s) * zSize; ly = (s - 0.5) * zSize; }
        else { const s = (zDot - 12) / 5; lx = (s - 0.5) * zSize; ly = zSize * 0.5; }
        return {
          x: zx0 + lx,
          y: zy0 + ly,
          z: 0.22,
          rC: 175, gC: 204, bC: 255,
          bright: Math.sin(drift * Math.PI) * 1.05,
          sz: 1.36
        };
      }
      if (emo === 'surprised') {
        if (fxRank >= 18) return null;
        const pop = Math.sin(time * 6.5) * 0.014;
        if (fxRank < 14) {
          const s = fxRank / 13;
          return { x: 0.56, y: -0.34 + s * 0.20 + pop, z: 0.20, rC: 245, gC: 252, bC: 255, bright: 1.12, sz: 1.52 };
        }
        const a = ((fxRank - 14) / 4) * Math.PI * 2;
        return { x: 0.56 + Math.cos(a) * 0.012, y: -0.08 + Math.sin(a) * 0.012 + pop, z: 0.20, rC: 112, gC: 245, bC: 215, bright: 1.15, sz: 1.52 };
      }
      if (emo === 'error') {
        if (fxRank >= 64) return null;
        if (fxRank < 28) {
          // Animated cyan sweat-drop on upper right temple
          const u = fxRank / 27;
          const dropPhase = reduceMotion ? 0.35 : ((time * 0.52) % 1);
          const dropY = -0.26 + dropPhase * 0.22;
          const ang = u * Math.PI * 2;
          const rx = Math.sin(ang) * 0.038 * (0.45 + 0.55 * (0.5 + 0.5 * Math.cos(ang)));
          const ry = -Math.cos(ang) * 0.058;
          return {
            x: 0.50 + rx,
            y: dropY + ry,
            z: 0.26,
            rC: 138, gC: 214, bC: 255,
            bright: reduceMotion ? 1.05 : (0.55 + Math.sin(dropPhase * Math.PI) * 0.60),
            sz: 1.44
          };
        }
        // 3 orbiting dizzy stars above the head (36 dots: 12 per star)
        const starIdx = Math.floor((fxRank - 28) / 12);
        const sDot = (fxRank - 28) % 12;
        const orbitAng = (reduceMotion ? 0.4 : time * 2.1) + starIdx * ((Math.PI * 2) / 3);
        const cxS = Math.cos(orbitAng) * 0.42;
        const cyS = -0.60 + Math.sin(orbitAng) * 0.06;
        const czS = 0.08 + Math.sin(orbitAng) * 0.26;
        const rayAng = (sDot / 12) * Math.PI * 2;
        const rayRad = (sDot % 2 === 0) ? 0.042 : 0.018;
        return {
          x: cxS + Math.cos(rayAng) * rayRad,
          y: cyS + Math.sin(rayAng) * rayRad,
          z: czS,
          rC: 255, gC: 204, bC: 124,
          bright: 0.92 + 0.24 * Math.sin(orbitAng),
          sz: 1.38
        };
      }
      return null;
    }

    function threeBodyPos(bodyId, time) {
      const phase = time * 2.40 + bodyId * ((Math.PI * 2) / 3);
      const s = Math.sin(phase);
      const c = Math.cos(phase);
      const denom = 1 + s * s * 0.65;
      const lx = (0.86 * c) / denom;
      const ly = (0.62 * s * c) / denom;
      const lz = Math.sin(phase * 1.5 + bodyId) * 0.42;
      const prec = time * 0.55;
      const cp = Math.cos(prec), sp = Math.sin(prec);
      return {
        x: lx * cp - lz * sp,
        y: ly * 0.92 - 0.04,
        z: lx * sp + lz * cp
      };
    }

    function shadeCharacterMatchedSphere(nx, ny, nz, bId, pulse) {
      const frontSoft = Math.max(0, nz);
      const softKey = Math.max(0, nx * -0.25 + ny * -0.30 + nz * 0.92);
      const diffuse = Math.pow(frontSoft, 1.05) * (0.68 + pulse * 0.26) + Math.pow(softKey, 2.0) * (0.34 + pulse * 0.16);
      const backGhost = (nz < 0) ? 0.11 : 0.075;
      const te = backGhost + diffuse;
      const tSz = 1.00 + frontSoft * 0.32 + pulse * frontSoft * 0.14;

      let tr, tg, tb;
      if (bId === 0) {
        tr = 122 + pulse * 28;
        tg = 188 + pulse * 26;
        tb = 250 + pulse * 5;
      } else if (bId === 1) {
        tr = 114 + pulse * 26;
        tg = 216 + pulse * 24;
        tb = 246 + pulse * 9;
      } else {
        tr = 152 + pulse * 28;
        tg = 178 + pulse * 26;
        tb = 252 + pulse * 3;
      }
      return { tr, tg, tb, te, tSz };
    }

    function render(nowMs) {
      const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      const canAutoCycle = !isThinkingState && !isTypingLocked && !isChatting;
      if (canAutoCycle && !reduceMotion) {
        cycleElapsed += dtSec;
        const limit = autoShowsChar ? CHAR_CYCLE_SEC : WAVE_CYCLE_SEC;
        if (cycleElapsed >= limit) {
          cycleElapsed = 0;
          autoShowsChar = !autoShowsChar;
          onStateChange(getSnapshot());
        }
      }

      const thinkingNow = isThinkingState;
      const showingChar = shouldShowCharacter();

      const targetThink = thinkingNow ? 1 : 0;
      const targetChar = showingChar ? 1 : 0;

      thinkBlend += (targetThink - thinkBlend) * 0.28;
      charBlend += (targetChar - charBlend) * 0.28;
      smoothMX += (mouseX - smoothMX) * 0.06;
      smoothMY += (mouseY - smoothMY) * 0.06;
      keyBounce *= 0.88;
      if (errorGlitchAmt > 0) {
        errorGlitchAmt = reduceMotion ? 0 : Math.max(0, errorGlitchAmt - dtSec / ERROR_GLITCH_SEC);
      }

      const dt = reduceMotion ? 0 : 0.012;
      t += dt;

      const blinkPeriod = (activeEmo === 'excited') ? 3.2 : 4.6;
      const blinkCycle = t % blinkPeriod;
      const blinkAmt = (blinkCycle > blinkPeriod - 0.17)
        ? Math.sin(((blinkCycle - (blinkPeriod - 0.17)) / 0.17) * Math.PI)
        : 0;

      const objScale = Math.min(W, H) * 0.48;
      const cx = W * 0.5, cy = H * 0.5;
      const proj0 = 2.05 / 2.45;
      const styleScaleMul = (charStyle === 'reindeer') ? 0.88 : 1.0;

      let charScale = 0.42 * styleScaleMul;
      let charCenterY = (charStyle === 'reindeer') ? -0.10 : -0.17;
      let chatBandCenterPx = cy;

      if (isChatting && objScale > 0) {
        const bandTop = Math.max(16, chatWindowTop - 8);
        const bandBottom = Math.max(bandTop + 90, chatWindowBottom - 10);
        const bandH = bandBottom - bandTop;
        chatBandCenterPx = (bandTop + bandBottom) * 0.5;

        const localMin = (charStyle === 'reindeer') ? -1.50 : -1.16;
        const localMax = (charStyle === 'reindeer') ? 1.10 : 1.08;
        const localSpan = localMax - localMin;
        const localMid = (localMin + localMax) * 0.5;

        const fitScale = (bandH * 0.90) / (localSpan * objScale * proj0);
        const maxChatScale = (charStyle === 'reindeer') ? 0.34 : 0.38;
        const minChatScale = (charStyle === 'reindeer') ? 0.16 : 0.18;
        charScale = Math.max(minChatScale, Math.min(maxChatScale, fitScale));

        charCenterY = (chatBandCenterPx - cy) / (objScale * proj0) - localMid * charScale;

        // Perspective guard: ensure worst-case chin dot (including bobbing & back-hemisphere foreshortening)
        // stays strictly above bandBottom so .messages never overlaps the character face.
        const maxDownBob = 0.035;
        const yChinWorld = localMax * charScale + charCenterY + maxDownBob;
        const projChin = yChinWorld < 0
          ? (2.05 / (2.45 + 0.65 * charScale))
          : (2.05 / (2.45 - 0.65 * charScale));
        const worstBottomPx = cy + yChinWorld * objScale * projChin;
        if (worstBottomPx > bandBottom) {
          charCenterY += (bandBottom - worstBottomPx) / (objScale * projChin);
        }
      }

      // Compensate for the camera viewing the sphere from below when charCenterY < 0.
      // Camera sits at (0, 0, 2.45); negative headPitch tilts the front face downward on screen.
      const perspectivePitch = Math.atan2(charCenterY, 2.45);
      const isMobileLayout = !fineHoverQuery.matches || W <= 680;
      const restDownBias = isMobileLayout ? -0.10 : 0;

      let tgtYaw = smoothMX * 0.34;
      let tgtPitch = perspectivePitch + restDownBias - smoothMY * 0.24;
      let tgtRoll = Math.sin(t * 1.0) * 0.03;

      if (isTypingLocked && (activeEmo === 'excited' || activeEmo === 'sleepy')) {
        tgtPitch = perspectivePitch + ((activeEmo === 'excited') ? (-0.28 - keyBounce * 0.06) : -0.22);
        tgtYaw = (typingProgress - 0.5) * 0.40 + smoothMX * 0.08;
        tgtRoll = (activeEmo === 'excited') ? Math.sin(t * 3.4) * 0.05 : Math.sin(t * 0.9) * 0.04;
      } else if (activeEmo === 'excited') {
        tgtPitch = perspectivePitch - 0.26;
        tgtRoll = Math.sin(t * 3.0) * 0.05;
      } else if (activeEmo === 'laughing') {
        tgtPitch = perspectivePitch + restDownBias * 0.5 + 0.04 + Math.sin(t * 9.5) * 0.05;
        tgtRoll = Math.sin(t * 5.0) * 0.085;
      } else if (activeEmo === 'crying') {
        tgtPitch = perspectivePitch - 0.14;
        tgtRoll = Math.sin(t * 7.5) * 0.035;
      } else if (activeEmo === 'error') {
        tgtPitch = perspectivePitch - 0.10 + Math.cos(t * 2.4) * 0.04;
        tgtRoll = Math.sin(t * 3.2) * 0.13;
      } else if (activeEmo === 'love') {
        tgtRoll = Math.sin(t * 2.2) * 0.095;
      } else if (activeEmo === 'sleepy') {
        tgtPitch = perspectivePitch - 0.18 + Math.sin(t * 0.9) * 0.05;
      }

      tgtPitch = Math.max(-0.92, Math.min(0.32, tgtPitch));

      headYaw += (tgtYaw - headYaw) * 0.095;
      headPitch += (tgtPitch - headPitch) * 0.095;
      headRoll += (tgtRoll - headRoll) * 0.095;

      const hyC = Math.cos(headYaw), hyS = Math.sin(headYaw);
      const hpC = Math.cos(headPitch), hpS = Math.sin(headPitch);
      const hrC = Math.cos(headRoll), hrS = Math.sin(headRoll);

      let charBobY = Math.sin(t * 1.9) * 0.020;
      let sxMul = 1.02, syMul = 0.98, szMul = 0.96;

      if (activeEmo === 'excited') {
        const eager = Math.sin(t * 5.6);
        charBobY = 0.035 - Math.abs(eager) * 0.022 - keyBounce * 0.042;
        sxMul = 1.05 + keyBounce * 0.045;
        syMul = 0.97 - keyBounce * 0.035;
      } else if (activeEmo === 'laughing') {
        const b = Math.sin(t * 10.0);
        charBobY = -Math.abs(b) * 0.050;
        sxMul = 1.05 + b * 0.05;
        syMul = 0.96 - b * 0.05;
      } else if (activeEmo === 'crying') {
        charBobY = 0.035 + Math.sin(t * 9.5) * 0.010;
        sxMul = 0.98; syMul = 1.02;
      } else if (activeEmo === 'error') {
        charBobY = 0.025 + Math.sin(t * 4.0) * 0.014;
        sxMul = 0.99; syMul = 1.01;
      } else if (activeEmo === 'surprised') {
        charBobY = -0.045;
        sxMul = 1.07; syMul = 1.07;
      } else if (activeEmo === 'sleepy') {
        charBobY = 0.035 + Math.sin(t * 1.0) * 0.024;
        sxMul = 1.05; syMul = 0.94;
      }

      if (isChatting) {
        charBobY *= 0.55;
      }

      ctx.fillStyle = '#030407';
      ctx.fillRect(0, 0, W, H);

      const camRotY = smoothMX * 0.11 * (1 - charBlend * 0.78);
      const camRotX = smoothMY * 0.07 * (1 - charBlend * 0.78);
      const cosY = Math.cos(camRotY), sinY = Math.sin(camRotY);
      const cosX = Math.cos(camRotX), sinX = Math.sin(camRotX);

      let sphereCenters = null, spherePulses = null;
      if (thinkMode === 'gemini3') {
        const breatheR = 0.44 + Math.sin(t * 4.8) * 0.085;
        sphereCenters = [0, 1, 2].map((bId) => {
          const ang = t * 4.6 + Math.sin(t * 4.6) * 0.24 + bId * ((Math.PI * 2) / 3);
          return {
            x: Math.cos(ang) * breatheR,
            y: Math.sin(ang) * breatheR * 0.34 - 0.10,
            z: Math.sin(ang) * breatheR * 0.86
          };
        });
        spherePulses = [0, 1, 2].map((bId) =>
          Math.pow(0.5 + 0.5 * Math.sin(t * 7.2 - bId * ((Math.PI * 2) / 3)), 2)
        );
      } else if (thinkMode === 'threebody') {
        sphereCenters = [threeBodyPos(0, t), threeBodyPos(1, t), threeBodyPos(2, t)];
        spherePulses = sphereCenters.map((c) =>
          0.28 + Math.exp(-(c.x * c.x + c.y * c.y) * 2.4) * 0.65
        );
      }

      let lakeDrops = null;
      if (thinkMode === 'lake' && thinkBlend > 0.003) {
        lakeDrops = ambientDribbles.map((d, k) => {
          const raw = t * d.speed + d.offset;
          const cycle = Math.floor(raw);
          const life = raw - cycle;
          const du = d.baseU + Math.sin(cycle * 2.3 + k * 1.7) * 0.22;
          const dv = d.baseV + Math.cos(cycle * 1.9 + k * 2.1) * 0.20;
          return { u: du, v: dv, life };
        });
        const uAge = (t - userDribble.startT) * 0.26;
        if (uAge >= 0 && uAge < 1.0) {
          lakeDrops.push({ u: userDribble.u, v: userDribble.v, life: uAge });
        }
      }

      const thinkCenterY = isChatting
        ? Math.max(-1.15, Math.min(-0.32, ((chatBandCenterPx - cy) / Math.max(1, objScale * proj0)) * 0.72))
        : -0.18;

      for (let i = 0; i < TOTAL; i++) {
        const p = pts[i];

        // ── 1) FLYING DOTS WAVE ──
        const waveA = Math.sin(p.u * 2.5 + p.v * 1.8 + t * 0.72);
        const waveB = Math.cos(p.u * 1.9 - p.v * 2.6 - t * 0.56);
        const ribbonBend = Math.sin((p.u * 1.5 - p.v * 1.1) * 1.6 + t * 0.42);
        const cursorLift = Math.exp(-((p.u - smoothMX * 0.85) ** 2 + (p.v - smoothMY * 0.85) ** 2) * 5.0) * 0.28;

        let targetX = p.u * 1.38 + waveB * 0.15 + ribbonBend * 0.10;
        let targetY = p.v * 1.18 + waveA * 0.18 - ribbonBend * 0.09;
        let targetZ = (waveA * 0.44 + waveB * 0.38 + cursorLift) * 0.88;

        const waveCrest = Math.pow(0.5 + 0.5 * (waveA * 0.55 + waveB * 0.45), 1.25);
        let energy = 0.16 + waveCrest * 0.92 + cursorLift * 0.85;

        const spec = p.u * 2.1 - p.v * 1.7 + targetZ * 1.8 + t * 0.38;
        let rCol = 82 + Math.sin(spec + 2.3) * 74 + energy * 56;
        let gCol = 138 + Math.sin(spec + 0.4) * 82 + energy * 68;
        let bCol = 224 + Math.cos(spec - 0.3) * 31;
        let sizeMul = 1.05 + waveCrest * 0.28;

        let isUniformSpace = Math.max(charBlend, thinkBlend);

        // ── 2) UNIFIED 3D DOT-MATRIX ANIMAL CHARACTER (Cute Cat / Reindeer) ──
        if (charBlend > 0.003) {
          let chX, chY, chZ, chR, chG, chB, chE, chSz;

          const fx = (p.fxRank >= 0) ? evalBackFxDot(p.fxRank, activeEmo, t, keyBounce) : null;
          if (fx) {
            chX = fx.x * (charScale / 0.42);
            chY = fx.y * (charScale / 0.42) + charCenterY + charBobY;
            chZ = fx.z * (charScale / 0.42);
            chR = fx.rC; chG = fx.gC; chB = fx.bC;
            chE = fx.bright; chSz = fx.sz;
          } else if (charStyle === 'reindeer' && p.antlerRank >= 0 && p.antlerRank < ANTLER_COUNT) {
            const ap = antlerPts[p.antlerRank];
            const rx0 = ap.x * hrC - ap.y * hrS;
            const ry0 = ap.x * hrS + ap.y * hrC;
            const ry1 = ry0 * hpC - ap.z * hpS;
            const rz1 = ry0 * hpS + ap.z * hpC;
            const rx2 = rx0 * hyC + rz1 * hyS;
            const rz2 = -rx0 * hyS + rz1 * hyC;

            chX = rx2 * charScale;
            chY = ry1 * charScale + charCenterY + charBobY;
            chZ = rz2 * charScale;
            const tipGlow = Math.max(0, (-ap.y - 0.80) / 0.65);
            chR = 232 + tipGlow * 23;
            chG = 186 + tipGlow * 34;
            chB = 128 + tipGlow * 38;
            chE = 0.56 + tipGlow * 0.42;
            chSz = 1.18 + tipGlow * 0.22;
          } else {
            const feat = evalFaceMatrix(p, activeEmo, t, blinkAmt, charStyle);
            const pop = feat ? feat.popZ : 0;

            let bx0, by0, bz0;
            if (charStyle === 'reindeer') { bx0 = p.cxDeer; by0 = p.cyDeer; bz0 = p.czDeer; }
            else { bx0 = p.cxCat; by0 = p.cyCat; bz0 = p.czCat; }

            const breath = 1.0 + Math.sin(t * 2.0 + p.sy * 1.4) * 0.011;
            const lx0 = bx0 * (1 + pop) * sxMul * breath;
            const ly0 = by0 * (1 + pop) * syMul * breath;
            const lz0 = bz0 * (1 + pop) * szMul * breath;

            const rx0 = lx0 * hrC - ly0 * hrS;
            const ry0 = lx0 * hrS + ly0 * hrC;
            const ry1 = ry0 * hpC - lz0 * hpS;
            const rz1 = ry0 * hpS + lz0 * hpC;
            const rx2 = rx0 * hyC + rz1 * hyS;
            const rz2 = -rx0 * hyS + rz1 * hyC;

            chX = rx2 * charScale;
            chY = ry1 * charScale + charCenterY + charBobY;
            chZ = rz2 * charScale;

            if (feat) {
              chR = feat.rC; chG = feat.gC; chB = feat.bC;
              chE = feat.bright; chSz = feat.sz;
            } else {
              const frontSoft = Math.max(0, rz2);
              const diffuse = Math.pow(frontSoft, 1.10) * 0.56;
              const backGhost = (rz2 < 0) ? (Math.abs(p.sx) < 0.55 && Math.abs(p.sy - 0.06) < 0.45 ? 0.025 : 0.095) : 0.05;
              chE = backGhost + diffuse;
              chSz = 0.92 + frontSoft * 0.28;

              if (charStyle === 'reindeer') { chR = 196; chG = 148; chB = 112; }
              else if (activeEmo === 'love') { chR = 185; chG = 114; chB = 188; }
              else if (activeEmo === 'laughing') { chR = 132; chG = 188; chB = 224; }
              else if (activeEmo === 'excited') { chR = 112; chG = 184; chB = 248; }
              else if (activeEmo === 'crying') { chR = 76; chG = 136; chB = 228; }
              else if (activeEmo === 'error') { chR = 166; chG = 132; chB = 204; }
              else if (activeEmo === 'sleepy') { chR = 104; chG = 132; chB = 205; }
              else { chR = 96; chG = 166; chB = 242; }
            }
          }

          targetX = targetX * (1 - charBlend) + chX * charBlend;
          targetY = targetY * (1 - charBlend) + chY * charBlend;
          targetZ = targetZ * (1 - charBlend) + chZ * charBlend;
          rCol = rCol * (1 - charBlend) + chR * charBlend;
          gCol = gCol * (1 - charBlend) + chG * charBlend;
          bCol = bCol * (1 - charBlend) + chB * charBlend;
          energy = energy * (1 - charBlend) + chE * charBlend;
          sizeMul = sizeMul * (1 - charBlend) + chSz * charBlend;
        }

        // ── 3) SLOW, SERENE THINKING ANIMATIONS ──
        if (thinkBlend > 0.003) {
          let tx = targetX, ty = targetY, tz = targetZ, te = 0.75;
          let tr = rCol, tg = gCol, tb = bCol, tSz = 1.0;

          if (thinkMode === 'gemini3' || thinkMode === 'threebody') {
            const bId = p.bodyId;
            const cPos = sphereCenters[bId];
            const pulse = spherePulses[bId];
            const sphereR = thinkMode === 'gemini3' ? (0.150 + pulse * 0.014) : 0.152;

            if (p.isMiniSurface) {
              const spA = t * (thinkMode === 'gemini3' ? (0.40 + bId * 0.06) : (0.42 - bId * 0.06));
              const cs = Math.cos(spA), ss = Math.sin(spA);
              const nx = p.lx * cs - p.lz * ss;
              const ny = p.ly;
              const nz = p.lx * ss + p.lz * cs;

              tx = cPos.x + nx * sphereR;
              ty = cPos.y + thinkCenterY + ny * sphereR;
              tz = cPos.z + nz * sphereR;

              const sh = shadeCharacterMatchedSphere(nx, ny, nz, bId, pulse);
              tr = sh.tr; tg = sh.tg; tb = sh.tb; te = sh.te; tSz = sh.tSz;
            } else {
              const gx = p.gwU * 1.48;
              const gz = p.gwV * 1.24;
              let wellDip = 0;
              let wellGlow = 0;
              for (let k = 0; k < 3; k++) {
                const bp = sphereCenters[k];
                const d2 = (gx - bp.x) ** 2 + (gz - bp.z) ** 2;
                const pull = 0.105 / (d2 + 0.13);
                wellDip += pull;
                wellGlow += pull * (0.72 + spherePulses[k] * 0.65);
              }
              const gy = 0.28 + Math.min(0.46, wellDip * 0.36);
              const pitchG = 0.30;
              const cp = Math.cos(pitchG), sp = Math.sin(pitchG);
              tx = gx;
              ty = (gy * cp - gz * sp) + thinkCenterY * 0.40;
              tz = gy * sp + gz * cp;

              const edgeFade = Math.max(0, 1 - Math.pow(Math.hypot(p.gwU, p.gwV) * 0.78, 2.3));
              const glowAmt = Math.min(1.15, wellGlow * 0.78);
              te = (0.14 + glowAmt * 0.62) * edgeFade;
              tr = 74 + glowAmt * 98;
              tg = 146 + glowAmt * 92;
              tb = 238 + Math.min(17, glowAmt * 17);
              tSz = 0.76 + glowAmt * 0.56;
            }
          } else if (thinkMode === 'beacon') {
            const su = p.u * 1.45;
            const sv = p.v * 1.28;
            const dBeacon = Math.hypot(p.u - beaconU, p.v - beaconV);
            const ringWave = Math.sin(dBeacon * 20.0 - t * 3.1) * Math.exp(-dBeacon * 1.32);
            const beaconCore = Math.exp(-dBeacon * dBeacon * 55.0);
            const liftY = -ringWave * 0.24 - beaconCore * (0.06 + Math.sin(t * 3.1) * 0.03);

            const pitch = 0.96;
            const cp = Math.cos(pitch), sp = Math.sin(pitch);
            tx = su;
            ty = (liftY * cp - sv * sp) * 0.95 + 0.02;
            tz = liftY * sp + sv * cp;

            const crest = Math.max(0, ringWave) * 1.35;
            te = 0.16 + crest * 0.85 + beaconCore * 1.1;
            tr = 74 + crest * 115 + beaconCore * 180;
            tg = 152 + crest * 98 + beaconCore * 100;
            tb = 240 + beaconCore * 15;
            tSz = 1.0 + crest * 0.6 + beaconCore * 1.1;
            isUniformSpace = isUniformSpace * (1 - thinkBlend);
          } else if (thinkMode === 'freq') {
            const bandCount = 22;
            const bandId = p.r % bandCount;
            const bandNorm = (bandId / (bandCount - 1)) * 2 - 1;
            const subDot = (p.c + Math.floor(p.r / bandCount) * COLS) / (COLS * 3);
            const xNorm = subDot * 2 - 1;

            const env = Math.exp(-xNorm * xNorm * 1.85);
            const f1 = Math.sin(xNorm * 8.5 - t * 1.85 + bandId * 0.42) * 0.24;
            const f2 = Math.cos(xNorm * 16.0 + t * 2.45 - bandId * 0.35) * 0.11;
            const f3 = Math.sin(xNorm * 25.0 - t * 3.20 + bandId * 0.65) * 0.045;
            const amp = (f1 + f2 + f3) * env;

            const yRaw = amp;
            const zRaw = bandNorm * 0.92;
            const pitch = 0.48;
            tx = xNorm * 1.48;
            ty = yRaw * Math.cos(pitch) - zRaw * Math.sin(pitch) + thinkCenterY * 0.45;
            tz = yRaw * Math.sin(pitch) + zRaw * Math.cos(pitch);

            const peak = Math.min(1, Math.abs(amp) * 3.4);
            te = (0.24 + peak * 0.82) * (0.45 + env * 0.65);
            tr = 88 + peak * 135 + Math.sin(bandNorm * 2.5 + t * 0.4) * 35;
            tg = 158 + peak * 90;
            tb = 250 - peak * 25;
            tSz = 1.0 + peak * 0.55;
            isUniformSpace = isUniformSpace * (1 - thinkBlend);
          } else if (thinkMode === 'lake') {
            const distFrac = (1 - p.v) * 0.5;
            const zWater = 1.22 - Math.pow(distFrac, 1.48) * 5.25;
            const xSpan = 1.42 + Math.pow(distFrac, 1.35) * 3.90;
            const wx = p.u * xSpan;

            const calm1 = Math.sin(wx * 2.1 + zWater * 2.8 + t * 0.72) * 0.028;
            const calm2 = Math.cos(wx * 3.6 - zWater * 4.2 - t * 0.55) * 0.015;
            const calm3 = Math.sin(wx * 6.5 + zWater * 7.0 + t * 0.95) * 0.007;

            let dribbleY = 0;
            let dribbleGlow = 0;
            for (let d = 0; d < lakeDrops.length; d++) {
              const dr = lakeDrops[d];
              const drDistFrac = (1 - dr.v) * 0.5;
              const drZ = 1.10 - Math.pow(drDistFrac, 1.35) * 3.60;
              const drX = dr.u * (1.20 + drDistFrac * 2.10);
              const dist = Math.hypot(wx - drX, zWater - drZ);
              const frontR = dr.life * 1.02;
              const ringDist = Math.abs(dist - frontR);
              const fade = Math.sin(dr.life * Math.PI) * Math.exp(-dist * 1.65);
              const ringEnv = Math.exp(-(ringDist * ringDist) * 32.0);
              const ripple = Math.sin((dist - frontR) * 24.0) * ringEnv * fade;
              const splashLife = dr.life < 0.25 ? Math.sin((dr.life / 0.25) * Math.PI) : 0;
              const splashPeak = splashLife * Math.exp(-dist * dist * 135.0) * 0.16;
              dribbleY += ripple * 0.072 + splashPeak;
              dribbleGlow += (Math.max(0, Math.cos((dist - frontR) * 24.0)) * ringEnv * fade * 1.45) + splashPeak * 7.5;
            }

            const waterH = calm1 + calm2 + calm3 + dribbleY;
            tx = wx;
            ty = (0.34 - waterH) + zWater * 0.21;
            tz = zWater;

            const moonBeam = Math.exp(-((p.u - 0.02) ** 2) * 4.2) * (0.36 + distFrac * 0.42);
            const waveGlint = Math.max(0, (calm1 + calm2) * 16.0) * (0.55 + moonBeam * 2.4);
            const horizonMist = Math.max(0.28, 1.0 - Math.pow(distFrac, 1.8) * 0.58);

            te = (0.28 + moonBeam * 0.62 + waveGlint * 0.72 + dribbleGlow * 1.35) * horizonMist;
            tr = 74 + waveGlint * 76 + dribbleGlow * 158 + moonBeam * 102;
            tg = 152 + waveGlint * 80 + dribbleGlow * 108 + moonBeam * 86;
            tb = 236 + dribbleGlow * 19 + moonBeam * 19;
            tSz = (1.02 + waveGlint * 0.34 + dribbleGlow * 0.85) * (1.06 - distFrac * 0.28);
            isUniformSpace = isUniformSpace * (1 - thinkBlend);
          }

          targetX = targetX * (1 - thinkBlend) + tx * thinkBlend;
          targetY = targetY * (1 - thinkBlend) + ty * thinkBlend;
          targetZ = targetZ * (1 - thinkBlend) + tz * thinkBlend;
          energy = energy * (1 - thinkBlend) + te * thinkBlend;
          rCol = rCol * (1 - thinkBlend) + tr * thinkBlend;
          gCol = gCol * (1 - thinkBlend) + tg * thinkBlend;
          bCol = bCol * (1 - thinkBlend) + tb * thinkBlend;
          sizeMul = sizeMul * (1 - thinkBlend) + tSz * thinkBlend;
        }

        if (errorGlitchAmt > 0.002) {
          const gEnv = errorGlitchAmt * errorGlitchAmt;
          const gPhase = (p.r * 13.7 + p.c * 7.3);
          const burst = gEnv * 0.42;
          const scanShift = Math.sin(p.r * 0.95 + t * 42) * gEnv * 0.16;
          targetX += Math.cos(gPhase) * burst + scanShift;
          targetY += Math.sin(gPhase * 1.3) * burst * 0.85;
          targetZ += Math.sin(gPhase * 0.7) * burst * 0.65;
          rCol += gEnv * 92;
          gCol = Math.max(40, gCol - gEnv * 26);
          bCol = Math.max(80, bCol - gEnv * 14);
          energy = Math.min(1.35, energy + gEnv * 0.35);
        }

        const lerpRate = reduceMotion
          ? 1.0
          : (errorGlitchAmt > 0.002
            ? 0.72
            : ((thinkingNow && thinkBlend > 0.88) ? 0.88 : ((thinkingNow && thinkBlend > 0.65) ? 0.65 : 0.42)));
        p.px += (targetX - p.px) * lerpRate;
        p.py += (targetY - p.py) * lerpRate;
        p.pz += (targetZ - p.pz) * lerpRate;

        if (energy < 0.015) continue;

        const x1 = p.px * cosY - p.pz * sinY;
        const z1 = p.px * sinY + p.pz * cosY;
        const y2 = p.py * cosX - z1 * sinX;
        const z2 = p.py * sinX + z1 * cosX;

        const depth = 2.45 - z2;
        if (depth < 0.28) continue;
        const proj = 2.05 / depth;

        const scaleX = (W * 0.44) * (1 - isUniformSpace) + objScale * isUniformSpace;
        const scaleY = (H * 0.46) * (1 - isUniformSpace) + objScale * isUniformSpace;

        const sx = cx + x1 * scaleX * proj;
        const sy = cy + y2 * scaleY * proj;
        if (sx < -8 || sx > W + 8 || sy < -8 || sy > H + 8) continue;

        const crest = Math.max(0, Math.min(1.35, energy));
        const alpha = Math.min(0.99, Math.max(0.02, crest * 0.92 * (1.24 - depth * 0.16)));
        const dotSize = Math.max(1.15, (1.05 + crest * 1.15) * sizeMul * (proj * 0.82));

        ctx.fillStyle = `rgba(${Math.min(255, Math.round(rCol))},${Math.min(255, Math.round(gCol))},${Math.min(255, Math.round(bCol))},${alpha.toFixed(2)})`;
        ctx.fillRect(sx - dotSize * 0.5, sy - dotSize * 0.5, dotSize, dotSize);
      }

      if (!reduceMotion) requestAnimationFrame(render);
    }

    function getSnapshot() {
      return {
        character: charStyle,
        emotion: activeEmo,
        thinking: isThinkingState,
        thinkMode,
        thinkLabel: THINK_LABELS[thinkMode],
        showingCharacter: shouldShowCharacter(),
        isTyping: isTypingLocked,
        isChatting,
        errorActive: activeEmo === 'error',
        dotCount: TOTAL
      };
    }

    function normalizeEmotion(emo) {
      if (!emo || emo === 'neutral') return 'idle';
      return emo;
    }

    requestAnimationFrame(render);

    return {
      reduceMotion,
      getCharacter: () => charStyle,
      getSnapshot,
      setTyping: ({ typing, progress, emotion, bounce }) => {
        clearErrorRecovery();
        isTypingLocked = Boolean(typing);
        if (isTypingLocked) {
          isThinkingState = false;
          autoShowsChar = true;
          cycleElapsed = 0;
          typingProgress = typeof progress === 'number' ? progress : 0;
          if (bounce) keyBounce = 1.0;
          activeEmo = normalizeEmotion(emotion);
        } else {
          activeEmo = 'idle';
          cycleElapsed = 0;
        }
        onStateChange(getSnapshot());
        measureDotWindow();
        if (reduceMotion) requestAnimationFrame(render);
      },
      startThinking: () => {
        clearErrorRecovery();
        isChatting = true;
        isTypingLocked = false;
        thinkRotationCursor = (thinkRotationCursor + 1) % THINK_ROTATION.length;
        thinkMode = THINK_ROTATION[thinkRotationCursor];
        isThinkingState = true;
        onStateChange(getSnapshot());
        measureDotWindow();
        if (reduceMotion) requestAnimationFrame(render);
        return { thinkMode, thinkLabel: THINK_LABELS[thinkMode] };
      },
      stopThinking: (emotion) => {
        clearErrorRecovery();
        isThinkingState = false;
        activeEmo = normalizeEmotion(emotion);
        autoShowsChar = true;
        onStateChange(getSnapshot());
        measureDotWindow();
        if (reduceMotion) requestAnimationFrame(render);
      },
      triggerError: () => {
        clearErrorRecovery();
        isThinkingState = false;
        isTypingLocked = false;
        autoShowsChar = true;
        activeEmo = 'error';
        errorGlitchAmt = reduceMotion ? 0 : 1.0;
        onStateChange(getSnapshot());
        measureDotWindow();
        if (!reduceMotion) {
          errorRecoveryTimer = setTimeout(() => {
            errorRecoveryTimer = null;
            if (!isThinkingState && !isTypingLocked && activeEmo === 'error') {
              activeEmo = 'sleepy';
              onStateChange(getSnapshot());
            }
          }, ERROR_RECOVERY_MS);
        } else {
          requestAnimationFrame(render);
        }
      },
      enterChatMode: (emotion) => {
        clearErrorRecovery();
        isChatting = true;
        isThinkingState = false;
        isTypingLocked = false;
        autoShowsChar = true;
        if (emotion) {
          activeEmo = normalizeEmotion(emotion);
        }
        onStateChange(getSnapshot());
        measureDotWindow();
        if (reduceMotion) requestAnimationFrame(render);
      },
      setEmotion: (emotion) => {
        if (isThinkingState) return;
        const nextEmo = normalizeEmotion(emotion);
        clearErrorRecovery();
        isTypingLocked = false;
        activeEmo = nextEmo;
        if (nextEmo === 'error' && !reduceMotion) {
          errorGlitchAmt = 1.0;
        }
        onStateChange(getSnapshot());
        if (reduceMotion) requestAnimationFrame(render);
      },
      resetToIdle: () => {
        clearErrorRecovery();
        isChatting = false;
        isTypingLocked = false;
        isThinkingState = false;
        cycleElapsed = 0;
        autoShowsChar = reduceMotion || hasExplicitChar;
        activeEmo = 'idle';
        onStateChange(getSnapshot());
        measureDotWindow();
        if (reduceMotion) requestAnimationFrame(render);
      }
    };
  }

  window.createUnifiedDotEngine = createUnifiedDotEngine;
})();
