/*
 * Unified 6,600-Dot 3D Canvas Engine for Loc Phan's AI Portfolio
 * - Exact 100 x 66 (TOTAL = 6,600) conserved particle pool over #030407
 * - 2 locked animal characters (Cute Cat & Reindeer), randomly chosen on page load
 * - Equal-area 72-ring symmetric sphere with direct dot-matrix facial features
 * - 160 conserved back-pole emotion FX dots + 300 antler dots (Reindeer)
 * - 5 rotating 3D thinking animations (Gemini 3 Dots, 3-Body Spheres, Beacon Surface,
 *   3D Frequency Waves, Lake Surface)
 * - 60fps Canvas 2D, zero external runtime dependencies, prefers-reduced-motion support
 */
(function () {
  'use strict';

  const COLS = 100;
  const ROWS = 66;
  const TOTAL = COLS * ROWS; // 6,600 conserved dots
  const FX_COUNT = 160; // back-pole emotion FX dots
  const ANTLER_COUNT = 300; // back-pole reindeer antler dots
  const SPHERE_RINGS = 72;

  const THINK_SPHERE_DOTS = 900; // 3 x 900 = 2,700
  const THINK_GRID_COLS = 78;
  const THINK_GRID_ROWS = 50; // 78 x 50 = 3,900 -> 2,700 + 3,900 = 6,600 exact
  const WAVE_RIBBONS = 22;
  const WAVE_PER_RIBBON = TOTAL / WAVE_RIBBONS; // 300 exact

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  const COLORS = {
    gold: [246, 196, 83],
    rose: [255, 107, 147],
    ice: [100, 181, 255],
    mint: [86, 227, 190],
    white: [244, 249, 255],
    pinkInner: [255, 144, 184],
    antlerGold: [244, 211, 148],
    rudolphRed: [255, 58, 86],
    cocoaTint: [204, 178, 164],
  };

  function twilightColor(u, v) {
    const r = Math.round(lerp(96, 152, clamp(u, 0, 1)));
    const g = Math.round(lerp(166, 216, clamp(v, 0, 1)));
    const b = Math.round(lerp(242, 252, clamp((u + v) * 0.5, 0, 1)));
    return [r, g, b];
  }

  function buildEqualAreaSphere(count, rings) {
    const pts = [];
    const ringCounts = [];
    let sumWeight = 0;
    const weights = [];

    for (let r = 0; r < rings; r++) {
      const phi = ((r + 0.5) / rings) * Math.PI;
      const w = Math.sin(phi);
      weights.push(w);
      sumWeight += w;
    }

    let allocated = 0;
    for (let r = 0; r < rings; r++) {
      let n = Math.max(2, Math.round((weights[r] / sumWeight) * count));
      if (n % 2 === 1) n += 1; // enforce left-right mirror symmetry around x = 0
      ringCounts.push(n);
      allocated += n;
    }

    // Adjust middle rings in pairs so total equals count exactly
    let diff = count - allocated;
    let cursor = Math.floor(rings / 2);
    let step = 0;
    while (diff !== 0) {
      const idx = clamp(cursor + (step % 2 === 0 ? Math.floor(step / 2) : -Math.ceil(step / 2)), 1, rings - 2);
      if (diff > 0) {
        ringCounts[idx] += 2;
        diff -= 2;
      } else if (ringCounts[idx] > 4) {
        ringCounts[idx] -= 2;
        diff += 2;
      }
      step += 1;
      if (step > rings * 4) break;
    }

    for (let r = 0; r < rings; r++) {
      const phi = ((r + 0.5) / rings) * Math.PI;
      const y = Math.cos(phi);
      const sinP = Math.sin(phi);
      const n = ringCounts[r];
      const half = n / 2;
      for (let j = 0; j < half; j++) {
        // Symmetric azimuth pairs across x = 0 facing +z
        const theta = ((j + 0.5) / half) * Math.PI;
        const x = Math.sin(theta) * sinP;
        const z = Math.cos(theta) * sinP;
        pts.push({ x, y, z, ring: r });
        pts.push({ x: -x, y, z, ring: r });
      }
    }

    while (pts.length > count) pts.pop();
    while (pts.length < count) pts.push({ x: 0, y: 0, z: -1, ring: rings - 1 });

    // Sort so back-pole dots (lowest z) sit at the end of the array for clean FX/antler peeling
    pts.sort((a, b) => b.z - a.z);
    return pts;
  }

  function buildAntlerTargets(count) {
    // 3D tubular branched antlers (left/right mirror symmetric, 150 dots per side)
    const out = [];
    const perSide = Math.floor(count / 2);
    const branches = [
      // Main curved beam
      { p0: [0.22, 0.84, 0.04], p1: [0.46, 1.18, -0.02], p2: [0.68, 1.52, 0.08], r0: 0.055, r1: 0.032, n: 64 },
      // Forward brow tine
      { p0: [0.34, 1.02, 0.02], p1: [0.38, 1.16, 0.24], p2: [0.42, 1.32, 0.36], r0: 0.036, r1: 0.02, n: 26 },
      // Mid outer tine
      { p0: [0.49, 1.24, 0.01], p1: [0.66, 1.32, -0.06], p2: [0.80, 1.44, -0.04], r0: 0.034, r1: 0.019, n: 28 },
      // Upper crown fork
      { p0: [0.58, 1.38, 0.04], p1: [0.56, 1.54, 0.14], p2: [0.52, 1.66, 0.20], r0: 0.03, r1: 0.018, n: 32 },
    ];

    for (const side of [1, -1]) {
      let sideCount = 0;
      for (const b of branches) {
        for (let i = 0; i < b.n && sideCount < perSide; i++) {
          const t = (i + 0.5) / b.n;
          const omt = 1 - t;
          const cx = omt * omt * b.p0[0] + 2 * omt * t * b.p1[0] + t * t * b.p2[0];
          const cy = omt * omt * b.p0[1] + 2 * omt * t * b.p1[1] + t * t * b.p2[1];
          const cz = omt * omt * b.p0[2] + 2 * omt * t * b.p1[2] + t * t * b.p2[2];
          const rad = lerp(b.r0, b.r1, t);
          const ang = i * 2.39996;
          out.push({
            x: side * (cx + Math.cos(ang) * rad),
            y: cy + Math.sin(ang) * rad * 0.65,
            z: cz + Math.sin(ang) * rad,
          });
          sideCount += 1;
        }
      }
    }
    while (out.length < count) out.push({ x: 0, y: 0.9, z: -0.1 });
    return out;
  }

  function buildCharacterGeometry(character) {
    const sphere = buildEqualAreaSphere(TOTAL, SPHERE_RINGS);
    const antlers = character === 'reindeer' ? buildAntlerTargets(ANTLER_COUNT) : [];
    const base = new Float32Array(TOTAL * 3);
    const meta = new Uint8Array(TOTAL); // 0=body, 1=innerEar, 2=antler, 3=whisker, 4=fxPool

    const fxStart = TOTAL - FX_COUNT;
    const antlerStart = character === 'reindeer' ? fxStart - ANTLER_COUNT : fxStart;

    for (let i = 0; i < TOTAL; i++) {
      const p = sphere[i];
      let x = p.x;
      let y = p.y;
      let z = p.z;
      let kind = 0;

      if (i >= fxStart) {
        kind = 4;
      } else if (character === 'reindeer' && i >= antlerStart) {
        const a = antlers[i - antlerStart];
        x = a.x;
        y = a.y;
        z = a.z;
        kind = 2;
      } else if (character === 'cat') {
        // Plump cheeks
        const cheekBand = Math.exp(-Math.pow((y + 0.18) / 0.34, 2));
        x *= 1.0 + 0.11 * cheekBand;
        y *= 0.94;

        // Sculpted 3D triangular upper ears on top-left and top-right
        const ax = Math.abs(x);
        if (y > 0.34 && ax > 0.24 && ax < 0.86 && z > -0.42) {
          const earCenter = 0.56;
          const dx = Math.abs(ax - earCenter);
          const dy = clamp((y - 0.38) / 0.55, 0, 1);
          const cone = Math.max(0, 1 - dx / (0.28 * (1 - dy * 0.42) + 0.04));
          if (cone > 0) {
            const lift = cone * cone * 0.56 * smoothstep(0.32, 0.72, y);
            y += lift;
            x += Math.sign(x) * lift * 0.26;
            z *= 0.86;
            if (z > 0.14 && cone > 0.52 && y > 0.72) {
              kind = 1; // soft rose-pink inner ear dots
            }
          }
        }

        // Delicate outer dot whiskers from cheek edge dots
        if (
          kind === 0 &&
          z > 0.12 &&
          z < 0.55 &&
          Math.abs(x) > 0.82 &&
          Math.abs(y + 0.14) < 0.22 &&
          i % 13 === 0
        ) {
          const wRow = y > -0.06 ? 1 : y < -0.2 ? -1 : 0;
          const ext = 0.22 + ((i * 7) % 10) * 0.025;
          x += Math.sign(x) * ext;
          y += wRow * 0.04;
          kind = 3;
        }
      } else {
        // Reindeer head: softly elongated snout + rounded side ears
        const snout = Math.exp(-((x * x) / 0.16 + Math.pow((y + 0.16) / 0.18, 2)));
        if (z > 0.1) {
          z += snout * 0.24;
          y -= snout * 0.03;
        }
        x *= 0.96;
        y *= 1.03;

        // Rounded side ears
        const ax = Math.abs(x);
        if (y > 0.16 && y < 0.68 && ax > 0.66 && z > -0.35 && z < 0.45) {
          const earProx = Math.exp(-Math.pow((y - 0.42) / 0.18, 2));
          x += Math.sign(x) * earProx * 0.34;
          y += earProx * 0.1;
          if (z > 0.08 && earProx > 0.65 && ax > 0.78) {
            kind = 1;
          }
        }
      }

      base[i * 3] = x;
      base[i * 3 + 1] = y;
      base[i * 3 + 2] = z;
      meta[i] = kind;
    }

    return { base, meta, fxStart, antlerStart };
  }

  function evaluateFaceFeature(x, y, z, character, emotion, t) {
    // Only light up front hemisphere face dots directly on the sphere
    if (z < 0.34) return null;

    const ax = Math.abs(x);
    const eyeX = 0.31;
    const eyeY = 0.12;
    const dx = ax - eyeX;
    const dy = y - eyeY;
    const eyeDist = Math.hypot(dx, dy);

    // 1. Eyes + negative-space margin (bright: 0.032)
    let inEye = false;
    let inEyeMargin = false;
    let eyeColor = COLORS.white;
    let eyeSparkle = false;

    if (emotion === 'love') {
      const hx = dx / 0.145;
      const hy = (dy - 0.01) / 0.135;
      const pulse = 1 + 0.09 * Math.sin(t * 7.2);
      const sx = hx / pulse;
      const sy = hy / pulse;
      const heart = Math.pow(sx * sx + sy * sy - 1, 3) - sx * sx * sy * sy * sy;
      if (heart < 0.04) {
        inEye = true;
        eyeColor = COLORS.rose;
      } else if (heart < 0.55 && eyeDist < 0.22) {
        inEyeMargin = true;
      }
    } else if (emotion === 'excited') {
      // Rounded downward-C (∩ ∩) eyes
      const arcR = Math.hypot(dx, dy + 0.04);
      if (dy > -0.05 && Math.abs(arcR - 0.115) < 0.034) {
        inEye = true;
        eyeColor = COLORS.white;
      } else if (eyeDist < 0.19) {
        inEyeMargin = true;
      }
    } else if (emotion === 'sleepy') {
      // Drowsy u u eyes
      const arcR = Math.hypot(dx, dy - 0.04);
      if (dy < 0.045 && Math.abs(arcR - 0.105) < 0.032) {
        inEye = true;
        eyeColor = [196, 224, 255];
      } else if (eyeDist < 0.18) {
        inEyeMargin = true;
      }
    } else if (emotion === 'laughing') {
      // Happy ^ ^ chevron eyes
      const vLine = Math.abs(dy - (0.06 - Math.abs(dx) * 0.92));
      if (Math.abs(dx) < 0.12 && vLine < 0.032) {
        inEye = true;
        eyeColor = COLORS.gold;
      } else if (eyeDist < 0.185) {
        inEyeMargin = true;
      }
    } else if (emotion === 'crying') {
      // Drooping sad eyes angled downward toward outer edges
      const slope = -0.55 * dx - 0.02;
      if (Math.abs(dx) < 0.115 && Math.abs(dy - slope) < 0.03) {
        inEye = true;
        eyeColor = COLORS.ice;
      } else if (eyeDist < 0.185) {
        inEyeMargin = true;
      }
    } else if (emotion === 'surprised') {
      // Crisp wide O eyes
      if (Math.abs(eyeDist - 0.115) < 0.033) {
        inEye = true;
        eyeColor = COLORS.white;
      } else if (eyeDist < 0.185) {
        inEyeMargin = true;
      }
    } else {
      // Kawaii sparkling eyes with periodic blink
      const blinkCycle = t % 4.6;
      const blinking = blinkCycle > 4.44;
      if (blinking) {
        if (Math.abs(dx) < 0.11 && Math.abs(dy) < 0.025) {
          inEye = true;
        } else if (eyeDist < 0.18) {
          inEyeMargin = true;
        }
      } else if (eyeDist < 0.12) {
        inEye = true;
        // Upper-right specular sparkle dot inside each eye
        const spDist = Math.hypot(dx - 0.042, dy - 0.045);
        eyeSparkle = spDist < 0.042;
        eyeColor = eyeSparkle ? COLORS.white : [168, 222, 255];
      } else if (eyeDist < 0.185) {
        inEyeMargin = true;
      }
    }

    if (inEye) {
      return { color: eyeColor, bright: eyeSparkle ? 1.35 : 1.18 };
    }
    if (inEyeMargin) {
      return { color: [40, 62, 96], bright: 0.032 };
    }

    // 2. Nose
    if (character === 'reindeer') {
      const noseDist = Math.hypot(x, y + 0.06);
      if (noseDist < 0.115) {
        const shine = Math.hypot(x - 0.032, y + 0.03) < 0.035;
        const pulse = 1.05 + 0.25 * Math.sin(t * 4.2);
        return {
          color: shine ? COLORS.white : COLORS.rudolphRed,
          bright: shine ? 1.45 : 1.25 * pulse,
        };
      }
    } else {
      // Cute Cat tiny pink dot nose
      if (Math.abs(x) < 0.052 && Math.abs(y + 0.04) < 0.038) {
        return { color: COLORS.pinkInner, bright: 1.15 };
      }
    }

    // 3. Mouth + negative-space margin
    const my = y + 0.21;
    let inMouth = false;
    let inMouthMargin = false;
    let mouthColor = COLORS.white;

    if (emotion === 'surprised') {
      const md = Math.hypot(x, my + 0.01);
      if (md < 0.075 && md > 0.035) {
        inMouth = true;
      } else if (md < 0.13) {
        inMouthMargin = true;
      }
    } else if (emotion === 'crying') {
      const frownY = -0.055 * (1 - Math.min(1, (x * x) / 0.025)) + 0.04;
      if (ax < 0.15 && Math.abs(my - frownY) < 0.028) {
        inMouth = true;
        mouthColor = COLORS.ice;
      } else if (ax < 0.21 && Math.abs(my) < 0.095) {
        inMouthMargin = true;
      }
    } else if (emotion === 'laughing') {
      const smileArc = (x * x) / 0.028 - 0.045;
      if (ax < 0.17 && my < 0.025 && my > smileArc - 0.03) {
        inMouth = true;
        mouthColor = COLORS.rose;
      } else if (ax < 0.23 && Math.abs(my) < 0.11) {
        inMouthMargin = true;
      }
    } else if (character === 'cat') {
      // Signature :3 double-lobe cat mouth
      const lobeX = ax - 0.078;
      const lobeD = Math.hypot(lobeX, my - 0.025);
      if (ax < 0.17 && my < 0.03 && Math.abs(lobeD - 0.076) < 0.026) {
        inMouth = true;
      } else if (ax < 0.22 && Math.abs(my) < 0.095) {
        inMouthMargin = true;
      }
    } else {
      // Sweet small smile for Reindeer
      const smileY = (x * x) / 0.032 - 0.038;
      if (ax < 0.145 && Math.abs(my - smileY) < 0.026) {
        inMouth = true;
      } else if (ax < 0.20 && Math.abs(my) < 0.09) {
        inMouthMargin = true;
      }
    }

    if (inMouth) return { color: mouthColor, bright: 1.12 };
    if (inMouthMargin) return { color: [40, 62, 96], bright: 0.032 };

    // 4. Rosy blush cheeks
    const blushDist = Math.hypot((ax - 0.5) / 1.25, y + 0.1);
    if (blushDist < 0.13) {
      const boost = emotion === 'love' || emotion === 'excited' || emotion === 'laughing' ? 1.1 : 0.78;
      return { color: COLORS.rose, bright: boost * (1 - blushDist / 0.15) };
    }

    return null;
  }

  function evaluateEmotionFx(fxIdx, emotion, t) {
    const u = fxIdx / FX_COUNT;
    if (emotion === 'crying') {
      // Spaced falling blue dot teardrops below both eyes
      const side = fxIdx % 2 === 0 ? 1 : -1;
      const lane = Math.floor(fxIdx / 2) % 4;
      const drop = Math.floor(fxIdx / 8);
      const speed = 0.62 + lane * 0.08;
      const phase = ((t * speed + drop * 0.09 + lane * 0.23) % 1);
      return {
        active: true,
        x: side * (0.28 + lane * 0.038 + Math.sin(t * 3 + drop) * 0.015),
        y: 0.02 - phase * 1.18,
        z: 0.72 + (lane - 1.5) * 0.04,
        color: COLORS.ice,
        bright: (1 - phase * 0.65) * 1.15,
      };
    }

    if (emotion === 'laughing' || emotion === 'excited') {
      // Popping golden sparkles around head
      const burst = fxIdx % 16;
      const sub = Math.floor(fxIdx / 16);
      const angle = (burst / 16) * Math.PI * 2 + sub * 0.22;
      const cycle = (t * 0.85 + burst * 0.17 + sub * 0.08) % 1;
      const radius = 1.08 + cycle * 0.55;
      const star = Math.sin(cycle * Math.PI);
      return {
        active: true,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius * 0.88 + 0.12,
        z: 0.25 + Math.sin(angle * 3 + t) * 0.25,
        color: emotion === 'laughing' ? COLORS.gold : COLORS.mint,
        bright: star * 1.35,
      };
    }

    if (emotion === 'sleepy') {
      // 3 drifting spaced-dot 'Z' letters floating upward to the upper right
      const letterIdx = fxIdx % 3;
      const local = Math.floor(fxIdx / 3) / Math.floor(FX_COUNT / 3);
      const cycle = (t * 0.28 + letterIdx * 0.33) % 1;
      const scale = 0.14 + letterIdx * 0.055;
      const ox = 0.68 + cycle * 0.42 + Math.sin(t * 1.4 + letterIdx) * 0.06;
      const oy = 0.32 + cycle * 0.88;
      let lx = 0;
      let ly = 0;
      if (local < 0.33) {
        const s = local / 0.33;
        lx = lerp(-1, 1, s);
        ly = 1;
      } else if (local < 0.67) {
        const s = (local - 0.33) / 0.34;
        lx = lerp(1, -1, s);
        ly = lerp(1, -1, s);
      } else {
        const s = (local - 0.67) / 0.33;
        lx = lerp(-1, 1, s);
        ly = -1;
      }
      return {
        active: true,
        x: ox + lx * scale,
        y: oy + ly * scale,
        z: 0.45,
        color: COLORS.ice,
        bright: Math.sin(cycle * Math.PI) * 1.15,
      };
    }

    if (emotion === 'surprised') {
      // Crisp spaced-dot '!' floating beside head
      const ox = 1.06;
      const oy = 0.42 + Math.sin(t * 6) * 0.04;
      const isDot = u > 0.78;
      let lx = 0;
      let ly = 0;
      if (isDot) {
        const a = ((u - 0.78) / 0.22) * Math.PI * 2;
        const r = 0.055 * Math.sqrt((fxIdx % 7) / 6);
        lx = Math.cos(a) * r;
        ly = -0.34 + Math.sin(a) * r;
      } else {
        const s = u / 0.78;
        const col = (fxIdx % 3) - 1;
        lx = col * 0.028 * (0.65 + s * 0.55);
        ly = lerp(-0.18, 0.38, s);
      }
      return {
        active: true,
        x: ox + lx,
        y: oy + ly,
        z: 0.5,
        color: COLORS.gold,
        bright: 1.25,
      };
    }

    return { active: false, x: 0, y: 0, z: -1, color: [0, 0, 0], bright: 0 };
  }

  class DotPortfolioEngine {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      // Randomly pick Cute Cat or Reindeer on each page load
      this.character = Math.random() < 0.5 ? 'cat' : 'reindeer';
      this.charGeo = buildCharacterGeometry(this.character);
      this.thinkSphere = buildEqualAreaSphere(THINK_SPHERE_DOTS, 30);

      // Particle state buffers (conserved 6,600 dots)
      this.px = new Float32Array(TOTAL);
      this.py = new Float32Array(TOTAL);
      this.pz = new Float32Array(TOTAL);
      this.tx = new Float32Array(TOTAL);
      this.ty = new Float32Array(TOTAL);
      this.tz = new Float32Array(TOTAL);
      this.cr = new Float32Array(TOTAL);
      this.cg = new Float32Array(TOTAL);
      this.cb = new Float32Array(TOTAL);
      this.ca = new Float32Array(TOTAL);
      this.tr = new Float32Array(TOTAL);
      this.tg = new Float32Array(TOTAL);
      this.tb = new Float32Array(TOTAL);
      this.ta = new Float32Array(TOTAL);

      // Interactive state machine
      this.mode = 'character'; // 'character' | 'wave' | 'thinking'
      this.emotion = 'neutral';
      this.isChatting = false;
      this.isTyping = false;
      this.typingProgress = 0; // -1..1 horizontal gaze
      this.keystrokeBounce = 0;

      // Idle auto-cycle timers (7.5s Character -> 6.0s Flying Wave)
      this.idleCycleStart = performance.now();
      this.idlePaused = false;

      // Blend parameters (DESIGN.md §2.2)
      this.charBlend = 1;
      this.thinkBlend = 0;
      this.morphEnergy = 0;

      // 5 Thinking animations in rotation starting from a random offset per page load
      this.thinkIndex = Math.floor(Math.random() * 5);
      this.thinkStartedAt = 0;

      // Interactive Beacon & Lake ripples
      this.beaconOrigin = { x: 0, z: 0 };
      this.ripples = [
        { x: -0.35, z: 0.15, born: -1.4 },
        { x: 0.42, z: -0.1, born: -3.2 },
      ];
      this.lastAutoDrop = 0;

      // Cursor sway
      this.pointerX = 0;
      this.pointerY = 0;
      this.smoothPtrX = 0;
      this.smoothPtrY = 0;

      this.width = 0;
      this.height = 0;
      this.dpr = 1;
      this.rafId = null;

      this.initParticles();
      this.bindEvents();
      this.resize();

      if (this.reducedMotion) {
        this.renderFrame(performance.now(), true);
      } else {
        this.start();
      }
    }

    initParticles() {
      for (let i = 0; i < TOTAL; i++) {
        this.px[i] = this.charGeo.base[i * 3] * 0.42;
        this.py[i] = this.charGeo.base[i * 3 + 1] * 0.42 + 0.22;
        this.pz[i] = this.charGeo.base[i * 3 + 2] * 0.42;
        this.cr[i] = 120;
        this.cg[i] = 190;
        this.cb[i] = 248;
        this.ca[i] = 0.85;
      }
    }

    bindEvents() {
      window.addEventListener('resize', () => this.resize(), { passive: true });
      window.addEventListener(
        'pointermove',
        (e) => {
          if (!this.width || !this.height) return;
          this.pointerX = (e.clientX / this.width) * 2 - 1;
          this.pointerY = (e.clientY / this.height) * 2 - 1;
        },
        { passive: true },
      );

      // Interactive clicks for Beacon Surface (#2) and Lake Surface (#4)
      window.addEventListener('pointerdown', (e) => {
        if (this.mode !== 'thinking') return;
        const target = e.target;
        if (target && target.closest && target.closest('form, button, a, .thread')) return;
        const nx = (e.clientX / Math.max(1, this.width)) * 2 - 1;
        const ny = (e.clientY / Math.max(1, this.height)) * 2 - 1;
        if (this.thinkIndex === 2) {
          this.beaconOrigin.x = clamp(nx * 1.4, -1.5, 1.5);
          this.beaconOrigin.z = clamp(ny * 1.2, -1.2, 1.2);
        } else if (this.thinkIndex === 4) {
          this.ripples.push({
            x: clamp(nx * 1.4, -1.5, 1.5),
            z: clamp(ny * 1.1, -1.1, 1.1),
            born: performance.now() * 0.001,
          });
          if (this.ripples.length > 8) this.ripples.shift();
        }
      });
    }

    resize() {
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      if (this.reducedMotion) {
        this.renderFrame(performance.now(), true);
      }
    }

    // Public control hooks for chat-client.js
    getCharacter() {
      return this.character;
    }

    setChatting(active) {
      this.isChatting = Boolean(active);
      this.idlePaused = this.isChatting || this.isTyping;
      if (this.isChatting && this.mode === 'wave') {
        this.mode = 'character';
        this.morphEnergy = 1;
      }
      if (!this.isChatting && !this.isTyping && this.mode !== 'thinking') {
        this.idleCycleStart = performance.now();
        this.mode = 'character';
      }
      if (this.reducedMotion) this.renderFrame(performance.now(), true);
    }

    setTypingState({ typing, progress = 0, emotion = 'neutral', keystroke = false }) {
      this.isTyping = Boolean(typing);
      this.typingProgress = clamp(progress, -1, 1);
      if (this.mode !== 'thinking') {
        this.emotion = emotion;
      }
      if (this.isTyping) {
        this.idlePaused = true;
        if (this.mode === 'wave') {
          this.mode = 'character';
          this.morphEnergy = 1;
        }
        if (keystroke) {
          this.keystrokeBounce = Math.min(1, this.keystrokeBounce + 0.55);
        }
      } else if (!this.isChatting && this.mode !== 'thinking') {
        this.idlePaused = false;
        this.idleCycleStart = performance.now();
      }
      if (this.reducedMotion) this.renderFrame(performance.now(), true);
    }

    startThinking() {
      // Advance rotation across all 5 thinking animations (no back-to-back repeats)
      this.thinkIndex = (this.thinkIndex + 1) % 5;
      this.mode = 'thinking';
      this.thinkStartedAt = performance.now() * 0.001;
      this.morphEnergy = 1;
      document.body.classList.add('is-thinking');
      if (this.reducedMotion) this.renderFrame(performance.now(), true);
      return this.thinkIndex;
    }

    stopThinking(emotion = 'neutral') {
      this.mode = 'character';
      this.emotion = emotion || 'neutral';
      this.morphEnergy = 1;
      document.body.classList.remove('is-thinking');
      if (this.reducedMotion) this.renderFrame(performance.now(), true);
    }

    resetToIdle() {
      this.isChatting = false;
      this.isTyping = false;
      this.idlePaused = false;
      this.emotion = 'neutral';
      this.mode = 'character';
      this.idleCycleStart = performance.now();
      this.morphEnergy = 1;
      document.body.classList.remove('is-thinking');
      if (this.reducedMotion) this.renderFrame(performance.now(), true);
    }

    updateIdleCycle(nowMs) {
      if (this.idlePaused || this.isChatting || this.mode === 'thinking') return;
      const elapsed = nowMs - this.idleCycleStart;
      if (this.mode === 'character' && elapsed >= 7500) {
        this.mode = 'wave';
        this.idleCycleStart = nowMs;
        this.morphEnergy = 1;
      } else if (this.mode === 'wave' && elapsed >= 6000) {
        this.mode = 'character';
        this.idleCycleStart = nowMs;
        this.morphEnergy = 1;
      }
    }

    computeTargets(t) {
      if (this.mode === 'thinking') {
        this.computeThinkingTargets(t);
      } else if (this.mode === 'wave') {
        this.computeFlyingWaveTargets(t);
      } else {
        this.computeCharacterTargets(t);
      }
    }

    computeFlyingWaveTargets(t) {
      for (let r = 0; r < ROWS; r++) {
        const v = r / (ROWS - 1);
        for (let c = 0; c < COLS; c++) {
          const i = r * COLS + c;
          const u = c / (COLS - 1);
          const x = (u - 0.5) * 3.1;
          const zBase = (v - 0.5) * 1.9;
          const wave1 = Math.sin(x * 2.4 + t * 1.15) * 0.22;
          const wave2 = Math.cos(zBase * 3.1 - t * 0.9 + x * 0.8) * 0.16;
          const y = wave1 + wave2 + 0.08;
          const z = zBase * 0.85;

          this.tx[i] = x;
          this.ty[i] = y;
          this.tz[i] = z;

          const crest = clamp((wave1 + wave2 + 0.38) / 0.76, 0, 1);
          const col = twilightColor(u * 0.7 + crest * 0.3, crest);
          this.tr[i] = col[0];
          this.tg[i] = col[1];
          this.tb[i] = col[2];
          this.ta[i] = 0.24 + crest * 0.62;
        }
      }
    }

    computeCharacterTargets(t) {
      const scale = this.isChatting ? 0.24 : 0.42;
      const centerY = this.isChatting ? 0.64 : 0.26;
      const bounce = this.keystrokeBounce * 0.045 + Math.sin(t * 2.1) * 0.015;

      // Head pitch/yaw/roll: tilts downward toward input when typing
      const yaw = this.isTyping
        ? this.typingProgress * 0.28
        : this.smoothPtrX * 0.24 + Math.sin(t * 0.85) * 0.08;
      const pitch = this.isTyping
        ? 0.24 + this.keystrokeBounce * 0.06
        : -this.smoothPtrY * 0.14 + Math.cos(t * 0.7) * 0.04;
      const roll = this.isTyping ? this.typingProgress * -0.06 : Math.sin(t * 0.65) * 0.04;

      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const cr = Math.cos(roll);
      const sr = Math.sin(roll);

      const { base, meta, fxStart } = this.charGeo;
      const isReindeer = this.character === 'reindeer';

      for (let i = 0; i < TOTAL; i++) {
        const kind = meta[i];

        // Conserved back-pole emotion FX dots
        if (kind === 4) {
          const fx = evaluateEmotionFx(i - fxStart, this.emotion, t);
          if (fx.active) {
            this.tx[i] = fx.x * scale;
            this.ty[i] = fx.y * scale + centerY + bounce;
            this.tz[i] = fx.z * scale;
            this.tr[i] = fx.color[0];
            this.tg[i] = fx.color[1];
            this.tb[i] = fx.color[2];
            this.ta[i] = clamp(fx.bright * 0.9, 0, 1);
            continue;
          }
        }

        const bx = base[i * 3];
        const by = base[i * 3 + 1];
        const bz = base[i * 3 + 2];

        // Rotate in 3D (roll -> pitch -> yaw) so antlers & ears move cohesively in 3D
        const rx0 = bx * cr - by * sr;
        const ry0 = bx * sr + by * cr;
        const rz0 = bz;

        const ry1 = ry0 * cp - rz0 * sp;
        const rz1 = ry0 * sp + rz0 * cp;
        const rx1 = rx0;

        const rx = rx1 * cy + rz1 * sy;
        const ry = ry1;
        const rz = -rx1 * sy + rz1 * cy;

        this.tx[i] = rx * scale;
        this.ty[i] = ry * scale + centerY + bounce;
        this.tz[i] = rz * scale;

        // Soft front-lit volumetric diffuse shading (frontSoft^1.10) — zero outline/halo
        const frontSoft = Math.pow(clamp(rz * 0.55 + 0.45, 0, 1), 1.1);
        let rCol, gCol, bCol, alpha;

        if (kind === 2) {
          // Warm champagne-gold antlers
          rCol = COLORS.antlerGold[0];
          gCol = COLORS.antlerGold[1];
          bCol = COLORS.antlerGold[2];
          alpha = 0.25 + frontSoft * 0.72;
        } else if (kind === 1) {
          // Soft rose-pink inner ear dots
          rCol = COLORS.pinkInner[0];
          gCol = COLORS.pinkInner[1];
          bCol = COLORS.pinkInner[2];
          alpha = 0.22 + frontSoft * 0.72;
        } else if (kind === 3) {
          // Delicate outer dot whiskers
          rCol = 188;
          gCol = 222;
          bCol = 255;
          alpha = 0.18 + frontSoft * 0.55;
        } else {
          const face = evaluateFaceFeature(bx, by, bz, this.character, this.emotion, t);
          if (face) {
            rCol = face.color[0];
            gCol = face.color[1];
            bCol = face.color[2];
            alpha = face.bright <= 0.05 ? face.bright : clamp(frontSoft * face.bright, 0.12, 1);
          } else {
            const tw = twilightColor(bx * 0.45 + 0.5, by * 0.45 + 0.5);
            if (isReindeer) {
              // Subtle warm cocoa-tinted coat blended with twilight dot lighting
              rCol = lerp(tw[0], COLORS.cocoaTint[0], 0.42);
              gCol = lerp(tw[1], COLORS.cocoaTint[1], 0.36);
              bCol = lerp(tw[2], COLORS.cocoaTint[2], 0.32);
            } else {
              rCol = tw[0];
              gCol = tw[1];
              bCol = tw[2];
            }
            alpha = frontSoft * 0.84;
          }
        }

        if (kind === 4) {
          // Hidden at back pole until an emotion needs external FX particles
          alpha *= 0.18;
        }

        this.tr[i] = rCol;
        this.tg[i] = gCol;
        this.tb[i] = bCol;
        this.ta[i] = alpha;
      }
    }

    computeThinkingTargets(t) {
      const idx = this.thinkIndex;
      const centerY = this.isChatting ? 0.56 : 0.24;
      const scale = this.isChatting ? 0.62 : 1.0;

      if (idx === 0 || idx === 1) {
        // #1 Gemini 3 Dots OR #2 3-Body Spheres over shared 78x50 spacetime gravity-well grid
        const bodies = [];
        for (let b = 0; b < 3; b++) {
          if (idx === 0) {
            // Rapid tilted 3D circular orbit with sequential light pulses
            const a = t * 2.9 + (b * Math.PI * 2) / 3;
            const orbitR = 0.56 * scale;
            const ox = Math.cos(a) * orbitR;
            const oz = Math.sin(a) * orbitR;
            const oy = Math.sin(a) * 0.19 * scale + centerY;
            const pulse = 0.65 + 0.35 * Math.sin(t * 5.2 - b * 2.1);
            bodies.push({ x: ox, y: oy, z: oz, pulse });
          } else {
            // 3D figure-8 gravitational choreography
            const a = t * 2.35 + (b * Math.PI * 2) / 3;
            const ox = Math.sin(a) * 0.64 * scale;
            const oz = Math.sin(a * 2) * 0.34 * scale;
            const oy = Math.cos(a) * 0.2 * scale + centerY;
            const distCenter = Math.hypot(ox, oz);
            const pulse = 0.72 + 0.45 * Math.exp(-distCenter * distCenter * 8);
            bodies.push({ x: ox, y: oy, z: oz, pulse });
          }
        }

        // First 2,700 dots -> 3 spheres (900 dots each, r = 0.150)
        const rSphere = 0.15 * scale;
        let pIdx = 0;
        for (let b = 0; b < 3; b++) {
          const body = bodies[b];
          for (let j = 0; j < THINK_SPHERE_DOTS; j++, pIdx++) {
            const sp = this.thinkSphere[j];
            this.tx[pIdx] = body.x + sp.x * rSphere;
            this.ty[pIdx] = body.y + sp.y * rSphere;
            this.tz[pIdx] = body.z + sp.z * rSphere;
            const front = Math.pow(clamp(sp.z * 0.5 + 0.5, 0, 1), 1.1);
            const tw = twilightColor(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5);
            this.tr[pIdx] = lerp(tw[0], 235, body.pulse * 0.35);
            this.tg[pIdx] = lerp(tw[1], 246, body.pulse * 0.35);
            this.tb[pIdx] = 255;
            this.ta[pIdx] = clamp((0.28 + front * 0.68) * body.pulse, 0.12, 1);
          }
        }

        // Remaining 3,900 dots -> shared 78x50 bending spacetime gravity-well grid
        const gridY = centerY - 0.38 * scale;
        for (let r = 0; r < THINK_GRID_ROWS; r++) {
          const v = r / (THINK_GRID_ROWS - 1);
          for (let c = 0; c < THINK_GRID_COLS; c++, pIdx++) {
            const u = c / (THINK_GRID_COLS - 1);
            const gx = (u - 0.5) * 2.5 * scale;
            const gz = (v - 0.5) * 1.75 * scale;
            let dip = 0;
            let glow = 0;
            for (let b = 0; b < 3; b++) {
              const d2 = Math.pow(gx - bodies[b].x, 2) + Math.pow(gz - bodies[b].z, 2);
              const well = Math.exp(-d2 / (0.11 * scale * scale));
              dip += well * 0.26 * scale;
              glow += well * bodies[b].pulse;
            }
            this.tx[pIdx] = gx;
            this.ty[pIdx] = gridY - dip;
            this.tz[pIdx] = gz;
            const tw = twilightColor(u, clamp(glow, 0, 1));
            this.tr[pIdx] = tw[0];
            this.tg[pIdx] = tw[1];
            this.tb[pIdx] = tw[2];
            this.ta[pIdx] = clamp(0.18 + glow * 0.55, 0.12, 0.92);
          }
        }
        return;
      }

      if (idx === 2) {
        // #3 Beacon Surface — full 6,600-dot tilted 3D plane radiating expanding concentric waves
        const ox = this.beaconOrigin.x * scale;
        const oz = this.beaconOrigin.z * scale;
        for (let r = 0; r < ROWS; r++) {
          const v = r / (ROWS - 1);
          for (let c = 0; c < COLS; c++) {
            const i = r * COLS + c;
            const u = c / (COLS - 1);
            const x = (u - 0.5) * 2.85 * scale;
            const z = (v - 0.5) * 1.95 * scale;
            const d = Math.hypot(x - ox, z - oz);
            const wave = Math.sin(d * 10.5 - t * 4.4) * Math.exp(-d * 0.65);
            const coreGlow = Math.exp(-d * d * 18);
            const y = centerY - 0.14 * scale + wave * 0.16 * scale - z * 0.28;

            this.tx[i] = x;
            this.ty[i] = y;
            this.tz[i] = z;

            const crest = clamp(wave * 0.5 + 0.5 + coreGlow, 0, 1);
            const tw = twilightColor(u * 0.4 + crest * 0.6, crest);
            this.tr[i] = lerp(tw[0], 245, coreGlow * 0.75);
            this.tg[i] = lerp(tw[1], 250, coreGlow * 0.75);
            this.tb[i] = 255;
            this.ta[i] = clamp(0.16 + crest * 0.68 + coreGlow * 0.3, 0.1, 1);
          }
        }
        return;
      }

      if (idx === 3) {
        // #4 3D Frequency Waves — 22 layered parallel harmonic ribbons stacked in depth
        for (let rib = 0; rib < WAVE_RIBBONS; rib++) {
          const depthFrac = rib / (WAVE_RIBBONS - 1);
          const z = (depthFrac - 0.5) * 1.85 * scale;
          const freq = 2.6 + (rib % 5) * 0.55;
          const phase = t * (2.4 + (rib % 4) * 0.35) + rib * 0.42;
          for (let k = 0; k < WAVE_PER_RIBBON; k++) {
            const i = rib * WAVE_PER_RIBBON + k;
            const u = k / (WAVE_PER_RIBBON - 1);
            const x = (u - 0.5) * 2.9 * scale;
            const env = Math.sin(u * Math.PI);
            const yWave =
              (Math.sin(x * freq + phase) * 0.16 + Math.cos(x * freq * 1.9 - phase * 0.7) * 0.08) *
              env *
              scale;
            this.tx[i] = x;
            this.ty[i] = centerY + yWave + (depthFrac - 0.5) * 0.36 * scale;
            this.tz[i] = z;

            const crest = clamp(yWave / (0.22 * scale) * 0.5 + 0.5, 0, 1);
            const tw = twilightColor(depthFrac, crest);
            this.tr[i] = lerp(tw[0], 228, crest * 0.35);
            this.tg[i] = lerp(tw[1], 242, crest * 0.35);
            this.tb[i] = 255;
            this.ta[i] = clamp((0.22 + crest * 0.68) * (0.45 + 0.55 * (1 - depthFrac * 0.4)), 0.12, 0.98);
          }
        }
        return;
      }

      // #5 Lake Surface — low-angle shoreline perspective with swells, moonlit shimmer, ripples + splashes
      if (t - this.lastAutoDrop > 1.75) {
        this.lastAutoDrop = t;
        this.ripples.push({
          x: (Math.random() - 0.5) * 1.8,
          z: (Math.random() - 0.5) * 1.1,
          born: t,
        });
        if (this.ripples.length > 8) this.ripples.shift();
      }

      for (let r = 0; r < ROWS; r++) {
        // Foreshortened shoreline depth distribution (dense near horizon)
        const v = r / (ROWS - 1);
        const depthBias = Math.pow(v, 1.35);
        for (let c = 0; c < COLS; c++) {
          const i = r * COLS + c;
          const u = c / (COLS - 1);
          const x = (u - 0.5) * (2.6 + depthBias * 1.2) * scale;
          const z = lerp(-1.15, 0.95, depthBias) * scale;

          // Subtle swells
          let yOff = Math.sin(x * 1.8 + t * 1.1 + z * 2.2) * 0.028 * scale;
          let rippleGlow = 0;

          for (let k = 0; k < this.ripples.length; k++) {
            const rp = this.ripples[k];
            const age = t - rp.born;
            if (age < 0 || age > 4.2) continue;
            const d = Math.hypot(x - rp.x * scale, z - rp.z * scale);
            const front = age * 0.52 * scale;
            const ring = Math.exp(-Math.pow((d - front) / (0.065 * scale), 2));
            const decay = Math.exp(-age * 0.85);
            const splash =
              age < 0.35 && d < 0.055 * scale ? Math.sin((age / 0.35) * Math.PI) * 0.14 * scale : 0;
            yOff += (ring * Math.cos((d - front) * 26) * 0.055 * scale + splash) * decay;
            rippleGlow += (ring + splash * 5) * decay;
          }

          // Moonlit shimmer path down center
          const moonPath = Math.exp(-Math.pow(x / (0.34 * scale), 2)) * (0.45 + 0.55 * Math.sin(z * 14 - t * 2.2) * 0.5 + 0.5);
          const horizonY = centerY - 0.18 * scale;

          this.tx[i] = x;
          this.ty[i] = horizonY - depthBias * 0.44 * scale + yOff;
          this.tz[i] = z;

          const shimmer = clamp(moonPath * 0.55 + rippleGlow * 0.9, 0, 1);
          const tw = twilightColor(0.35 + shimmer * 0.65, 0.4 + shimmer * 0.6);
          this.tr[i] = lerp(tw[0], 246, shimmer * 0.65);
          this.tg[i] = lerp(tw[1], 250, shimmer * 0.65);
          this.tb[i] = 255;
          this.ta[i] = clamp(0.14 + (1 - depthBias * 0.35) * 0.32 + shimmer * 0.55, 0.08, 0.98);
        }
      }
    }

    renderFrame(nowMs, snapImmediately = false) {
      const t = nowMs * 0.001;
      this.updateIdleCycle(nowMs);

      // Ease camera pointer sway & keystroke bounce
      this.smoothPtrX = lerp(this.smoothPtrX, this.pointerX, 0.1);
      this.smoothPtrY = lerp(this.smoothPtrY, this.pointerY, 0.1);
      this.keystrokeBounce *= 0.84;

      // State blend rates (DESIGN.md §2.2: 0.28 per frame)
      const targetThink = this.mode === 'thinking' ? 1 : 0;
      const targetChar = this.mode === 'character' ? 1 : 0;
      this.thinkBlend = lerp(this.thinkBlend, targetThink, 0.28);
      this.charBlend = lerp(this.charBlend, targetChar, 0.28);
      this.morphEnergy *= 0.84;

      // Per-particle interpolation (0.42 morph -> 0.65 mid-settle -> 0.88 settled)
      const lerpRate = snapImmediately
        ? 1
        : this.morphEnergy > 0.35
          ? 0.42
          : this.morphEnergy > 0.08
            ? 0.65
            : 0.88;

      this.computeTargets(t);

      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const unit = Math.min(w, h) * 0.46;
      const cx = w * 0.5;
      const cy = h * 0.5;

      ctx.fillStyle = '#030407';
      ctx.fillRect(0, 0, w, h);

      const camX = this.smoothPtrX * 0.08;
      const camY = -this.smoothPtrY * 0.06;

      for (let i = 0; i < TOTAL; i++) {
        this.px[i] = lerp(this.px[i], this.tx[i], lerpRate);
        this.py[i] = lerp(this.py[i], this.ty[i], lerpRate);
        this.pz[i] = lerp(this.pz[i], this.tz[i], lerpRate);
        this.cr[i] = lerp(this.cr[i], this.tr[i], 0.28);
        this.cg[i] = lerp(this.cg[i], this.tg[i], 0.28);
        this.cb[i] = lerp(this.cb[i], this.tb[i], 0.28);
        this.ca[i] = lerp(this.ca[i], this.ta[i], 0.28);

        const alpha = this.ca[i];
        if (alpha < 0.025) continue;

        const z = this.pz[i];
        const depth = 2.45 - z;
        if (depth <= 0.2) continue;

        const proj = 2.05 / depth;
        const sx = cx + (this.px[i] - camX) * proj * unit;
        const sy = cy - (this.py[i] - camY) * proj * unit;

        if (sx < -6 || sx > w + 6 || sy < -6 || sy > h + 6) continue;

        const size = clamp(1.38 * proj, 0.85, 3.1);
        const r = Math.round(this.cr[i]);
        const g = Math.round(this.cg[i]);
        const b = Math.round(this.cb[i]);

        ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
        ctx.fillRect(sx - size * 0.5, sy - size * 0.5, size, size);
      }
    }

    start() {
      const loop = (now) => {
        this.renderFrame(now, false);
        this.rafId = window.requestAnimationFrame(loop);
      };
      this.rafId = window.requestAnimationFrame(loop);
    }
  }

  window.DotPortfolioEngine = DotPortfolioEngine;
})();
