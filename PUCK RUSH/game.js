/* ============================================================
   PUCK RUSH — Air Hockey
   Jeu 100% canvas, sans dépendance.
   ============================================================ */

(() => {
  'use strict';

  /* ------------------------------------------------------------
     Constantes
     ------------------------------------------------------------ */
  const W = 720;
  const H = 1080;
  const TAU = Math.PI * 2;

  const WALL = 36;          // épaisseur du cadre
  const RINK_R = 96;        // rayon des coins de la glace
  const GOAL_HALF = 112;    // demi-largeur de la cage
  const POST_R = 11;        // rayon des poteaux
  const PUCK_R = 23;
  const MALLET_R = 44;
  const WIN_SCORE = 7;

  const FIXED_DT = 1 / 120;
  const MAX_PUCK_SPEED = 2500;

  // Aim & shoot mechanic: catch a slow puck, hold left click to aim, release to shoot.
  const CATCH_SPEED = 600;       // max puck speed at contact for the puck to stick to the mallet
  const CATCH_MAX_DRIVE = 420;   // mallet speed toward the puck above which it is a real strike
  const CATCH_COOLDOWN = 0.45;   // seconds before the puck can be caught again after a shot
  const AIM_TIME_SCALE = 0.28;   // slow motion while aiming
  const AIM_CHARGE_TIME = 0.6;   // seconds to reach full shot power
  const AIM_SHOT_MIN = 1150;     // release speed with no charge
  const AIM_SHOT_MAX = 1780;     // release speed at full charge
  const AIM_RANGE = 1250;        // max displayed length of the aiming line (covers full-table shots)

  const COLORS = {
    player: '#2ee6ff',
    ai: '#ff3ea5',
    ice: '#08131f',
    post: '#dff6ff',
  };

  // Difficulty profiles.
  // - speed / react / err: mallet speed, delay between decisions, positioning noise.
  // - anticipate: how much of the puck's future travel the keeper predicts (1 = full prediction).
  // - aimErr: random aiming deviation on strikes in radians (0 = perfect aim).
  // - stepDeg / refine: coarse or fine search of the strike planner.
  // - maxBounces: bank shots allowed by the planner (0 = direct shots only).
  // - guard: whether the AI gets the automatic own-goal escape / deflection saves.
  const DIFFICULTIES = {
    easy: {
      label: 'Easy', speed: 340, react: 0.45, err: 520,
      anticipate: 0.25, aimErr: 0.14, stepDeg: 18, refine: false, maxBounces: 0, guard: false, name: 'Rookie',
    },
    normal: {
      label: 'Normal', speed: 780, react: 0.12, err: 50,
      anticipate: 1, aimErr: 0, stepDeg: 9, refine: true, maxBounces: 2, guard: true, name: 'Rival',
    },
    hard: {
      label: 'Hard', speed: 1080, react: 0.05, err: 22,
      anticipate: 1, aimErr: 0, stepDeg: 6, refine: true, maxBounces: 2, guard: true, name: 'Machine',
    },
  };

  const PLAYER_HOME = { x: W / 2, y: H - WALL - 178 };
  const AI_HOME = { x: W / 2, y: WALL + 178 };

  /* ------------------------------------------------------------
     Utilitaires
     ------------------------------------------------------------ */
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rand = (a, b) => a + Math.random() * (b - a);

  /* ------------------------------------------------------------
     Géométrie de la glace (rectangle aux coins arrondis)
     ------------------------------------------------------------ */
  // Keeps a circle of radius r inside the rounded rink.
  function clampRink(x, y, r) {
    let nx = clamp(x, WALL + r, W - WALL - r);
    let ny = clamp(y, WALL + r, H - WALL - r);
    const rad = RINK_R - r;
    if (rad <= 0) return { x: nx, y: ny };
    const cL = WALL + RINK_R;
    const cR = W - WALL - RINK_R;
    const cT = WALL + RINK_R;
    const cB = H - WALL - RINK_R;
    let cx = 0;
    let cy = 0;
    let corner = false;
    if (nx < cL && ny < cT) { cx = cL; cy = cT; corner = true; }
    else if (nx > cR && ny < cT) { cx = cR; cy = cT; corner = true; }
    else if (nx < cL && ny > cB) { cx = cL; cy = cB; corner = true; }
    else if (nx > cR && ny > cB) { cx = cR; cy = cB; corner = true; }
    if (corner) {
      const dx = nx - cx;
      const dy = ny - cy;
      const d = Math.hypot(dx, dy);
      if (d > rad) {
        nx = cx + (dx / d) * rad;
        ny = cy + (dy / d) * rad;
      }
    }
    return { x: nx, y: ny };
  }

  function insideRink(x, y, r) {
    const c = clampRink(x, y, r);
    return Math.abs(c.x - x) < 0.002 && Math.abs(c.y - y) < 0.002;
  }

  // Mallet centre limits: AI in the top half, player in the bottom half.
  function clampAI(x, y) {
    const p = clampRink(x, y, MALLET_R);
    return { x: p.x, y: Math.min(p.y, H / 2) };
  }

  function clampPlayer(x, y) {
    const p = clampRink(x, y, MALLET_R);
    return { x: p.x, y: Math.max(p.y, H / 2) };
  }

  // Outward unit normal of the rink boards when a circle of radius r is resting against
  // them at (x, y); null when the circle is in open ice (including the goal mouths).
  function rinkEdgeAt(x, y, r) {
    const eps = 0.05;
    const cL = WALL + RINK_R;
    const cR = W - WALL - RINK_R;
    const cT = WALL + RINK_R;
    const cB = H - WALL - RINK_R;
    const rad = RINK_R - r;

    const corner = (cx, cy, cond) => {
      if (!cond) return null;
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d < rad - eps || d < 0.001) return null;
      return { x: dx / d, y: dy / d };
    };

    let hit = corner(cL, cT, x <= cL + eps && y <= cT + eps);
    if (hit) return hit;
    hit = corner(cR, cT, x >= cR - eps && y <= cT + eps);
    if (hit) return hit;
    hit = corner(cL, cB, x <= cL + eps && y >= cB - eps);
    if (hit) return hit;
    hit = corner(cR, cB, x >= cR - eps && y >= cB - eps);
    if (hit) return hit;

    if (y > cT && y < cB) {
      if (x <= WALL + r + eps) return { x: -1, y: 0 };
      if (x >= W - WALL - r - eps) return { x: 1, y: 0 };
    }
    if (x > cL && x < cR && Math.abs(x - W / 2) >= GOAL_HALF) {
      if (y <= WALL + r + eps) return { x: 0, y: -1 };
      if (y >= H - WALL - r - eps) return { x: 0, y: 1 };
    }
    return null;
  }

  /* ------------------------------------------------------------
     État
     ------------------------------------------------------------ */
  const state = {
    mode: 'menu',           // menu | playing | paused | goal | countdown | over
    difficulty: 'normal',
    muted: false,
    musicEnabled: true,
    musicVolume: 0.45,
    scorePlayer: 0,
    scoreAI: 0,
    goalScorer: null,
    goalTimer: 0,
    goalFlash: 0,
    shake: 0,
    announce: null,
    postFlash: null,
    winner: null,
    time: 0,
    timeScale: 1,
    countdown: 0,
    countdownLast: 0,
    resumeMode: 'playing',
  };

  const puck = { x: W / 2, y: H / 2, vx: 0, vy: 0, trail: [] };

  const player = {
    x: PLAYER_HOME.x,
    y: PLAYER_HOME.y,
    vx: 0,
    vy: 0,
  };

  const ai = {
    x: AI_HOME.x,
    y: AI_HOME.y,
    vx: 0,
    vy: 0,
    tx: AI_HOME.x,
    ty: AI_HOME.y,
    think: 0,
    plan: null,
  };

  const pointer = { x: PLAYER_HOME.x, y: PLAYER_HOME.y };
  let activePointerId = null;

  // Aim & shoot state. When the puck is slow and touches the player's mallet it sticks
  // ("stuck"); holding left click then enters slow-motion aiming.
  const control = {
    stuck: false,
    aiming: false,
    pointerId: null,
    offsetX: 0,
    offsetY: -1,
    aimAngle: -Math.PI / 2,
    aimTime: 0,
    lift: 0,
    cooldown: 0,
    shotFx: null,
    touch: false,
    hintTime: 0,
    // After a shot the cursor has been dragged away to aim, so the mallet switches to
    // relative tracking (it stays put, then follows mouse deltas) until the cursor meets it again.
    relative: false,
    lastFieldX: 0,
    lastFieldY: 0,
  };

  const particles = [];

  /* ------------------------------------------------------------
     Réglages persistés
     ------------------------------------------------------------ */
  try {
    const savedDiff = localStorage.getItem('puckrush.difficulty');
    if (savedDiff && DIFFICULTIES[savedDiff]) state.difficulty = savedDiff;
    state.muted = localStorage.getItem('puckrush.muted') === '1';
    const savedMusic = localStorage.getItem('puckrush.music');
    if (savedMusic !== null) state.musicEnabled = savedMusic === '1';
    const savedVol = localStorage.getItem('puckrush.musicVolume');
    if (savedVol !== null && !Number.isNaN(Number(savedVol))) {
      state.musicVolume = Math.min(1, Math.max(0, Number(savedVol)));
    }
  } catch (err) {
    /* stockage indisponible, on ignore */
  }

  /* ------------------------------------------------------------
     Canvas
     ------------------------------------------------------------ */
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const overlay = document.getElementById('overlay');
  const scoreAiEl = document.getElementById('score-ai');
  const scorePlayerEl = document.getElementById('score-player');
  const soundBtn = document.getElementById('sound-btn');
  const hintEl = document.querySelector('.footer .hint');
  const HINT_DEFAULT = 'Move your mouse · hold left click on a slow puck to aim';

  function setFooterHint(text) {
    if (hintEl && hintEl.textContent !== text) hintEl.textContent = text;
  }

  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  /* ------------------------------------------------------------
     Audio ? sound effects synthesized with Web Audio (no files)
     ------------------------------------------------------------ */
  let audioCtx = null;
  let sfxBus = null;
  let sfxReverb = null;
  let noiseBuffer = null;
  let lastHitSound = 0;
  let lastWallSound = 0;
  let lastPostSound = 0;

  function initAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    buildSfxRig();
    updateMusicState();
  }

  function buildSfxRig() {
    if (!audioCtx || sfxBus) return;

    sfxBus = audioCtx.createGain();
    sfxBus.gain.value = 0.9;
    sfxBus.connect(audioCtx.destination);

    // Short room reverb for the bigger stingers.
    const rate = audioCtx.sampleRate;
    const length = Math.floor(rate * 1.5);
    const impulse = audioCtx.createBuffer(2, length, rate);
    for (let channel = 0; channel < 2; channel += 1) {
      const data = impulse.getChannelData(channel);
      for (let i = 0; i < length; i += 1) {
        const t = i / length;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2) * Math.min(1, i / (rate * 0.008));
      }
    }
    sfxReverb = audioCtx.createConvolver();
    sfxReverb.buffer = impulse;
    const wet = audioCtx.createGain();
    wet.gain.value = 0.75;
    sfxReverb.connect(wet);
    wet.connect(audioCtx.destination);

    // Shared white noise buffer for clicks, whooshes and impacts.
    const noiseLength = Math.floor(rate * 1.2);
    noiseBuffer = audioCtx.createBuffer(1, noiseLength, rate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < noiseLength; i += 1) data[i] = Math.random() * 2 - 1;
  }

  function sfxOutputRoute(node, pan, send) {
    let out = node;
    if (pan && audioCtx.createStereoPanner) {
      const panner = audioCtx.createStereoPanner();
      panner.pan.value = clamp(pan, -1, 1);
      out.connect(panner);
      out = panner;
    }
    out.connect(sfxBus);
    if (send > 0 && sfxReverb) {
      const sendGain = audioCtx.createGain();
      sendGain.gain.value = clamp(send, 0, 1);
      out.connect(sendGain);
      sendGain.connect(sfxReverb);
    }
  }

  // One-shot oscillator with exponential envelope, optional glide, filter and reverb send.
  function sfxTone(freq, dur, opts = {}) {
    if (!audioCtx || state.muted || !sfxBus) return;
    const {
      type = 'sine',
      vol = 0.1,
      attack = 0.006,
      delay = 0,
      glideTo = 0,
      glideTime = dur,
      pan = 0,
      send = 0,
      cutoff = 0,
      cutoffTo = 0,
      q = 1,
    } = opts;

    const t0 = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(16, freq), t0);
    if (glideTo) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(16, glideTo), t0 + Math.max(0.01, glideTime));
    }

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, vol), t0 + Math.max(0.002, Math.min(attack, dur * 0.5)));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    let head = osc;
    if (cutoff) {
      const filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = q;
      filter.frequency.setValueAtTime(cutoff, t0);
      if (cutoffTo) filter.frequency.exponentialRampToValueAtTime(Math.max(40, cutoffTo), t0 + dur);
      osc.connect(filter);
      head = filter;
    }

    head.connect(gain);
    sfxOutputRoute(gain, pan, send);
    osc.start(t0);
    osc.stop(t0 + dur + 0.04);
  }

  // One-shot filtered noise burst.
  function sfxNoise(dur, opts = {}) {
    if (!audioCtx || state.muted || !sfxBus || !noiseBuffer) return;
    const {
      vol = 0.08,
      attack = 0.004,
      delay = 0,
      type = 'bandpass',
      freq = 1200,
      freqTo = 0,
      q = 1,
      pan = 0,
      send = 0,
    } = opts;

    const t0 = audioCtx.currentTime + delay;
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;

    const filter = audioCtx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(30, freq), t0);
    if (freqTo) filter.frequency.exponentialRampToValueAtTime(Math.max(30, freqTo), t0 + dur);

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, vol), t0 + Math.max(0.001, Math.min(attack, dur * 0.5)));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(filter);
    filter.connect(gain);
    sfxOutputRoute(gain, pan, send);
    src.start(t0, Math.random() * 0.8);
    src.stop(t0 + dur + 0.04);
  }

  function sfxClick() {
    sfxTone(880, 0.055, { type: 'triangle', vol: 0.055, attack: 0.002, glideTo: 1320, glideTime: 0.035 });
    sfxTone(1760, 0.03, { type: 'sine', vol: 0.02, attack: 0.001, delay: 0.004 });
  }

  function sfxStart() {
    sfxNoise(0.34, { type: 'bandpass', freq: 500, freqTo: 4200, q: 1.3, vol: 0.05, attack: 0.05, send: 0.2 });
    sfxTone(523.25, 0.14, { type: 'triangle', vol: 0.085, attack: 0.004 });
    sfxTone(659.25, 0.14, { type: 'triangle', vol: 0.085, attack: 0.004, delay: 0.075 });
    sfxTone(1046.5, 0.26, { type: 'sine', vol: 0.08, attack: 0.005, delay: 0.15, send: 0.22 });
    sfxTone(196, 0.22, { type: 'sine', vol: 0.13, attack: 0.004, glideTo: 98, glideTime: 0.18 });
  }

  function sfxCountdown(step) {
    const freq = step === 1 ? 760 : step === 2 ? 620 : 500;
    sfxTone(freq, 0.13, { type: 'triangle', vol: 0.085, attack: 0.002, glideTo: freq * 1.2, glideTime: 0.09, send: 0.1 });
    sfxTone(freq * 2, 0.06, { type: 'sine', vol: 0.022, attack: 0.001, delay: 0.01, send: 0.08 });
  }

  function sfxCatch() {
    // Soft "tock" when the slow puck sticks to the mallet.
    sfxTone(250, 0.09, { type: 'sine', vol: 0.075, attack: 0.002, glideTo: 170, glideTime: 0.07 });
    sfxTone(740, 0.055, { type: 'triangle', vol: 0.028, attack: 0.001, glideTo: 940, glideTime: 0.04 });
  }

  function sfxAimStart() {
    // Rising two-note chime when slow motion begins.
    sfxTone(520, 0.16, { type: 'sine', vol: 0.055, attack: 0.01, glideTo: 880, glideTime: 0.13, send: 0.15 });
    sfxTone(1040, 0.1, { type: 'triangle', vol: 0.024, attack: 0.004, delay: 0.035, glideTo: 1560, glideTime: 0.09, send: 0.12 });
  }

  function sfxAimedShot(power) {
    const p = clamp(power, 0, 1);
    // Whoosh + punch + bright charge release.
    sfxNoise(0.28, { type: 'bandpass', freq: 900, freqTo: 4200, q: 1.3, vol: 0.085 + p * 0.04, attack: 0.02, send: 0.2 });
    sfxTone(180 + p * 40, 0.2, { type: 'sine', vol: 0.17 + p * 0.05, attack: 0.002, glideTo: 62, glideTime: 0.16 });
    sfxTone(660, 0.18, { type: 'triangle', vol: 0.07, attack: 0.002, glideTo: 1320, glideTime: 0.12, send: 0.2 });
    sfxTone(990, 0.24, { type: 'sine', vol: 0.04, attack: 0.003, delay: 0.02, glideTo: 1980, glideTime: 0.16, send: 0.25 });
  }

  function sfxHit(impact) {
    const now = performance.now();
    if (now - lastHitSound < 38) return;
    lastHitSound = now;

    const p = clamp(impact, 0, 1);
    const pitch = 0.94 + Math.random() * 0.12;

    // Low rubbery body.
    sfxTone((205 + p * 120) * pitch, 0.11 + p * 0.03, {
      type: 'sine',
      vol: 0.13 + p * 0.13,
      attack: 0.002,
      glideTo: (92 + p * 42) * pitch,
      glideTime: 0.085,
    });

    // Sharp "tock" transient.
    sfxNoise(0.032, {
      type: 'bandpass',
      freq: 1500 + p * 1300,
      q: 1.1,
      vol: 0.06 + p * 0.08,
      attack: 0.001,
      send: 0.05,
    });

    // Bright puck ring, louder on hard shots.
    sfxTone((760 + p * 280) * pitch, 0.05, {
      type: 'triangle',
      vol: 0.04 + p * 0.035,
      attack: 0.001,
      glideTo: 390,
      glideTime: 0.04,
    });

    if (p > 0.55) {
      sfxTone(92, 0.16, { type: 'sine', vol: 0.08 * p, attack: 0.003, glideTo: 55, glideTime: 0.12 });
    }
  }

  function sfxWall(impact) {
    const now = performance.now();
    if (now - lastWallSound < 50) return;
    lastWallSound = now;

    const p = clamp(impact, 0, 1);
    const pitch = 0.95 + Math.random() * 0.1;

    // Duller and shorter than a mallet hit: the puck bounces off the rail.
    sfxTone((150 + p * 55) * pitch, 0.085, {
      type: 'sine',
      vol: 0.09 + p * 0.075,
      attack: 0.002,
      glideTo: 78,
      glideTime: 0.07,
    });
    sfxNoise(0.045, { type: 'lowpass', freq: 1100 + p * 700, q: 0.7, vol: 0.045 + p * 0.045, attack: 0.001 });
    sfxTone((310 + p * 90) * pitch, 0.035, {
      type: 'triangle',
      vol: 0.028 + p * 0.02,
      attack: 0.001,
      glideTo: 170,
      glideTime: 0.03,
    });
  }

  function sfxPost(impact) {
    const now = performance.now();
    if (now - lastPostSound < 45) return;
    lastPostSound = now;

    const p = clamp(impact, 0, 1);
    const base = (720 + p * 170) * (0.97 + Math.random() * 0.06);
    const pan = -0.22 + Math.random() * 0.44;

    // Inharmonic partials of a struck metal post.
    const partials = [
      [1, 0.11 + p * 0.09, 0.5 + p * 0.2, 'sine'],
      [2.76, 0.06 + p * 0.05, 0.3 + p * 0.12, 'sine'],
      [5.4, 0.032 + p * 0.028, 0.19 + p * 0.07, 'sine'],
      [8.93, 0.016 + p * 0.016, 0.11 + p * 0.04, 'triangle'],
    ];
    partials.forEach(([ratio, vol, dur, type]) => {
      sfxTone(base * ratio, dur, { type, vol, attack: 0.001, pan, send: 0.22 });
    });

    // Mallet contact: tiny low thud + bright click.
    sfxTone(185, 0.055, { type: 'sine', vol: 0.05 + p * 0.04, attack: 0.002, glideTo: 120, glideTime: 0.05 });
    sfxNoise(0.025, { type: 'highpass', freq: 3600, q: 0.8, vol: 0.035 + p * 0.04, attack: 0.001, pan, send: 0.1 });
  }

  function sfxGoal() {
    // Rising whoosh, sub boom and a bright fanfare that matches the neon cage.
    sfxNoise(0.5, { type: 'bandpass', freq: 380, freqTo: 5200, q: 1.2, vol: 0.085, attack: 0.08, send: 0.3 });
    sfxTone(140, 0.55, { type: 'sine', vol: 0.26, attack: 0.004, glideTo: 44, glideTime: 0.45 });

    const arp = [523.25, 659.25, 783.99, 1046.5];
    arp.forEach((f, i) => {
      const delay = 0.03 + i * 0.07;
      sfxTone(f, 0.3, { type: 'triangle', vol: 0.085, attack: 0.003, delay, send: 0.25 });
      sfxTone(f * 2, 0.2, { type: 'sine', vol: 0.03, attack: 0.002, delay, send: 0.2 });
    });

    // Final chord held while the cage flashes.
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      sfxTone(f, 0.95, {
        type: 'sawtooth',
        vol: 0.032,
        attack: 0.02,
        delay: 0.3,
        cutoff: 2400,
        cutoffTo: 900,
        q: 1.2,
        pan: (i - 1.5) * 0.18,
        send: 0.4,
      });
    });
    sfxTone(1567.98, 0.7, { type: 'sine', vol: 0.028, attack: 0.005, delay: 0.3, send: 0.4 });
    sfxNoise(0.8, { type: 'highpass', freq: 5200, q: 0.7, vol: 0.035, attack: 0.06, delay: 0.28, send: 0.4 });
  }

  function sfxWin() {
    sfxTone(130.81, 0.6, { type: 'sine', vol: 0.24, attack: 0.005, glideTo: 65, glideTime: 0.5 });
    sfxNoise(0.6, { type: 'bandpass', freq: 500, freqTo: 6500, q: 1.1, vol: 0.07, attack: 0.1, send: 0.35 });

    // Victory motif in C major.
    const melody = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    const times = [0, 0.11, 0.22, 0.35, 0.52];
    melody.forEach((f, i) => {
      sfxTone(f, 0.32, { type: 'triangle', vol: 0.09, attack: 0.003, delay: times[i], send: 0.3 });
      sfxTone(f * 2, 0.22, { type: 'sine', vol: 0.032, attack: 0.002, delay: times[i], send: 0.25 });
    });

    // Closing chord and rising sparkle.
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      sfxTone(f, 1.3, {
        type: 'sawtooth',
        vol: 0.03,
        attack: 0.04,
        delay: 0.52,
        cutoff: 2200,
        cutoffTo: 800,
        q: 1.1,
        pan: (i - 1.5) * 0.2,
        send: 0.45,
      });
    });
    [1567.98, 2093, 2637.02].forEach((f, i) => {
      sfxTone(f, 0.55, { type: 'sine', vol: 0.03, attack: 0.004, delay: 0.68 + i * 0.11, pan: i % 2 ? 0.3 : -0.3, send: 0.45 });
    });
    sfxNoise(1.1, { type: 'highpass', freq: 5600, q: 0.7, vol: 0.035, attack: 0.12, delay: 0.5, send: 0.45 });
  }

  function sfxLose() {
    // Descending minor sigh, soft enough not to feel punishing.
    sfxTone(110, 1.35, { type: 'sine', vol: 0.13, attack: 0.08, glideTo: 73.42, glideTime: 1.2, send: 0.15 });
    sfxNoise(0.9, { type: 'bandpass', freq: 1400, freqTo: 180, q: 1.4, vol: 0.045, attack: 0.08, send: 0.3 });

    const melody = [440, 349.23, 293.66, 220];
    melody.forEach((f, i) => {
      const delay = 0.05 + i * 0.19;
      sfxTone(f, 0.42, { type: 'triangle', vol: 0.075, attack: 0.01, delay, send: 0.3 });
      sfxTone(f / 2, 0.46, { type: 'sine', vol: 0.055, attack: 0.012, delay, send: 0.2 });
    });
    sfxTone(164.81, 0.9, {
      type: 'sawtooth',
      vol: 0.028,
      attack: 0.06,
      delay: 0.62,
      cutoff: 700,
      cutoffTo: 260,
      q: 1.2,
      send: 0.35,
    });
  }

  /* ------------------------------------------------------------
     Music ? original score (music.js, Web Audio)
     ------------------------------------------------------------ */
  function musicEngine() {
    return window.PuckRushMusic || null;
  }

  function getMusicDuck() {
    // Keep the score out of the way while the puck is in play.
    if (state.mode === 'playing') return 0.32;
    if (state.mode === 'goal') return 0.42;
    if (state.mode === 'countdown') return 0.5;
    if (state.mode === 'paused') return 0.6;
    return 0.85;
  }

  function applyMusicVolume() {
    const engine = musicEngine();
    if (!engine || !audioCtx) return;
    engine.setVolume(state.musicVolume);
    engine.setDuck(getMusicDuck());
  }

  function startMusic() {
    const engine = musicEngine();
    if (!engine || !audioCtx || !state.musicEnabled || state.muted) return;
    engine.init(audioCtx);
    engine.setVolume(state.musicVolume);
    engine.setDuck(getMusicDuck());
    engine.start();
  }

  function stopMusic() {
    const engine = musicEngine();
    if (!engine) return;
    engine.stop(0.45);
  }

  function updateMusicState() {
    if (state.musicEnabled && !state.muted) startMusic();
    else stopMusic();
    applyMusicVolume();
  }

  function setMusicVolume(value) {
    state.musicVolume = clamp(Number(value), 0, 1);
    try {
      localStorage.setItem('puckrush.musicVolume', String(state.musicVolume));
    } catch (err) { /* ignore */ }
    applyMusicVolume();
  }

  function toggleMusic() {
    state.musicEnabled = !state.musicEnabled;
    try {
      localStorage.setItem('puckrush.music', state.musicEnabled ? '1' : '0');
    } catch (err) { /* ignore */ }
    if (state.musicEnabled) {
      initAudio();
      startMusic();
    } else {
      stopMusic();
    }
  }

  /* ------------------------------------------------------------
     HUD & overlays
     ------------------------------------------------------------ */
  function updateScoreUI(scorer) {
    scoreAiEl.textContent = String(state.scoreAI);
    scorePlayerEl.textContent = String(state.scorePlayer);

    if (scorer) {
      const el = scorer === 'player' ? scorePlayerEl : scoreAiEl;
      el.classList.remove('bump');
      void el.offsetWidth;
      el.classList.add('bump');
    }
  }

  function showOverlay(html) {
    overlay.innerHTML = html;
    overlay.classList.remove('hidden');
    overlay.removeAttribute('aria-hidden');
  }

  function hideOverlay() {
    overlay.classList.add('hidden');
    overlay.setAttribute('aria-hidden', 'true');
    const focused = document.activeElement;
    if (focused && overlay.contains(focused) && typeof focused.blur === 'function') {
      focused.blur();
    }
  }

  function menuHTML() {
    return `
      <div class="panel">
        <div class="kicker">Air Hockey Arcade</div>
        <h1 class="title">PUCK<span>RUSH</span></h1>
        <p class="text">Fast hands. Sharp angles. First to <strong>${WIN_SCORE}</strong> goals wins.</p>
        <div class="menu-actions">
          <button type="button" class="btn primary" data-action="start">Play</button>
          <button type="button" class="btn ghost" data-action="options">Options</button>
          <a class="btn ghost menu-link" href="../creations.html">← Back to site</a>
        </div>
        <p class="tip">Catch a slow puck with your mallet. Hold <strong>left click</strong> (or touch) to aim, release to shoot.</p>
      </div>
    `;
  }

  function optionsHTML() {
    const diffButtons = Object.entries(DIFFICULTIES)
      .map(([key, d]) => (
        `<button type="button" data-diff="${key}" class="${state.difficulty === key ? 'active' : ''}">${d.label}</button>`
      ))
      .join('');

    return `
      <div class="panel">
        <div class="kicker">Settings</div>
        <h2 class="subtitle">Options</h2>

        <div class="option-block">
          <div class="option-label">Difficulty</div>
          <div class="difficulty" role="group" aria-label="Difficulty">${diffButtons}</div>
        </div>

        <div class="option-block">
          <div class="option-label">Sound FX</div>
          <button type="button" class="btn ghost sound-toggle ${state.muted ? 'is-off' : ''}" data-action="toggle-sound">
            ${state.muted ? 'Sound FX: Off' : 'Sound FX: On'}
          </button>
        </div>

        <div class="option-block">
          <div class="option-label">Music</div>
          <button type="button" class="btn ghost sound-toggle ${!state.musicEnabled ? 'is-off' : ''}" data-action="toggle-music">
            ${state.musicEnabled ? 'Music: On' : 'Music: Off'}
          </button>
          <div class="volume-row">
            <span class="volume-caption">Volume</span>
            <input id="music-volume" class="volume-slider" type="range" min="0" max="100" value="${Math.round(state.musicVolume * 100)}" aria-label="Music volume">
            <span id="music-volume-value" class="volume-value">${Math.round(state.musicVolume * 100)}%</span>
          </div>
        </div>

        <div class="menu-actions">
          <button type="button" class="btn primary" data-action="start">Play</button>
          <button type="button" class="btn ghost" data-action="home">Back</button>
        </div>
      </div>
    `;
  }

  function pauseHTML() {
    return `
      <div class="panel compact">
        <div class="kicker">Paused</div>
        <h2 class="subtitle">Catch your breath</h2>
        <div class="row">
          <button type="button" class="btn primary" data-action="resume">Resume</button>
          <button type="button" class="btn ghost" data-action="menu">Menu</button>
        </div>
        <p class="tip" style="margin-top:14px;">Press <strong>Esc</strong> to return to menu</p>
        <a class="btn ghost menu-link" href="../creations.html" style="margin-top:10px;width:100%;">← Back to site</a>
      </div>
    `;
  }

  function overHTML() {
    const win = state.winner === 'player';
    return `
      <div class="panel">
        <div class="kicker">Game over</div>
        <h2 class="result ${win ? 'YOU WIN!' : 'YOU LOSE'}">${win ? 'YOU WIN!' : 'YOU LOSE'}</h2>
        <div class="final">
          <span class="p">${state.scorePlayer}</span>
          <span class="sep">:</span>
          <span class="a">${state.scoreAI}</span>
        </div>
        <div class="row">
          <button type="button" class="btn primary" data-action="restart">Play again</button>
          <button type="button" class="btn ghost" data-action="menu">Menu</button>
        </div>
        <a class="btn ghost menu-link" href="../creations.html" style="margin-top:10px;width:100%;">← Back to site</a>
      </div>
    `;
  }

  /* ------------------------------------------------------------
     Déroulement d'une partie
     ------------------------------------------------------------ */
  function resetPositions() {
    player.x = PLAYER_HOME.x;
    player.y = PLAYER_HOME.y;
    player.vx = 0;
    player.vy = 0;

    ai.x = AI_HOME.x;
    ai.y = AI_HOME.y;
    ai.vx = 0;
    ai.vy = 0;
    ai.tx = AI_HOME.x;
    ai.ty = AI_HOME.y;
    ai.think = 0;
    ai.plan = null;

    pointer.x = PLAYER_HOME.x;
    pointer.y = PLAYER_HOME.y;
  }

  function cancelAim() {
    const wasAiming = control.aiming;
    control.aiming = false;
    control.pointerId = null;
    control.aimTime = 0;
    state.timeScale = 1;
    if (wasAiming) {
      rebasePointerToMallet();
      control.hintTime = 0;
    }
    setFooterHint(HINT_DEFAULT);
  }

  function resetPuckControl() {
    control.stuck = false;
    control.aiming = false;
    control.pointerId = null;
    control.offsetX = 0;
    control.offsetY = -1;
    control.aimAngle = -Math.PI / 2;
    control.aimTime = 0;
    control.lift = 0;
    control.cooldown = 0;
    control.shotFx = null;
    control.hintTime = 0;
    control.touch = false;
    control.relative = false;
    pointer.x = player.x;
    pointer.y = player.y;
    control.lastFieldX = pointer.x;
    control.lastFieldY = pointer.y;
    state.timeScale = 1;
    setFooterHint(HINT_DEFAULT);
  }

  function resetPuckAt(x, y) {
    resetPuckControl();
    state.postFlash = null;
    puck.x = x;
    puck.y = y;
    puck.vx = 0;
    puck.vy = 0;
    puck.trail.length = 0;
  }

  function beginCountdown(seconds, resumeMode) {
    control.stuck = false;
    cancelAim();
    state.countdown = seconds;
    state.countdownLast = Math.ceil(seconds);
    state.resumeMode = resumeMode;
    state.mode = 'countdown';
    state.announce = null;
    hideOverlay();
    accumulator = 0;
    sfxCountdown(state.countdownLast);
    applyMusicVolume();
  }

  function startGame() {
    state.scorePlayer = 0;
    state.scoreAI = 0;
    state.winner = null;
    state.goalScorer = null;
    state.goalTimer = 0;
    state.goalFlash = 0;
    state.shake = 0;
    state.announce = null;
    state.postFlash = null;
    particles.length = 0;

    updateScoreUI();
    resetPositions();
    resetPuckAt(W / 2, H / 2);
    beginCountdown(3, 'playing');
  }

  function showMenu() {
    state.mode = 'menu';
    state.scorePlayer = 0;
    state.scoreAI = 0;
    state.winner = null;
    state.goalScorer = null;
    state.goalFlash = 0;
    state.shake = 0;
    state.announce = null;
    particles.length = 0;

    updateScoreUI();
    resetPositions();
    resetPuckAt(W / 2, H / 2);

    showOverlay(menuHTML());
    applyMusicVolume();
  }

  function showOptions() {
    state.mode = 'menu';
    showOverlay(optionsHTML());
  }

  function pauseGame() {
    if (state.mode !== 'playing') return;
    cancelAim();
    state.mode = 'paused';
    showOverlay(pauseHTML());
    applyMusicVolume();
  }

  function resumeGame() {
    if (state.mode !== 'paused') return;
    state.mode = 'playing';
    hideOverlay();
    applyMusicVolume();
  }

  function togglePause() {
    if (state.mode === 'playing') {
      pauseGame();
    } else if (state.mode === 'paused') {
      resumeGame();
    } else if (state.mode === 'menu' || state.mode === 'over') {
      startGame();
    }
  }

  function endGame() {
    state.mode = 'over';
    state.winner = state.scorePlayer > state.scoreAI ? 'player' : 'ai';
    control.stuck = false;
    cancelAim();
    state.shake = 12;
    state.goalScorer = null;
    state.goalTimer = 0;
    if (state.winner === 'player') sfxWin();
    else sfxLose();
    showOverlay(overHTML());
    applyMusicVolume();
  }

  function scoreGoal(scorer) {
    if (state.mode !== 'playing') return;

    state.mode = 'goal';
    state.postFlash = null;
    control.stuck = false;
    cancelAim();
    applyMusicVolume();
    state.goalScorer = scorer;
    state.goalTimer = 1.6;
    state.goalFlash = 1;
    state.shake = 16;

    if (scorer === 'player') state.scorePlayer += 1;
    else state.scoreAI += 1;
    updateScoreUI(scorer);

    // le palet finit sa course au fond de la cage
    puck.vx = 0;
    puck.vy = 0;
    puck.y = scorer === 'player' ? WALL - 6 : H - WALL + 6;
    puck.x = clamp(puck.x, W / 2 - GOAL_HALF + PUCK_R, W / 2 + GOAL_HALF - PUCK_R);
    puck.trail.length = 0;

    const fx = puck.x;
    const fy = scorer === 'player' ? WALL : H - WALL;
    const color = scorer === 'player' ? COLORS.player : COLORS.ai;
    burst(fx, fy, color, 48, 640);

    state.announce = {
      text: 'GOAL!',
      sub: scorer === 'player' ? 'You scored!' : 'CPU scored!',
      color,
      t: 1.6,
      dur: 1.6,
    };

    sfxGoal();
  }

  function nextRound() {
    const conceding = state.goalScorer === 'player' ? 'ai' : 'player';

    resetPuckAt(
      W / 2 + rand(-30, 30),
      conceding === 'ai' ? H / 2 - 150 : H / 2 + 150
    );

    ai.x = AI_HOME.x;
    ai.y = AI_HOME.y;
    ai.vx = 0;
    ai.vy = 0;
    ai.tx = AI_HOME.x;
    ai.ty = AI_HOME.y;
    ai.think = 0;
    ai.plan = null;

    state.goalScorer = null;
    beginCountdown(3, 'playing');
  }

  /* ------------------------------------------------------------
     Aim & shoot mechanic
     ------------------------------------------------------------ */
  // Keeps the held puck inside the rink. When the mallet squeezes it against a rail
  // or a rounded corner, the puck slides around the mallet instead of clipping out.
  function fitAttachedOffset(ox, oy, dist, mx, my) {
    if (insideRink(mx + ox * dist, my + oy * dist, PUCK_R)) return { x: ox, y: oy };

    const theta = Math.atan2(oy, ox);
    const step = Math.PI / 180;
    for (let k = 1; k <= 180; k += 1) {
      for (let s = -1; s <= 1; s += 2) {
        const a = theta + s * k * step;
        if (insideRink(mx + Math.cos(a) * dist, my + Math.sin(a) * dist, PUCK_R)) {
          return { x: Math.cos(a), y: Math.sin(a) };
        }
      }
    }
    return { x: 0, y: my < H / 2 ? 1 : -1 };
  }

  function updateAttachedPuck() {
    if (!control.stuck) return;
    const dist = MALLET_R + PUCK_R;
    const fit = fitAttachedOffset(control.offsetX, control.offsetY, dist, player.x, player.y);
    control.offsetX = fit.x;
    control.offsetY = fit.y;
    puck.x = player.x + fit.x * dist;
    puck.y = player.y + fit.y * dist;
    puck.vx = 0;
    puck.vy = 0;
  }

  function rebasePointerToMallet() {
    pointer.x = player.x;
    pointer.y = player.y;
    // Mouse keeps hovering far away after the drag: track it relatively. Touch and pen
    // leave the surface on release, so the next contact should map absolutely again.
    control.relative = !control.touch;
  }

  function aimPower() {
    return clamp(control.aimTime / AIM_CHARGE_TIME, 0, 1);
  }

  function catchPuck(nx, ny) {
    control.stuck = true;
    control.aiming = false;
    control.pointerId = null;

    const dist = MALLET_R + PUCK_R;
    const fit = fitAttachedOffset(nx, ny, dist, player.x, player.y);
    control.offsetX = fit.x;
    control.offsetY = fit.y;
    control.aimAngle = -Math.PI / 2;
    control.aimTime = 0;
    control.hintTime = 4.2;
    puck.vx = 0;
    puck.vy = 0;
    puck.trail.length = 0;
    updateAttachedPuck();

    sfxCatch();
    burst(puck.x, puck.y, COLORS.player, 6, 90);
    setFooterHint('Puck held - click and hold to aim, release to shoot');
  }

  function beginAim(pointerId, pointerType) {
    control.aiming = true;
    control.relative = false;
    control.pointerId = pointerId;
    control.aimTime = 0;
    control.hintTime = 0;
    control.touch = pointerType !== 'mouse';

    const dx = pointer.x - player.x;
    const dy = pointer.y - player.y;
    if (Math.hypot(dx, dy) > 46) control.aimAngle = Math.atan2(dy, dx);
    else control.aimAngle = -Math.PI / 2;

    sfxAimStart();
    burst(puck.x, puck.y, COLORS.player, 5, 80);
    setFooterHint(control.touch ? 'Drag to aim - release to shoot' : 'Move the mouse to aim - release to shoot');
  }

  function shootAimed() {
    if (!control.stuck) {
      cancelAim();
      return;
    }

    const power = aimPower();
    const speed = AIM_SHOT_MIN + (AIM_SHOT_MAX - AIM_SHOT_MIN) * power;
    const angle = control.aimAngle;
    const fx = puck.x;
    const fy = puck.y;

    control.stuck = false;
    control.aiming = false;
    control.pointerId = null;
    control.aimTime = 0;
    control.hintTime = 0;
    control.cooldown = CATCH_COOLDOWN;
    control.shotFx = { x: fx, y: fy, angle, power, t: 0.38, dur: 0.38 };
    state.timeScale = 1;
    // The cursor was dragged away to aim: keep the mallet where it is instead of
    // making it chase (and possibly bump) the puck that was just released.
    rebasePointerToMallet();

    puck.vx = Math.cos(angle) * speed;
    puck.vy = Math.sin(angle) * speed;
    capPuckSpeed();

    state.shake = Math.max(state.shake, 4 + power * 4);
    burst(fx, fy, COLORS.player, 14 + Math.round(power * 8), 260 + power * 220);
    sfxAimedShot(power);
    setFooterHint(HINT_DEFAULT);
  }

  // Real-time timers, aim direction smoothing, puck lift and slow motion.
  function updateControl(dt) {
    if (control.cooldown > 0) control.cooldown = Math.max(0, control.cooldown - dt);
    if (control.hintTime > 0) control.hintTime = Math.max(0, control.hintTime - dt);

    if (control.shotFx) {
      control.shotFx.t -= dt;
      if (control.shotFx.t <= 0) control.shotFx = null;
    }

    if (control.aiming) {
      control.aimTime = Math.min(AIM_CHARGE_TIME, control.aimTime + dt);

      const dx = pointer.x - player.x;
      const dy = pointer.y - player.y;
      if (dx * dx + dy * dy > 38 * 38) {
        const target = Math.atan2(dy, dx);
        let delta = target - control.aimAngle;
        delta = Math.atan2(Math.sin(delta), Math.cos(delta));
        control.aimAngle += delta * (1 - Math.exp(-dt * 28));
        control.aimAngle = Math.atan2(Math.sin(control.aimAngle), Math.cos(control.aimAngle));
      }

      // Ease into slow motion over a few frames.
      state.timeScale += (AIM_TIME_SCALE - state.timeScale) * Math.min(1, dt * 20);
      if (Math.abs(state.timeScale - AIM_TIME_SCALE) < 0.008) state.timeScale = AIM_TIME_SCALE;
    } else {
      state.timeScale = 1;
    }

    const liftTarget = control.aiming ? 1 : 0;
    control.lift += (liftTarget - control.lift) * Math.min(1, dt * (control.aiming ? 15 : 10));
    if (Math.abs(control.lift - liftTarget) < 0.002) control.lift = liftTarget;
  }

  /* ------------------------------------------------------------
     Entrées
     ------------------------------------------------------------ */
  function pointerToField(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * W,
      y: ((clientY - rect.top) / rect.height) * H,
    };
  }

  function handlePointer(e) {
    if (e.pointerType !== 'mouse' && activePointerId !== null && e.pointerId !== activePointerId) {
      return;
    }
    control.touch = e.pointerType !== 'mouse';
    const p = pointerToField(e.clientX, e.clientY);

    // While aiming, the pointer is the aim cursor in absolute field coordinates.
    if (control.aiming) {
      pointer.x = p.x;
      pointer.y = p.y;
      control.lastFieldX = p.x;
      control.lastFieldY = p.y;
      return;
    }

    // After a shot, track the mallet relatively so it does not jump to the aim cursor.
    if (control.relative && state.mode === 'playing') {
      let dx;
      let dy;
      if (e.pointerType === 'mouse' && typeof e.movementX === 'number' && typeof e.movementY === 'number') {
        const rect = canvas.getBoundingClientRect();
        dx = e.movementX * (W / rect.width);
        dy = e.movementY * (H / rect.height);
      } else {
        dx = p.x - control.lastFieldX;
        dy = p.y - control.lastFieldY;
      }
      // Guard against teleporting if the cursor re-enters the canvas after leaving it.
      const step = Math.hypot(dx, dy);
      if (step > 90) {
        dx *= 90 / step;
        dy *= 90 / step;
      }
      control.lastFieldX = p.x;
      control.lastFieldY = p.y;
      const next = clampPlayer(pointer.x + dx, pointer.y + dy);
      pointer.x = next.x;
      pointer.y = next.y;

      // The real cursor caught up with the mallet: resume direct (absolute) control.
      if (Math.hypot(p.x - player.x, p.y - player.y) <= 68) {
        control.relative = false;
        pointer.x = p.x;
        pointer.y = p.y;
      }
      return;
    }

    pointer.x = p.x;
    pointer.y = p.y;
    control.lastFieldX = p.x;
    control.lastFieldY = p.y;
  }

  canvas.addEventListener('pointerdown', (e) => {
    initAudio();
    if (e.pointerType !== 'mouse') activePointerId = e.pointerId;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      /* capture non supportée */
    }

    // Left click (or touch press) while the puck is stuck starts slow-motion aiming.
    if (e.button === 0 && state.mode === 'playing' && control.stuck && !control.aiming) {
      const p = pointerToField(e.clientX, e.clientY);
      pointer.x = p.x;
      pointer.y = p.y;
      control.lastFieldX = p.x;
      control.lastFieldY = p.y;
      beginAim(e.pointerId, e.pointerType);
    } else if (!control.aiming) {
      handlePointer(e);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    handlePointer(e);
  });

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  const releasePointer = (e) => {
    if (e.pointerId === activePointerId) activePointerId = null;
    if (control.aiming && e.pointerId === control.pointerId) {
      // Only the primary button (or a touch lift) fires the shot.
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // Use the release position for the final aim angle before shooting.
      handlePointer(e);
      shootAimed();
    }
  };
  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', (e) => {
    if (e.pointerId === activePointerId) activePointerId = null;
    if (control.aiming && e.pointerId === control.pointerId) cancelAim();
  });

  window.addEventListener('keydown', (e) => {
    initAudio();

    const code = e.code || '';
    const key = e.key || '';

    if (code === 'Space' || key === ' ' || key === 'Spacebar') {
      if (e.target && /^(BUTTON|INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      e.preventDefault();
      togglePause();
    } else if (code === 'KeyR' || key === 'r' || key === 'R') {
      if (state.mode !== 'menu') startGame();
    } else if (code === 'KeyM' || key === 'm' || key === 'M') {
      toggleMute();
    } else if (code === 'Escape' || key === 'Escape' || key === 'Esc') {
      if (state.mode === 'playing') {
        pauseGame();
      } else if (state.mode === 'paused') {
        showMenu();
      }
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.mode === 'playing') pauseGame();
  });

  window.addEventListener('blur', () => {
    if (state.mode === 'playing') pauseGame();
  });

  overlay.addEventListener('click', (e) => {
    const diffBtn = e.target.closest('[data-diff]');
    if (diffBtn) {
      state.difficulty = diffBtn.dataset.diff;
      try {
        localStorage.setItem('puckrush.difficulty', state.difficulty);
      } catch (err) { /* ignore */ }
      overlay.querySelectorAll('[data-diff]').forEach((btn) => {
        btn.classList.toggle('active', btn === diffBtn);
      });
      sfxClick();
      return;
    }

    const btn = e.target.closest('[data-action]');
    if (!btn) return;

    initAudio();
    sfxClick();

    switch (btn.dataset.action) {
      case 'start':
      case 'restart':
        startGame();
        break;
      case 'resume':
        resumeGame();
        break;
      case 'menu':
      case 'home':
        showMenu();
        break;
      case 'options':
        showOptions();
        break;
      case 'toggle-sound':
        toggleMute();
        showOptions();
        break;
      case 'toggle-music':
        toggleMusic();
        showOptions();
        break;
      default:
        break;
    }
  });

  overlay.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'music-volume') {
      setMusicVolume(Number(e.target.value) / 100);
      const label = overlay.querySelector('#music-volume-value');
      if (label) label.textContent = `${Math.round(state.musicVolume * 100)}%`;
      const musicBtn = overlay.querySelector('[data-action="toggle-music"]');
      if (musicBtn) {
        musicBtn.textContent = state.musicEnabled ? 'Music: On' : 'Music: Off';
        musicBtn.classList.toggle('is-off', !state.musicEnabled);
      }
    }
  });

  function toggleMute() {
    state.muted = !state.muted;
    try {
      localStorage.setItem('puckrush.muted', state.muted ? '1' : '0');
    } catch (err) { /* ignore */ }
    updateSoundButton();
    updateMusicState();
    if (!state.muted) sfxClick();
  }

  function updateSoundButton() {
    soundBtn.classList.toggle('muted', state.muted);
    soundBtn.setAttribute('aria-label', state.muted ? 'Unmute sound' : 'Mute sound');
    soundBtn.title = state.muted ? 'Unmute sound' : 'Mute sound';
  }

  soundBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    initAudio();
    toggleMute();
    soundBtn.blur();
  });

  /* ------------------------------------------------------------
     Particules
     ------------------------------------------------------------ */
  function burst(x, y, color, count, power) {
    const maxParticles = 420;
    if (particles.length > maxParticles) {
      particles.splice(0, particles.length - maxParticles);
    }

    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = power * rand(0.2, 1);
      const ttl = rand(0.35, 0.95);
      particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        ttl,
        life: ttl,
        size: rand(1.2, 3.6),
        color,
      });
    }
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const drag = Math.pow(0.1, dt);
      p.vx *= drag;
      p.vy *= drag;
    }
  }

  /* ------------------------------------------------------------
     Physique — palette du joueur
     ------------------------------------------------------------ */
  function updatePlayer(dt) {
    // The mallet is locked while aiming so the pointer can be moved freely around it.
    if (control.aiming) {
      player.vx = 0;
      player.vy = 0;
      return;
    }

    const prevX = player.x;
    const prevY = player.y;

    const target = clampPlayer(pointer.x, pointer.y);
    const tx = target.x;
    const ty = target.y;

    const dx = tx - player.x;
    const dy = ty - player.y;
    const dist = Math.hypot(dx, dy);
    const maxStep = 3200 * dt;

    if (dist > 0.001) {
      const k = Math.min(1, maxStep / dist);
      player.x += dx * k;
      player.y += dy * k;
    }

    player.vx = (player.x - prevX) / dt;
    player.vy = (player.y - prevY) / dt;

    const speed = Math.hypot(player.vx, player.vy);
    if (speed > 3600) {
      player.vx = (player.vx / speed) * 3600;
      player.vy = (player.vy / speed) * 3600;
    }
  }

  /* ------------------------------------------------------------
     Physique — IA
     ------------------------------------------------------------ */
  // Strike planner. The AI only hits the puck along directions where:
  // - the contact point behind the puck and a short run-up both fit inside its own court,
  //   so it can line up on the correct side instead of pressing the puck from the wrong one;
  // - the predicted path (aim ray, rounded-corner rebounds included) never ends in its own
  //   goal, and for a puck resting on the boards the first rebound has enough sideways
  //   speed to slide it along the rail instead of pinning it in place.
  // Among the valid directions it picks the one that progresses furthest toward (or into)
  // the player's goal. The own-goal guard in collidePuckMallet stays as a last resort.
  const AI_CONTACT = PUCK_R + MALLET_R;
  const AI_RUNUP = 68;
  const AI_RUNUP_SHORT = 30;

  function aiSpotOK(x, y, tol = 0.9) {
    const c = clampAI(x, y);
    return Math.abs(c.x - x) <= tol && Math.abs(c.y - y) <= tol;
  }

  // Closest approach of segment A→B to the puck, with the curve parameter of that point.
  function segmentToPuck(ax, ay, bx, by) {
    const vx = bx - ax;
    const vy = by - ay;
    const l2 = vx * vx + vy * vy;
    const t = l2 > 1e-6 ? clamp(((puck.x - ax) * vx + (puck.y - ay) * vy) / l2, 0, 1) : 0;
    const cx = ax + vx * t;
    const cy = ay + vy * t;
    return { d: Math.hypot(cx - puck.x, cy - puck.y), t };
  }

  function aiEvaluateStrike(angle) {
    const nx = Math.cos(angle);
    const ny = Math.sin(angle);

    // Only pucks pinned on the top boards are struck with an upward tilt (the rail rebound
    // is what slides them sideways). Everything else is hit level or toward the player's
    // half, never back toward our own net where a deflection could turn into an own goal.
    const topPinned = puck.y <= WALL + PUCK_R + 36;
    if (!topPinned && ny < -0.04) return null;

    // Contact point behind the puck and run-up point behind it.
    const bx = puck.x - nx * AI_CONTACT;
    const by = puck.y - ny * AI_CONTACT;
    if (!aiSpotOK(bx, by, 0.9)) return null;

    let runX = bx - nx * AI_RUNUP;
    let runY = by - ny * AI_RUNUP;
    let fullRun = true;
    if (!aiSpotOK(runX, runY, 1.1)) {
      fullRun = false;
      runX = bx - nx * AI_RUNUP_SHORT;
      runY = by - ny * AI_RUNUP_SHORT;
      if (!aiSpotOK(runX, runY, 1.1)) return null;
    }

    // Puck resting on the boards: make sure the rebound really slides it along the rail.
    // A near-radial push would only squeeze it into the corner/rail.
    const edge = rinkEdgeAt(puck.x, puck.y, PUCK_R);
    if (edge) {
      const out = nx * edge.x + ny * edge.y;
      if (out > 0 && Math.sqrt(Math.max(0, 1 - out * out)) < 0.38) return null;
    }

    const path = computeAimPath(puck.x, puck.y, angle);
    if (path.goal) return null; // never shoot toward our own net
    // Lower difficulties stick to direct shots (rail escapes for a pinned puck are still allowed).
    const maxBounces = DIFFICULTIES[state.difficulty].maxBounces;
    if (!topPinned && path.bounces.length > maxBounces) return null;

    let score;
    if (path.ownGoal) {
      // Aim for the side of the net away from the player's paddle instead of the middle.
      const openSide = player.x < W / 2 ? 1 : -1;
      const openX = W / 2 + openSide * GOAL_HALF * 0.62;
      const accuracy = Math.max(0, 1 - Math.abs(path.end.x - openX) / (GOAL_HALF * 1.2));
      score = 6000 + accuracy * 420 - Math.abs(path.end.x - W / 2) * 0.1;
    } else {
      const end = path.end;
      score = end.y;
      if (end.y > H * 0.6) score += 420;
      if (end.y < 240) score -= 260;
      score += Math.min(160, Math.abs(end.x - W / 2) * 0.5);
    }
    if (fullRun) score += 50;

    // Prefer setups that do not require walking through the puck.
    const setup = segmentToPuck(ai.x, ai.y, runX, runY);
    if (setup.d < AI_CONTACT + 6 && setup.t < 0.92) score -= 180;

    return { angle, nx, ny, bx, by, runX, runY, fullRun, score };
  }

  function aiPickStrikePlan() {
    const diff = DIFFICULTIES[state.difficulty];
    let best = null;
    for (let deg = 0; deg < 360; deg += diff.stepDeg) {
      const cand = aiEvaluateStrike((deg * Math.PI) / 180);
      if (cand && (!best || cand.score > best.score)) best = cand;
    }
    if (!best) return null;

    // Refine around the winner on Normal and Hard; Easy keeps the coarse grid.
    if (diff.refine) {
      for (let off = -diff.stepDeg; off <= diff.stepDeg; off += 1.5) {
        const cand = aiEvaluateStrike(best.angle + (off * Math.PI) / 180);
        if (cand && cand.score > best.score) best = cand;
      }
    }

    // Lower difficulties add a random aiming deviation, kept only if the shot is still legal.
    if (diff.aimErr > 0) {
      const noisy = aiEvaluateStrike(best.angle + rand(-diff.aimErr, diff.aimErr));
      if (noisy) best = noisy;
    }

    return {
      angle: best.angle,
      nx: best.nx,
      ny: best.ny,
      bx: best.bx,
      by: best.by,
      runX: best.runX,
      runY: best.runY,
      fullRun: best.fullRun,
      px: puck.x,
      py: puck.y,
      at: performance.now(),
      stage: 'setup',
    };
  }

  function aiPlanFresh(plan) {
    if (!plan) return false;
    if (performance.now() - plan.at > 1300) return false;
    if (Math.hypot(puck.x - plan.px, puck.y - plan.py) > 24) return false;
    if (Math.hypot(puck.vx, puck.vy) > 760) return false;
    return true;
  }

  // Steers around the puck when the straight line to a setup point would go through it
  // (otherwise the AI would knock the puck from the wrong side, e.g. toward its own goal).
  function aiGoAround(tx, ty) {
    const radius = AI_CONTACT + 26;
    const aA = Math.atan2(ai.y - puck.y, ai.x - puck.x);
    const aU = Math.atan2(ty - puck.y, tx - puck.x);
    let delta = Math.atan2(Math.sin(aU - aA), Math.cos(aU - aA));
    if (Math.abs(delta) < 1e-3) delta = Math.PI;
    const primary = delta >= 0 ? 1 : -1;
    for (let s = 0; s < 2; s += 1) {
      const dir = s === 0 ? primary : -primary;
      for (let deg = 30; deg <= 150; deg += 30) {
        const a = aA + dir * (deg * Math.PI) / 180;
        const wx = puck.x + Math.cos(a) * radius;
        const wy = puck.y + Math.sin(a) * radius;
        if (!aiSpotOK(wx, wy, 1.5)) continue;
        const seg = segmentToPuck(ai.x, ai.y, wx, wy);
        if (seg.d < AI_CONTACT + 3 && seg.t < 0.94) continue;
        return { x: wx, y: wy };
      }
    }
    return { x: tx, y: ty };
  }

  function aiSteerTo(tx, ty) {
    const seg = segmentToPuck(ai.x, ai.y, tx, ty);
    if (seg.d < AI_CONTACT + 12 && seg.t < 0.94) return aiGoAround(tx, ty);
    return { x: tx, y: ty };
  }

  // Moves the active plan forward: travel to the run-up point, then drive through the puck.
  function aiServicePlan() {
    const plan = ai.plan;
    if (!plan) return;

    if (plan.stage === 'setup') {
      const d = Math.hypot(plan.runX - ai.x, plan.runY - ai.y);
      if (d > 2.5) {
        const w = aiSteerTo(plan.runX, plan.runY);
        ai.tx = w.x;
        ai.ty = w.y;
        return;
      }
      plan.stage = 'strike';
    }

    // Drive through the puck along the planned line. The target may sit outside the court;
    // the mallet then keeps pushing up to the boards along that line.
    const through = clampAI(
      puck.x + plan.nx * (AI_CONTACT + 58),
      puck.y + plan.ny * (AI_CONTACT + 58)
    );
    ai.tx = through.x;
    ai.ty = through.y;
  }

  function computeAITarget() {
    const diff = DIFFICULTIES[state.difficulty];
    const defenseY = WALL + 150;
    const goalX = W / 2;

    // A valid strike plan keeps running until the puck moves, is hit away, or times out.
    if (aiPlanFresh(ai.plan)) return;
    ai.plan = null;

    if (puck.y < H / 2 + 30) {
      const incoming = puck.vy < -40;

      if (incoming) {
        let tx;
        let ty;
        if (puck.y > defenseY + 10) {
          const t = (defenseY - puck.y) / puck.vy;
          const predictedX = puck.x + puck.vx * t;
          // Easy tracks where the puck is now; Normal/Hard anticipate the full trajectory.
          tx = puck.x + (predictedX - puck.x) * diff.anticipate;
          ty = defenseY;
        } else if (puck.y > WALL + MALLET_R) {
          // Already past the defensive line: get above it (goal side) so the hit sends
          // it back down instead of pushing it into the net.
          tx = puck.x;
          ty = puck.y - 26;
        } else {
          // Too deep to get behind: hold the middle and let the guard sort it out.
          tx = goalX;
          ty = defenseY;
        }
        tx += rand(-diff.err, diff.err) * 0.35;
        ty += rand(-diff.err, diff.err) * 0.18;
        const pos = clampAI(tx, ty);
        ai.tx = pos.x;
        ai.ty = pos.y;
        return;
      }

      const speed = Math.hypot(puck.vx, puck.vy);
      if (speed <= 760) {
        ai.plan = aiPickStrikePlan();
        if (ai.plan) return;

        // No clean strike available: hover goal-side of the puck and wait for a better ball.
        const hold = clampAI(puck.x, puck.y - AI_CONTACT - 28);
        ai.tx = hold.x;
        ai.ty = hold.y;
        return;
      }

      // Puck racing away from a shot: recover to a central position.
      const home = clampAI(goalX + (puck.x - goalX) * 0.5, AI_HOME.y);
      ai.tx = home.x;
      ai.ty = home.y;
      return;
    }

    const pos = clampAI(
      goalX + (puck.x - goalX) * 0.5 + rand(-diff.err, diff.err) * 0.5,
      AI_HOME.y + rand(-diff.err * 0.6, diff.err * 0.6) * 0.5
    );
    ai.tx = pos.x;
    ai.ty = pos.y;
  }

  function updateAI(dt) {
    const diff = DIFFICULTIES[state.difficulty];

    ai.think -= dt;
    if (ai.think <= 0) {
      ai.think = diff.react * rand(0.75, 1.3);
      computeAITarget();
    }
    if (ai.plan) aiServicePlan();

    const prevX = ai.x;
    const prevY = ai.y;
    const dx = ai.tx - ai.x;
    const dy = ai.ty - ai.y;
    const dist = Math.hypot(dx, dy);

    if (dist > 0.5) {
      const step = Math.min(dist, diff.speed * dt);
      ai.x += (dx / dist) * step;
      ai.y += (dy / dist) * step;
    }

    const clamped = clampAI(ai.x, ai.y);
    ai.x = clamped.x;
    ai.y = clamped.y;

    ai.vx = (ai.x - prevX) / dt;
    ai.vy = (ai.y - prevY) / dt;
  }

  /* ------------------------------------------------------------
     Physique — palet
     ------------------------------------------------------------ */
  function capPuckSpeed() {
    const speed = Math.hypot(puck.vx, puck.vy);
    if (speed > MAX_PUCK_SPEED) {
      puck.vx = (puck.vx / speed) * MAX_PUCK_SPEED;
      puck.vy = (puck.vy / speed) * MAX_PUCK_SPEED;
    }
  }

  function updatePuck(dt) {
    puck.x += puck.vx * dt;
    puck.y += puck.vy * dt;

    const damp = Math.pow(0.9994, dt * 120);
    puck.vx *= damp;
    puck.vy *= damp;

    const speed = Math.hypot(puck.vx, puck.vy);
    if (speed < 4) {
      puck.vx = 0;
      puck.vy = 0;
    } else {
      capPuckSpeed();
    }
  }

  /* ------------------------------------------------------------
     Collisions
     ------------------------------------------------------------ */
  function collidePuckMallet(m, who) {
    const dx = puck.x - m.x;
    const dy = puck.y - m.y;
    const minDist = PUCK_R + MALLET_R;
    const distSq = dx * dx + dy * dy;
    if (distSq >= minDist * minDist) return;

    const dist = Math.sqrt(distSq);
    let nx;
    let ny;

    if (dist < 0.0001) {
      nx = 0;
      ny = puck.y < m.y ? -1 : 1;
    } else {
      nx = dx / dist;
      ny = dy / dist;
    }

    if (who === 'player') {
      if (control.stuck) return;

      // A slow puck that meets a mallet which is not swinging into it sticks to the mallet.
      // Swinging into a slow puck (drive above the threshold) remains a normal strike.
      if (state.mode === 'playing' && control.cooldown <= 0) {
        const speed = Math.hypot(puck.vx, puck.vy);
        const drive = Math.max(0, m.vx * nx + m.vy * ny);
        if (speed <= CATCH_SPEED && drive <= CATCH_MAX_DRIVE) {
          catchPuck(nx, ny);
          return;
        }
      }
    } else if (control.stuck) {
      // The AI can knock the puck loose if it reaches it while held.
      control.stuck = false;
      cancelAim();
      control.cooldown = CATCH_COOLDOWN;
    }

    // Own-goal guard: if the AI mallet sits below a puck in its own goal mouth, the
    // geometric push would send it into the net. Scoop it sideways and down instead.
    if (
      who === 'ai' &&
      DIFFICULTIES[state.difficulty].guard &&
      ny < -0.05 &&
      puck.y < WALL + 132 &&
      Math.abs(puck.x - W / 2) < GOAL_HALF + PUCK_R
    ) {
      const side = puck.x < W / 2 ? -1 : 1;
      const cx = side * 0.866;
      const cy = 0.5;
      const drive = Math.max(0, m.vx * cx + m.vy * cy);
      const speed = Math.min(900, 460 + drive * 0.6);
      const clearPos = clampRink(m.x + cx * minDist, m.y + cy * minDist, PUCK_R);
      const fromX = puck.x;
      const fromY = puck.y;
      puck.x = clearPos.x;
      puck.y = clearPos.y;
      puck.vx = cx * speed;
      puck.vy = cy * speed;
      capPuckSpeed();
      sfxHit(clamp(speed / 1800, 0, 1));
      state.shake = Math.max(state.shake, 1.6);
      burst(fromX, fromY, COLORS.ai, 6, 170);
      burst(puck.x, puck.y, COLORS.ai, 7, 200);
      return;
    }

    // Repousse le palet hors de la palette.
    puck.x = m.x + nx * minDist;
    puck.y = m.y + ny * minDist;

    const relVx = puck.vx - m.vx;
    const relVy = puck.vy - m.vy;
    const vn = relVx * nx + relVy * ny;

    let impact = 0;

    if (vn < 0) {
      const restitution = 1.0;
      const impulse = -(1 + restitution) * vn;
      puck.vx += impulse * nx;
      puck.vy += impulse * ny;
      impact = Math.abs(vn);
    }

    // L'élan de la palette est transmis au palet.
    const drive = Math.max(0, m.vx * nx + m.vy * ny);
    if (drive > 0) {
      puck.vx += nx * drive * 0.8;
      puck.vy += ny * drive * 0.8;
      impact = Math.max(impact, drive);
    }

    // Évite qu'un palet reste collé ou parte trop mou.
    const outSpeed = puck.vx * nx + puck.vy * ny;
    const minOut = 90;
    if (outSpeed < minOut) {
      puck.vx += nx * (minOut - outSpeed);
      puck.vy += ny * (minOut - outSpeed);
    }

    capPuckSpeed();

    // Deflection guard: if this contact would send the puck into our own net (directly
    // or after banking off a rail), deflect it down and wide instead.
    if (who === 'ai' && DIFFICULTIES[state.difficulty].guard && state.mode === 'playing' && puck.vy < -40) {
      const future = computeAimPath(puck.x, puck.y, Math.atan2(puck.vy, puck.vx));
      if (future.goal) {
        const side = puck.x < W / 2 ? -1 : 1;
        const speed = clamp(Math.hypot(puck.vx, puck.vy) * 0.55, 520, 980);
        puck.vx = side * speed * 0.78;
        puck.vy = speed * 0.62;
        capPuckSpeed();
        impact = Math.max(impact, 500);
      }
    }

    if (impact > 60) {
      const strength = clamp(impact / 1800, 0, 1);
      sfxHit(strength);
      state.shake = Math.max(state.shake, strength * 5);
      burst(
        m.x + nx * MALLET_R,
        m.y + ny * MALLET_R,
        who === 'player' ? COLORS.player : COLORS.ai,
        3 + Math.round(strength * 6),
        120 + strength * 320
      );
    }
  }

  const POSTS = [
    [W / 2 - GOAL_HALF, WALL],
    [W / 2 + GOAL_HALF, WALL],
    [W / 2 - GOAL_HALF, H - WALL],
    [W / 2 + GOAL_HALF, H - WALL],
  ];

  function collidePosts() {
    const minDist = PUCK_R + POST_R;

    for (let i = 0; i < POSTS.length; i += 1) {
      const px = POSTS[i][0];
      const py = POSTS[i][1];
      const dx = puck.x - px;
      const dy = puck.y - py;
      const distSq = dx * dx + dy * dy;
      if (distSq >= minDist * minDist) continue;

      const dist = Math.sqrt(distSq) || 0.0001;
      const nx = dx / dist;
      const ny = dy / dist;

      puck.x = px + nx * minDist;
      puck.y = py + ny * minDist;

      const vn = puck.vx * nx + puck.vy * ny;
      if (vn < 0) {
        const restitution = 0.88;
        puck.vx -= (1 + restitution) * vn * nx;
        puck.vy -= (1 + restitution) * vn * ny;

        const postPower = clamp(-vn / 1600, 0, 1);
        sfxPost(postPower);
        burst(px + nx * POST_R, py + ny * POST_R, COLORS.post, 4, 160);

        // Fleeting English callout next to the post that was struck.
        state.postFlash = {
          x: px,
          y: py,
          side: py < H / 2 ? 1 : -1,
          power: postPower,
          t: 1.5,
          dur: 1.5,
        };
      }
    }
  }

  // Bounces the puck off a rounded corner arc. Only called while the puck is in the
  // corner's quadrant, so the normal points from the arc centre toward the puck.
  function bounceOffCorner(cx, cy, radius) {
    const dx = puck.x - cx;
    const dy = puck.y - cy;
    const d = Math.hypot(dx, dy);
    if (d <= radius || d < 0.0001) return;

    const nx = dx / d;
    const ny = dy / d;
    const vn = puck.vx * nx + puck.vy * ny;

    puck.x = cx + nx * radius;
    puck.y = cy + ny * radius;

    if (vn > 0) {
      const restitution = 0.94;
      puck.vx -= (1 + restitution) * vn * nx;
      puck.vy -= (1 + restitution) * vn * ny;
      sfxWall(clamp(vn / 1800, 0, 1));
      burst(puck.x, puck.y, COLORS.post, 3, 120);
    }
  }

  // Rounded rink: straight rails on the middle spans, circular arcs in the four corners,
  // and two goal mouths where the top/bottom rails open in front of the nets.
  function collideWalls() {
    const left = WALL + PUCK_R;
    const right = W - WALL - PUCK_R;
    const top = WALL + PUCK_R;
    const bottom = H - WALL - PUCK_R;
    const straightMin = WALL + RINK_R;
    const straightMaxY = H - WALL - RINK_R;
    const straightMaxX = W - WALL - RINK_R;
    const cL = straightMin;
    const cR = straightMaxX;
    const cT = straightMin;
    const cB = straightMaxY;
    const arcR = RINK_R - PUCK_R;

    if (puck.x < cL && puck.y < cT) bounceOffCorner(cL, cT, arcR);
    else if (puck.x > cR && puck.y < cT) bounceOffCorner(cR, cT, arcR);
    else if (puck.x < cL && puck.y > cB) bounceOffCorner(cL, cB, arcR);
    else if (puck.x > cR && puck.y > cB) bounceOffCorner(cR, cB, arcR);

    if (puck.y >= cT && puck.y <= cB) {
      if (puck.x < left) {
        puck.x = left;
        if (puck.vx < 0) {
          puck.vx *= -0.94;
          sfxWall(clamp(Math.abs(puck.vx) / 1800, 0, 1));
          burst(left, puck.y, COLORS.post, 3, 120);
        }
      } else if (puck.x > right) {
        puck.x = right;
        if (puck.vx > 0) {
          puck.vx *= -0.94;
          sfxWall(clamp(Math.abs(puck.vx) / 1800, 0, 1));
          burst(right, puck.y, COLORS.post, 3, 120);
        }
      }
    }

    if (puck.x >= cL && puck.x <= cR) {
      const inGoalMouth = Math.abs(puck.x - W / 2) < GOAL_HALF - 2;
      if (puck.y < top) {
        if (!inGoalMouth) {
          puck.y = top;
          if (puck.vy < 0) {
            puck.vy *= -0.94;
            sfxWall(clamp(Math.abs(puck.vy) / 1800, 0, 1));
            burst(puck.x, top, COLORS.post, 3, 120);
          }
        }
      } else if (puck.y > bottom) {
        if (!inGoalMouth) {
          puck.y = bottom;
          if (puck.vy > 0) {
            puck.vy *= -0.94;
            sfxWall(clamp(Math.abs(puck.vy) / 1800, 0, 1));
            burst(puck.x, bottom, COLORS.post, 3, 120);
          }
        }
      }
    }
  }

  function checkGoal() {
    const inMouth = Math.abs(puck.x - W / 2) < GOAL_HALF;

    if (inMouth && puck.y < WALL - 4) {
      scoreGoal('player');
    } else if (inMouth && puck.y > H - WALL + 4) {
      scoreGoal('ai');
    }
  }

  function physics(dt) {
    updatePlayer(dt);
    updateAI(dt);

    if (control.stuck) {
      updateAttachedPuck();
    } else {
      updatePuck(dt);
    }

    if (!control.stuck) collidePuckMallet(player, 'player');
    collidePuckMallet(ai, 'ai');

    if (!control.stuck) {
      collidePosts();
      collideWalls();
      checkGoal();
    }
  }

  /* ------------------------------------------------------------
     Rendu
     ------------------------------------------------------------ */
  function rr(x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function drawBackdrop() {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#070c18');
    g.addColorStop(0.5, '#04070e');
    g.addColorStop(1, '#0a0714');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    let halo = ctx.createRadialGradient(W / 2, 0, 10, W / 2, 0, H * 0.62);
    halo.addColorStop(0, 'rgba(255, 62, 165, 0.10)');
    halo.addColorStop(1, 'rgba(255, 62, 165, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, H);

    halo = ctx.createRadialGradient(W / 2, H, 10, W / 2, H, H * 0.62);
    halo.addColorStop(0, 'rgba(46, 230, 255, 0.10)');
    halo.addColorStop(1, 'rgba(46, 230, 255, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, H);
  }

  function drawTable() {
    // Cadre extérieur
    rr(14, 14, W - 28, H - 28, RINK_R + WALL - 14);
    const frame = ctx.createLinearGradient(0, 0, W, H);
    frame.addColorStop(0, '#111f36');
    frame.addColorStop(0.5, '#0a1322');
    frame.addColorStop(1, '#171026');
    ctx.fillStyle = frame;
    ctx.fill();

    ctx.save();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(140, 215, 255, 0.18)';
    ctx.stroke();
    ctx.restore();

    // Glace
    rr(WALL, WALL, W - WALL * 2, H - WALL * 2, RINK_R);
    const ice = ctx.createLinearGradient(0, WALL, 0, H - WALL);
    ice.addColorStop(0, '#0c2033');
    ice.addColorStop(0.5, '#07131f');
    ice.addColorStop(1, '#100e24');
    ctx.fillStyle = ice;
    ctx.fill();

    // Halos de camp + marquages, clipés dans la glace
    ctx.save();
    rr(WALL, WALL, W - WALL * 2, H - WALL * 2, RINK_R);
    ctx.clip();

    let glow = ctx.createRadialGradient(W / 2, WALL + 40, 20, W / 2, WALL + 40, 380);
    glow.addColorStop(0, 'rgba(255, 62, 165, 0.17)');
    glow.addColorStop(1, 'rgba(255, 62, 165, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(WALL, WALL, W - WALL * 2, 420);

    glow = ctx.createRadialGradient(W / 2, H - WALL - 40, 20, W / 2, H - WALL - 40, 380);
    glow.addColorStop(0, 'rgba(46, 230, 255, 0.17)');
    glow.addColorStop(1, 'rgba(46, 230, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(WALL, H - WALL - 420, W - WALL * 2, 420);

    drawMarkings();
    ctx.restore();

    // Liseré intérieur
    ctx.save();
    rr(WALL, WALL, W - WALL * 2, H - WALL * 2, RINK_R);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(120, 200, 255, 0.16)';
    ctx.stroke();
    ctx.restore();

    drawGoal('top');
    drawGoal('bottom');
  }

  function drawMarkings() {
    const cx = W / 2;
    const cy = H / 2;
    const left = WALL + 10;
    const right = W - WALL - 10;

    // Filigrane
    ctx.save();
    ctx.globalAlpha = 0.045;
    ctx.fillStyle = '#bfe9ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 58px Orbitron, sans-serif';
    ctx.fillText('PUCK RUSH', cx, cy);
    ctx.restore();

    // Ligne médiane
    ctx.save();
    ctx.strokeStyle = 'rgba(160, 220, 255, 0.2)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(left, cy);
    ctx.lineTo(right, cy);
    ctx.stroke();

    // Cercle central
    ctx.strokeStyle = 'rgba(160, 220, 255, 0.18)';
    ctx.beginPath();
    ctx.arc(cx, cy, 92, 0, TAU);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(160, 220, 255, 0.08)';
    ctx.beginPath();
    ctx.arc(cx, cy, 100, 0, TAU);
    ctx.stroke();

    ctx.fillStyle = 'rgba(180, 235, 255, 0.35)';
    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, TAU);
    ctx.fill();

    // Arcs de zone
    ctx.setLineDash([10, 13]);
    ctx.strokeStyle = 'rgba(255, 62, 165, 0.16)';
    ctx.beginPath();
    ctx.arc(cx, WALL, 210, 0, Math.PI);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(46, 230, 255, 0.16)';
    ctx.beginPath();
    ctx.arc(cx, H - WALL, 210, Math.PI, TAU);
    ctx.stroke();
    ctx.setLineDash([]);

    // Points d'engagement
    ctx.fillStyle = 'rgba(160, 220, 255, 0.12)';
    for (const py of [cy - 250, cy + 250]) {
      ctx.beginPath();
      ctx.arc(cx, py, 7, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawGoal(side) {
    const top = side === 'top';
    const cx = W / 2;
    const x = cx - GOAL_HALF;
    const w = GOAL_HALF * 2;
    const y = top ? 12 : H - WALL - 6;
    const h = WALL - 4;
    const color = top ? COLORS.ai : COLORS.player;
    const lineY = top ? WALL : H - WALL;

    const scored = (top && state.goalScorer === 'player') || (!top && state.goalScorer === 'ai');
    const goalPulse = scored ? clamp(state.goalTimer / 1.6, 0, 1) : 0;
    const pulse = scored ? (0.55 + 0.45 * (0.5 + 0.5 * Math.sin(state.time * 26))) : 0;
    const glow = 1 + goalPulse * pulse * 1.8;
    const alphaBoost = goalPulse * pulse;

    // Dark goal mouth
    rr(x, y, w, h, 8);
    ctx.fillStyle = '#02040a';
    ctx.fill();

    // Animated neon fill when a goal was scored
    if (scored && goalPulse > 0) {
      ctx.save();
      rr(x, y, w, h, 8);
      ctx.clip();
      const gy = top ? y : y + h;
      const grad = ctx.createLinearGradient(0, top ? y : y + h, 0, top ? y + h : y);
      grad.addColorStop(0, color);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.12 + alphaBoost * 0.28;
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);

      // sweeping light
      const sweep = ((state.time * 220) % (w + 120)) - 60;
      ctx.globalAlpha = 0.08 + alphaBoost * 0.18;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x + sweep, y, 28, h);
      ctx.restore();
    }

    // Net
    ctx.save();
    rr(x, y, w, h, 8);
    ctx.clip();
    ctx.strokeStyle = scored
      ? `rgba(255,255,255,${0.1 + alphaBoost * 0.18})`
      : 'rgba(255, 255, 255, 0.07)';
    ctx.lineWidth = 1;
    for (let i = -h; i < w + h; i += 12) {
      ctx.beginPath();
      ctx.moveTo(x + i, y);
      ctx.lineTo(x + i + h, y + h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + i, y + h);
      ctx.lineTo(x + i + h, y);
      ctx.stroke();
    }
    ctx.restore();

    // Neon frame
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 18 * glow;
    ctx.strokeStyle = color;
    ctx.globalAlpha = scored ? 0.75 + alphaBoost * 0.25 : 1;
    ctx.lineWidth = 3 + (scored ? alphaBoost * 2.5 : 0);
    rr(x, y, w, h, 8);
    ctx.stroke();
    if (scored) {
      // extra hot inner line
      ctx.shadowBlur = 28 * glow;
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = 0.35 + alphaBoost * 0.45;
      rr(x + 3, y + 3, w - 6, h - 6, 6);
      ctx.stroke();
    }
    ctx.restore();

    // Goal line
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = (16 + (scored ? alphaBoost * 26 : 0)) * glow;
    ctx.strokeStyle = color;
    ctx.globalAlpha = scored ? 0.8 + alphaBoost * 0.2 : 1;
    ctx.lineWidth = 3 + (scored ? alphaBoost * 2 : 0);
    ctx.beginPath();
    ctx.moveTo(x + 2, lineY);
    ctx.lineTo(x + w - 2, lineY);
    ctx.stroke();
    ctx.restore();

    // Posts
    for (const px of [x, x + w]) {
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = (14 + (scored ? alphaBoost * 28 : 0)) * glow;
      ctx.fillStyle = scored ? '#ffffff' : COLORS.post;
      ctx.globalAlpha = scored ? 0.85 + alphaBoost * 0.15 : 1;
      ctx.beginPath();
      ctx.arc(px, lineY, POST_R - 2 + (scored ? alphaBoost * 1.5 : 0), 0, TAU);
      ctx.fill();
      ctx.restore();

      if (scored) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.shadowColor = color;
        ctx.shadowBlur = 22 * glow;
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.25 + alphaBoost * 0.45;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, lineY, POST_R + 4 + alphaBoost * 4, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  function drawTrail() {
    const n = puck.trail.length;
    if (n < 2) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i += 1) {
      const p = puck.trail[i];
      const t = i / n;
      ctx.globalAlpha = t * 0.2;
      ctx.fillStyle = '#bfefff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, PUCK_R * (0.25 + t * 0.7), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawPuck() {
    // When aiming, the puck lifts off the ice (bigger, higher, farther shadow).
    const lift = control.lift;
    const liftY = lift * 18;
    const cx = puck.x;
    const cy = puck.y - liftY;
    const radius = PUCK_R * (1 + lift * 0.12);

    // Ombre
    ctx.save();
    ctx.globalAlpha = 0.32 - lift * 0.1;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(
      puck.x + 4 + lift * 6,
      puck.y + 8 + lift * 12,
      radius * 0.95,
      radius * 0.62,
      0,
      0,
      TAU
    );
    ctx.fill();
    ctx.restore();

    // Halo supplémentaire quand le palet est levé
    if (lift > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = lift * 0.5;
      const halo = ctx.createRadialGradient(cx, cy, radius * 0.5, cx, cy, radius * 2.1);
      halo.addColorStop(0, 'rgba(46, 230, 255, 0.55)');
      halo.addColorStop(1, 'rgba(46, 230, 255, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 2.1, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    // Corps
    ctx.save();
    ctx.shadowColor = `rgba(200, 235, 255, ${0.7 + lift * 0.25})`;
    ctx.shadowBlur = 20 + lift * 18;
    const g = ctx.createRadialGradient(
      cx - radius * 0.4,
      cy - radius * 0.45,
      radius * 0.1,
      cx,
      cy,
      radius
    );
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.45, '#c3d2e6');
    g.addColorStop(1, '#58677f');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Liserés
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, radius - 1, 0, TAU);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(8, 16, 28, 0.6)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.52, 0, TAU);
    ctx.stroke();
  }

  function drawMallet(m, who) {
    const color = who === 'player' ? COLORS.player : COLORS.ai;
    const dark = who === 'player' ? '#06323d' : '#3d0630';

    // Ombre
    ctx.save();
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(m.x + 5, m.y + 9, MALLET_R * 0.95, MALLET_R * 0.7, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Halo
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.18;
    const halo = ctx.createRadialGradient(m.x, m.y, MALLET_R * 0.35, m.x, m.y, MALLET_R * 1.6);
    halo.addColorStop(0, color);
    halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(m.x, m.y, MALLET_R * 1.6, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Corps
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 22;
    const body = ctx.createRadialGradient(
      m.x - MALLET_R * 0.35,
      m.y - MALLET_R * 0.4,
      MALLET_R * 0.1,
      m.x,
      m.y,
      MALLET_R
    );
    body.addColorStop(0, '#ffffff');
    body.addColorStop(0.22, color);
    body.addColorStop(0.75, dark);
    body.addColorStop(1, '#04080f');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(m.x, m.y, MALLET_R, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Disque intérieur
    ctx.beginPath();
    ctx.arc(m.x, m.y, MALLET_R * 0.64, 0, TAU);
    ctx.fillStyle = 'rgba(4, 9, 16, 0.78)';
    ctx.fill();

    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(m.x, m.y, MALLET_R * 0.64, 0, TAU);
    ctx.stroke();
    ctx.restore();

    // Poignée
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(m.x, m.y, 6, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawParticles() {
    if (!particles.length) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      const t = p.life / p.ttl;
      ctx.globalAlpha = t * 0.9;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.4 + t * 0.8), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------
     Aim & shoot feedback (aim line, charge ring, hints, shot fx)
     ------------------------------------------------------------ */
  const PLAYER_RGB = '46, 230, 255';
  const AI_RGB = '255, 62, 165';
  const rgbaC = (rgb, a) => `rgba(${rgb}, ${clamp(a, 0, 1).toFixed(3)})`;

  // Ray-traces the aiming line against the rounded rink with up to two rail rebounds.
  // It stops at a goal mouth (opponent or own) or after AIM_RANGE pixels.
  function computeAimPath(ox, oy, angle) {
    const r = PUCK_R;
    const minX = WALL + r;
    const maxX = W - WALL - r;
    const minY = WALL + r;
    const maxY = H - WALL - r;
    const cL = WALL + RINK_R;
    const cR = W - WALL - RINK_R;
    const cT = WALL + RINK_R;
    const cB = H - WALL - RINK_R;
    const arcR = RINK_R - r;
    const start = clampRink(ox, oy, r);
    let x = start.x;
    let y = start.y;
    let dx = Math.cos(angle);
    let dy = Math.sin(angle);

    // If the ray starts right on the boards and points outward, it rebounds immediately.
    const startEdge = rinkEdgeAt(x, y, r);
    if (startEdge) {
      const out = dx * startEdge.x + dy * startEdge.y;
      if (out > 0) {
        dx -= 2 * out * startEdge.x;
        dy -= 2 * out * startEdge.y;
      }
    }

    let remaining = AIM_RANGE;
    const points = [{ x, y }];
    const bounces = [];
    let goal = false;
    let ownGoal = false;

    for (let b = 0; b < 3; b += 1) {
      if (remaining <= 0.5) break;
      let bestT = remaining;
      let hit = null;

      const consider = (t, nx, ny, kind) => {
        if (t > 0.01 && t < bestT) {
          bestT = t;
          hit = { nx, ny, kind };
        }
      };

      // Straight rails (only on their straight spans).
      if (dx > 1e-9) {
        const t = (maxX - x) / dx;
        const hy = y + dy * t;
        if (hy >= cT - 0.5 && hy <= cB + 0.5) consider(t, -1, 0, 'wall');
      } else if (dx < -1e-9) {
        const t = (minX - x) / dx;
        const hy = y + dy * t;
        if (hy >= cT - 0.5 && hy <= cB + 0.5) consider(t, 1, 0, 'wall');
      }
      if (dy > 1e-9) {
        const t = (maxY - y) / dy;
        const hx = x + dx * t;
        if (hx >= cL - 0.5 && hx <= cR + 0.5) {
          const mouth = Math.abs(hx - W / 2) < GOAL_HALF - 10;
          consider(t, 0, -1, mouth ? 'ownGoal' : 'wall');
        }
      } else if (dy < -1e-9) {
        const t = (minY - y) / dy;
        const hx = x + dx * t;
        if (hx >= cL - 0.5 && hx <= cR + 0.5) {
          const mouth = Math.abs(hx - W / 2) < GOAL_HALF - 10;
          consider(t, 0, 1, mouth ? 'goal' : 'wall');
        }
      }

      // Rounded corner arcs (exit root of each corner circle, inside its quadrant).
      const corners = [
        [cL, cT, -1, -1],
        [cR, cT, 1, -1],
        [cL, cB, -1, 1],
        [cR, cB, 1, 1],
      ];
      for (let i = 0; i < corners.length; i += 1) {
        const cx = corners[i][0];
        const cy = corners[i][1];
        const sx = corners[i][2];
        const sy = corners[i][3];
        const px = x - cx;
        const py = y - cy;
        const bq = px * dx + py * dy;
        const cq = px * px + py * py - arcR * arcR;
        const disc = bq * bq - cq;
        if (disc <= 0) continue;
        const t = -bq + Math.sqrt(disc);
        if (t <= 0.01 || t >= bestT) continue;
        const hx = x + dx * t;
        const hy = y + dy * t;
        if ((hx - cx) * sx < -0.25 || (hy - cy) * sy < -0.25) continue;
        consider(t, (hx - cx) / arcR, (hy - cy) / arcR, 'arc');
      }

      if (!hit) {
        // No rail within the remaining length: draw the rest of the ray straight ahead.
        x += dx * remaining;
        y += dy * remaining;
        points.push({ x, y });
        remaining = 0;
        break;
      }

      x += dx * bestT;
      y += dy * bestT;
      remaining -= bestT;
      points.push({ x, y });

      if (hit.kind === 'goal') { goal = true; break; }
      if (hit.kind === 'ownGoal') { ownGoal = true; break; }
      if (b === 2) break;

      bounces.push({ x, y });

      if (hit.kind === 'wall') {
        if (hit.nx !== 0) dx = -dx;
        else dy = -dy;
      } else {
        const dot = dx * hit.nx + dy * hit.ny;
        dx -= 2 * dot * hit.nx;
        dy -= 2 * dot * hit.ny;
      }

      // Nudge inside so the next segment does not immediately re-hit the same rail.
      x -= hit.nx * 0.05;
      y -= hit.ny * 0.05;
    }

    const end = points[points.length - 1];
    return { points, bounces, end, dirX: dx, dirY: dy, goal, ownGoal };
  }

  function drawAimGuide() {
    if (!control.aiming || !control.stuck) return;

    const path = computeAimPath(puck.x, puck.y, control.aimAngle);
    const rgb = path.ownGoal ? AI_RGB : PLAYER_RGB;
    const accent = path.ownGoal ? COLORS.ai : COLORS.player;
    const pts = path.points;

    const segs = [];
    let total = 0;
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1];
      const b = pts[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 0.5) continue;
      segs.push({ a, b, len });
      total += len;
    }
    if (!segs.length) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Soft under-glow following the whole path.
    let acc = 0;
    for (let i = 0; i < segs.length; i += 1) {
      const s = segs[i];
      const a0 = 1 - (acc / total) * 0.72;
      const a1 = 1 - ((acc + s.len) / total) * 0.72;
      acc += s.len;
      const g = ctx.createLinearGradient(s.a.x, s.a.y, s.b.x, s.b.y);
      g.addColorStop(0, rgbaC(rgb, 0.11 * a0));
      g.addColorStop(1, rgbaC(rgb, 0.11 * a1));
      ctx.strokeStyle = g;
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(s.a.x, s.a.y);
      ctx.lineTo(s.b.x, s.b.y);
      ctx.stroke();
    }

    // Animated dotted line flowing toward the target.
    acc = 0;
    ctx.setLineDash([2, 18]);
    ctx.lineDashOffset = -state.time * 150;
    ctx.lineWidth = 6;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 14;
    for (let i = 0; i < segs.length; i += 1) {
      const s = segs[i];
      const a0 = 1 - (acc / total) * 0.7;
      const a1 = 1 - ((acc + s.len) / total) * 0.7;
      acc += s.len;
      const g = ctx.createLinearGradient(s.a.x, s.a.y, s.b.x, s.b.y);
      g.addColorStop(0, rgbaC(rgb, 0.95 * a0));
      g.addColorStop(1, rgbaC(rgb, 0.95 * a1));
      ctx.strokeStyle = g;
      ctx.beginPath();
      ctx.moveTo(s.a.x, s.a.y);
      ctx.lineTo(s.b.x, s.b.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Moving chevrons near the end of the line make the direction unmistakable.
    const end = path.end;
    for (let i = 0; i < 2; i += 1) {
      const dist = 34 + i * 22 + ((state.time * 42) % 22);
      const cxr = end.x - path.dirX * dist;
      const cyr = end.y - path.dirY * dist;
      const side = 8 + i * 1.5;
      ctx.strokeStyle = rgbaC(rgb, (0.85 - i * 0.3) * (1 - i * 0.25));
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cxr - path.dirX * 8 - path.dirY * side, cyr - path.dirY * 8 + path.dirX * side);
      ctx.lineTo(cxr, cyr);
      ctx.lineTo(cxr - path.dirX * 8 + path.dirY * side, cyr - path.dirY * 8 - path.dirX * side);
      ctx.stroke();
    }

    // Bounce sparks where the shot would rebound off a rail.
    for (let i = 0; i < path.bounces.length; i += 1) {
      const b = path.bounces[i];
      const pulse = 0.75 + 0.25 * Math.sin(state.time * 9 + i * 1.7);
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(state.time * 1.6 + i * 0.6);
      ctx.strokeStyle = rgbaC(rgb, 0.85 * pulse);
      ctx.lineWidth = 2.2;
      ctx.shadowColor = accent;
      ctx.shadowBlur = 12;
      ctx.strokeRect(-6.5, -6.5, 13, 13);
      ctx.beginPath();
      ctx.arc(0, 0, 2.2, 0, TAU);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  function drawAimReticle() {
    if (!control.aiming || !control.stuck) return;

    const path = computeAimPath(puck.x, puck.y, control.aimAngle);
    const rgb = path.ownGoal ? AI_RGB : PLAYER_RGB;
    const accent = path.ownGoal ? COLORS.ai : COLORS.player;
    const power = aimPower();
    const pulse = 1 + Math.sin(state.time * 10) * 0.04 + power * 0.1;

    ctx.save();
    ctx.translate(path.end.x, path.end.y);

    // Soft halo
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const halo = ctx.createRadialGradient(0, 0, 2, 0, 0, 46);
    halo.addColorStop(0, rgbaC(rgb, 0.3 + power * 0.15));
    halo.addColorStop(1, rgbaC(rgb, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, 46, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.scale(pulse, pulse);
    ctx.strokeStyle = rgbaC(rgb, 0.95);
    ctx.shadowColor = accent;
    ctx.shadowBlur = 14;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.rotate(state.time * 1.3);
    for (let i = 0; i < 4; i += 1) {
      ctx.save();
      ctx.rotate(i * Math.PI / 2);
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0.26, Math.PI / 2 - 0.26);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(28, 0);
      ctx.lineTo(37, 0);
      ctx.stroke();
      ctx.restore();
    }

    ctx.rotate(-state.time * 2.6);
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.65 + power * 0.3})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-8, 0);
    ctx.lineTo(8, 0);
    ctx.moveTo(0, -8);
    ctx.lineTo(0, 8);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(0, 0, 3.2, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawAimCharge() {
    if (!control.aiming) return;

    const lift = control.lift;
    const power = aimPower();
    const cx = puck.x;
    const cy = puck.y - lift * 18;
    const radius = PUCK_R * (1 + lift * 0.12) + 17 + Math.sin(state.time * 8) * 1.4;
    const full = power >= 0.999;
    const col = `rgb(${Math.round(46 + 190 * power)}, ${Math.round(230 + 22 * power)}, 255)`;

    ctx.save();
    ctx.translate(cx, cy);

    // Backdrop ring + rotating ticks.
    ctx.strokeStyle = 'rgba(46, 230, 255, 0.2)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.stroke();

    ctx.save();
    ctx.rotate(state.time * 0.8);
    ctx.strokeStyle = 'rgba(180, 245, 255, 0.5)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 12; i += 1) {
      ctx.rotate(TAU / 12);
      const long = i % 3 === 0;
      ctx.beginPath();
      ctx.moveTo(radius + 7, 0);
      ctx.lineTo(radius + (long ? 15 : 11), 0);
      ctx.stroke();
    }
    ctx.restore();

    // Charge arc grows clockwise from the top.
    ctx.rotate(-Math.PI / 2);
    ctx.lineCap = 'round';
    ctx.strokeStyle = col;
    ctx.shadowColor = '#2ee6ff';
    ctx.shadowBlur = 16 + power * 12;
    ctx.lineWidth = 5.5;
    if (power > 0.002) {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, TAU * power);
      ctx.stroke();
    }

    // Bright head of the charge arc.
    const hx = Math.cos(TAU * power) * radius;
    const hy = Math.sin(TAU * power) * radius;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(hx, hy, 3.8, 0, TAU);
    ctx.fill();

    if (full) {
      const pulse = (state.time * 2.2) % 1;
      ctx.globalAlpha = 1 - pulse;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, radius + 6 + pulse * 16, 0, TAU);
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawStuckRing() {
    if (!control.stuck || control.aiming) return;
    const pulse = 0.5 + 0.5 * Math.sin(state.time * 7);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = rgbaC(PLAYER_RGB, 0.3 + pulse * 0.34);
    ctx.lineWidth = 2.4;
    ctx.setLineDash([7, 7]);
    ctx.lineDashOffset = -state.time * 34;
    ctx.shadowColor = COLORS.player;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(puck.x, puck.y, PUCK_R + 11 + pulse * 2, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  // Small on-ice prompt telling the player what to do with the held puck.
  function drawControlHint() {
    let text = null;
    let strong = false;

    if (control.aiming) {
      strong = aimPower() >= 0.999;
      text = strong ? 'MAX POWER - RELEASE TO SHOOT' : 'RELEASE TO SHOOT';
    } else if (control.stuck && control.hintTime > 0 && state.mode === 'playing') {
      text = control.touch ? 'HOLD TO AIM & SHOOT' : 'HOLD LEFT CLICK TO AIM & SHOOT';
    }
    if (!text) return;

    const fade = control.aiming ? 1 : clamp(control.hintTime / 0.6, 0, 1);
    const pulse = control.aiming
      ? 0.88 + 0.12 * Math.sin(state.time * 6)
      : 0.78 + 0.22 * Math.sin(state.time * 5.5);

    ctx.save();
    ctx.font = '700 18px Orbitron, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const textW = ctx.measureText(text).width;
    const padX = 20;
    const w = textW + padX * 2;
    const h = 38;

    // Anchor the pill on the side of the mallet opposite the held puck.
    let dir = control.offsetY <= 0.25 ? 1 : -1;
    let hy = player.y + dir * (MALLET_R + 52);
    if (hy > H - 60 || hy < 60) {
      dir = -dir;
      hy = player.y + dir * (MALLET_R + 52);
    }
    hy = clamp(hy, 62, H - 62);
    const hx = clamp(player.x, w / 2 + 16, W - w / 2 - 16);

    // If that side is blocked by the puck, use the other side.
    if (Math.hypot(hx - puck.x, hy - puck.y) < 66) {
      const altHy = clamp(player.y - dir * (MALLET_R + 52), 62, H - 62);
      if (Math.hypot(hx - puck.x, altHy - puck.y) > Math.hypot(hx - puck.x, hy - puck.y)) hy = altHy;
    }

    ctx.globalAlpha = fade * pulse;
    ctx.translate(hx, hy);
    rr(-w / 2, -h / 2, w, h, 12);
    ctx.fillStyle = 'rgba(4, 11, 22, 0.84)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = strong ? 'rgba(255, 255, 255, 0.8)' : rgbaC(PLAYER_RGB, 0.6);
    ctx.shadowColor = strong ? '#ffffff' : COLORS.player;
    ctx.shadowBlur = 14;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = strong ? '#ffffff' : 'rgba(224, 248, 255, 0.97)';
    ctx.fillText(text, 0, 1);
    ctx.restore();
  }

  function drawSlowMoVignette() {
    const strength = clamp((1 - state.timeScale) / (1 - AIM_TIME_SCALE), 0, 1);
    if (strength <= 0.01) return;

    ctx.save();
    const g = ctx.createRadialGradient(W / 2, H * 0.55, H * 0.22, W / 2, H * 0.55, H * 0.72);
    g.addColorStop(0, 'rgba(3, 10, 20, 0)');
    g.addColorStop(0.7, `rgba(3, 10, 20, ${(0.2 * strength).toFixed(3)})`);
    g.addColorStop(1, `rgba(2, 6, 14, ${(0.62 * strength).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // Faint horizontal streaks drifting at the edges to sell the slowed time.
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 2; i += 1) {
      const y = H * (i === 0 ? 0.27 : 0.7) + Math.sin(state.time * 1.3 + i * 2.1) * 20;
      const lg = ctx.createLinearGradient(0, 0, W, 0);
      lg.addColorStop(0, rgbaC(PLAYER_RGB, 0));
      lg.addColorStop(0.5, rgbaC(PLAYER_RGB, 0.07 * strength));
      lg.addColorStop(1, rgbaC(PLAYER_RGB, 0));
      ctx.fillStyle = lg;
      ctx.fillRect(0, y, W, 1.5);
    }
    ctx.restore();
  }

  function drawShotFx() {
    const f = control.shotFx;
    if (!f) return;

    const k = clamp(1 - f.t / f.dur, 0, 1);
    const fade = 1 - k;
    const ease = 1 - Math.pow(1 - k, 3);
    const dx = Math.cos(f.angle);
    const dy = Math.sin(f.angle);
    const power = f.power || 0;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // Expanding shockwave rings.
    const ringR = PUCK_R + 6 + ease * (72 + power * 52);
    ctx.strokeStyle = rgbaC(PLAYER_RGB, fade * 0.75);
    ctx.shadowColor = COLORS.player;
    ctx.shadowBlur = 18;
    ctx.lineWidth = fade * 5 + 0.6;
    ctx.beginPath();
    ctx.arc(f.x, f.y, ringR, 0, TAU);
    ctx.stroke();

    ctx.globalAlpha = fade * 0.55;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(f.x, f.y, ringR * 0.66 + 8, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Directional streak launched along the shot.
    const len = (80 + power * 120) * (0.55 + ease * 0.65);
    const start = 24 + ease * 40;
    const sx = f.x + dx * start;
    const sy = f.y + dy * start;
    const ex = sx + dx * len;
    const ey = sy + dy * len;
    const g = ctx.createLinearGradient(sx, sy, ex, ey);
    g.addColorStop(0, rgbaC(PLAYER_RGB, 0));
    g.addColorStop(0.45, `rgba(160, 246, 255, ${(fade * 0.9).toFixed(3)})`);
    g.addColorStop(1, rgbaC(PLAYER_RGB, 0));
    ctx.strokeStyle = g;
    ctx.lineWidth = 10 * fade + 1.5;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    // Two thinner side sparks spreading from the launch point.
    for (let s = -1; s <= 1; s += 2) {
      const a = f.angle + s * 0.26;
      const cdx = Math.cos(a);
      const cdy = Math.sin(a);
      const l2 = len * 0.55;
      const sx2 = f.x + cdx * start;
      const sy2 = f.y + cdy * start;
      const g2 = ctx.createLinearGradient(sx2, sy2, sx2 + cdx * l2, sy2 + cdy * l2);
      g2.addColorStop(0, rgbaC(PLAYER_RGB, 0));
      g2.addColorStop(0.5, rgbaC(PLAYER_RGB, fade * 0.65));
      g2.addColorStop(1, rgbaC(PLAYER_RGB, 0));
      ctx.strokeStyle = g2;
      ctx.lineWidth = 3.5 * fade + 0.5;
      ctx.beginPath();
      ctx.moveTo(sx2, sy2);
      ctx.lineTo(sx2 + cdx * l2, sy2 + cdy * l2);
      ctx.stroke();
    }

    // Hot flash at the release point.
    const flashR = 30 + power * 16;
    const flash = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, flashR);
    flash.addColorStop(0, `rgba(255, 255, 255, ${(fade * 0.7).toFixed(3)})`);
    flash.addColorStop(0.4, rgbaC(PLAYER_RGB, fade * 0.35));
    flash.addColorStop(1, rgbaC(PLAYER_RGB, 0));
    ctx.fillStyle = flash;
    ctx.beginPath();
    ctx.arc(f.x, f.y, flashR, 0, TAU);
    ctx.fill();

    ctx.restore();
  }

  function drawPostFlash() {
    const f = state.postFlash;
    if (!f) return;

    const progress = clamp(1 - f.t / f.dur, 0, 1);
    const fadeIn = clamp(progress / 0.08, 0, 1);
    const fadeOut = clamp(f.t / 0.4, 0, 1);
    const alpha = Math.min(fadeIn, fadeOut);
    const pop = 1 + (1 - clamp(progress / 0.14, 0, 1)) * 0.28;
    const rise = progress * 22;
    const size = 38 + (f.power || 0) * 8;
    const x = clamp(f.x, 90, W - 90);
    const y = clamp(f.y + f.side * 96 - rise, 72, H - 72);

    ctx.save();
    ctx.globalAlpha = alpha * 0.92;
    ctx.translate(x, y);
    ctx.scale(pop, pop);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${size.toFixed(1)}px Orbitron, sans-serif`;
    ctx.shadowColor = '#7fe9ff';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('POST!', 0, 0);
    ctx.restore();
  }

  function drawAnnounce() {
    const a = state.announce;
    if (!a) return;

    const progress = 1 - a.t / a.dur;
    const alpha = a.t < 0.25 ? a.t / 0.25 : 1;
    const scale = 1 + (1 - Math.min(1, progress * 4)) * 0.45;

    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.translate(W / 2, H / 2);
    ctx.scale(scale, scale);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = a.color;
    ctx.shadowBlur = 34;
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 82px Orbitron, sans-serif';
    ctx.fillText(a.text, 0, 0);

    if (a.sub) {
      ctx.shadowBlur = 18;
      ctx.fillStyle = a.color;
      ctx.font = '700 22px Rajdhani, sans-serif';
      ctx.fillText(a.sub, 0, 70);
    }
    ctx.restore();
  }

  function drawCountdown() {
    if (state.mode !== 'countdown') return;

    const value = Math.max(1, Math.ceil(state.countdown));
    const stepProgress = value - state.countdown; // 0 at step start -> 1 at step end
    const pulse = 1 + Math.max(0, 1 - stepProgress * 4.5) * 0.18;
    const alpha = 0.35 + Math.max(0, 1 - stepProgress) * 0.65;

    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Dim the rink slightly so the countdown reads clearly.
    ctx.save();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = 'rgba(3, 8, 16, 0.22)';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    ctx.globalAlpha = alpha;
    ctx.scale(pulse, pulse);
    ctx.shadowColor = COLORS.player;
    ctx.shadowBlur = 42;
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 132px Orbitron, sans-serif';
    ctx.fillText(String(value), 0, -10);

    ctx.globalAlpha = alpha * 0.9;
    ctx.shadowBlur = 16;
    ctx.fillStyle = COLORS.player;
    ctx.font = '700 24px Rajdhani, sans-serif';
    ctx.fillText('GET READY', 0, 78);

    ctx.restore();
  }

  function drawGoalFlash() {
    if (state.goalFlash <= 0) return;
    const color = state.goalScorer === 'ai' ? COLORS.ai : COLORS.player;
    ctx.save();
    ctx.globalAlpha = state.goalFlash * 0.16;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  function render() {
    ctx.clearRect(0, 0, W, H);
    drawBackdrop();

    ctx.save();
    if (state.shake > 0.15) {
      ctx.translate(rand(-state.shake, state.shake), rand(-state.shake, state.shake));
    }
    drawTable();
    drawAimGuide();
    drawTrail();
    drawPuck();
    drawMallet(ai, 'ai');
    drawMallet(player, 'player');
    drawParticles();
    drawShotFx();
    drawSlowMoVignette();
    drawStuckRing();
    drawAimCharge();
    drawAimReticle();
    drawControlHint();
    drawPostFlash();
    drawCountdown();
    drawAnnounce();
    ctx.restore();

    drawGoalFlash();
  }

  /* ------------------------------------------------------------
     Boucle de jeu
     ------------------------------------------------------------ */
  let last = performance.now();
  let accumulator = 0;

  function update(dt) {
    state.time += dt;
    updateControl(dt);

    // Slow motion: the rink simulation and particles run on scaled time while aiming.
    const worldDt = dt * state.timeScale;

    if (particles.length) updateParticles(worldDt);

    if (state.shake > 0) {
      state.shake *= Math.exp(-7 * dt);
      if (state.shake < 0.15) state.shake = 0;
    }

    if (state.goalFlash > 0) {
      state.goalFlash = Math.max(0, state.goalFlash - dt * 2.2);
    }

    if (state.announce) {
      state.announce.t -= dt;
      if (state.announce.t <= 0) state.announce = null;
    }

    if (state.postFlash) {
      state.postFlash.t -= dt;
      if (state.postFlash.t <= 0) state.postFlash = null;
    }

    // Traînée du palet
    if (state.mode === 'playing' || state.mode === 'goal') {
      const lastPoint = puck.trail[puck.trail.length - 1];
      if (!lastPoint || Math.hypot(puck.x - lastPoint.x, puck.y - lastPoint.y) > 1.5) {
        puck.trail.push({ x: puck.x, y: puck.y });
        if (puck.trail.length > 14) puck.trail.shift();
      }
    }

    if (state.mode === 'countdown') {
      accumulator = 0;
      // Let the player position their mallet during the countdown (no puck/AI physics).
      updatePlayer(dt);
      state.countdown -= dt;
      const current = Math.max(1, Math.ceil(state.countdown));
      if (current !== state.countdownLast && state.countdown > 0) {
        state.countdownLast = current;
        sfxCountdown(current);
      }
      if (state.countdown <= 0) {
        state.mode = state.resumeMode || 'playing';
        state.announce = { text: 'GO !', sub: null, color: COLORS.player, t: 0.7, dur: 0.7 };
        sfxStart();
        applyMusicVolume();
      }
    } else if (state.mode === 'playing') {
      accumulator += worldDt;
      let steps = 0;
      while (accumulator >= FIXED_DT && steps < 8 && state.mode === 'playing') {
        physics(FIXED_DT);
        accumulator -= FIXED_DT;
        steps += 1;
      }
      if (steps === 8) accumulator = 0;
    } else if (state.mode === 'goal') {
      accumulator = 0;
      state.goalTimer -= dt;
      if (state.goalTimer <= 0) {
        if (state.scorePlayer >= WIN_SCORE || state.scoreAI >= WIN_SCORE) {
          endGame();
        } else {
          nextRound();
        }
      }
    } else {
      accumulator = 0;
    }
  }

  function frame(now) {
    requestAnimationFrame(frame);

    let dt = (now - last) / 1000;
    last = now;
    if (dt < 0) dt = 0;
    if (dt > 0.05) dt = 0.05;

    update(dt);
    render();
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      last = performance.now();
      updateMusicState();
    } else {
      stopMusic(false);
    }
  });

  /* ------------------------------------------------------------
     Démarrage
     ------------------------------------------------------------ */
  updateScoreUI();
  updateSoundButton();
  showMenu();
  requestAnimationFrame(frame);
})();
