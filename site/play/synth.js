// 音の合成。素材は使わず、渡された AudioContext（OfflineAudioContext でもよい）の上に作る。
// 録画で同じ音を作り直せるように、Math.random と時計は使わない。

const MAX_VOICES = 56;
const CEILING = 0.95;
const FLOOR = 0.0001;

function seeded(a) {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 直線のまま 0.8 まで通し、その上は丸めて CEILING を超えさせない */
function ceilingCurve() {
  const n = 2049;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= 0.8 ? a : 0.8 + (CEILING - 0.8) * Math.tanh((a - 0.8) / (CEILING - 0.8));
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

/** 出口（効果音と BGM の音量、リミッタ、天井）を ctx の上に作る */
export function createBus(ctx) {
  const gain = (v, to) => {
    const g = ctx.createGain();
    g.gain.value = v;
    g.connect(to);
    return g;
  };
  const shaper = ctx.createWaveShaper();
  shaper.curve = ceilingCurve();
  shaper.connect(ctx.destination);
  const trim = gain(1.1, shaper);
  const limiter = ctx.createDynamicsCompressor();
  for (const [k, v] of [['threshold', -10], ['knee', 4], ['ratio', 20], ['attack', 0.002], ['release', 0.18]]) limiter[k].value = v;
  limiter.connect(trim);
  const master = gain(0.85, limiter);

  const rand = seeded(1);
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = rand() * 2 - 1;

  // 余韻。減っていくノイズを畳み込む
  const tail = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 0.9), ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = tail.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] = (rand() * 2 - 1) * (1 - i / d.length) ** 3;
  }

  const bus = { ctx, noise, voices: [] };
  // 鳴っている音と予約した音は、入口の節ごと外して捨てる。出口の鎖は1本のまま
  bus.resetSfx = () => {
    bus.sfx?.disconnect();
    bus.reverb?.disconnect();
    bus.sfx = gain(1, master);
    bus.reverb = ctx.createConvolver();
    bus.reverb.buffer = tail;
    bus.reverb.connect(gain(0.3, bus.sfx));
  };
  bus.resetBgm = () => {
    bus.bgm?.disconnect();
    bus.duck?.disconnect();
    bus.duck = gain(1, master);
    bus.bgm = gain(0.42, bus.duck);
  };
  bus.resetSfx();
  bus.resetBgm();
  return bus;
}

/** 同時に鳴る発音の上限。超えるときは、弱い古い音から止める。空きが作れなければ鳴らさない */
function claim(bus, start, end, priority) {
  const now = Math.max(bus.ctx.currentTime, bus.now ?? 0);
  bus.voices = bus.voices.filter((v) => v.end > now);
  const overlapping = bus.voices.filter((v) => v.start < end && v.end > start);
  if (overlapping.length < MAX_VOICES) return true;
  const weakest = overlapping.reduce((a, b) => (b.priority < a.priority ? b : a));
  if (weakest.priority > priority) return false;
  weakest.source.stop(start);
  weakest.end = start;
  return true;
}

function voice(bus, source, out, { at, dur, gain, attack = 0.004, wet = 0, priority, dest }) {
  const end = at + dur;
  if (!claim(bus, at, end, priority)) return false;
  const env = bus.ctx.createGain();
  env.gain.setValueAtTime(FLOOR, at);
  env.gain.linearRampToValueAtTime(gain, at + attack);
  env.gain.exponentialRampToValueAtTime(FLOOR, end);
  out.connect(env);
  env.connect(dest);
  if (wet) {
    const send = bus.ctx.createGain();
    send.gain.value = wet;
    env.connect(send);
    send.connect(bus.reverb);
  }
  bus.voices.push({ source, start: at, end, priority });
  return true;
}

/** when を起点に、層を重ねる道具 */
function kit(bus, when, priority, dest) {
  const { ctx } = bus;
  const tone = (at, freq, dur, gain, o = {}) => {
    const osc = ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, when + at);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, when + at + dur);
    if (!voice(bus, osc, osc, { ...o, at: when + at, dur, gain, priority, dest })) return;
    osc.start(when + at);
    osc.stop(when + at + dur);
  };
  const hiss = (at, dur, gain, o = {}) => {
    const src = ctx.createBufferSource();
    src.buffer = bus.noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = o.filter ?? 'bandpass';
    filter.frequency.setValueAtTime(o.freq ?? 2000, when + at);
    if (o.to) filter.frequency.exponentialRampToValueAtTime(o.to, when + at + dur);
    filter.Q.value = o.q ?? 1;
    src.connect(filter);
    if (!voice(bus, src, filter, { ...o, at: when + at, dur, gain, priority, dest })) return;
    src.start(when + at);
    src.stop(when + at + dur);
  };
  return {
    tone,
    hiss,
    /** 低い胴鳴りと、割れる音 */
    boom(at, power) {
      tone(at, 160, 0.45, 0.8 * power, { to: 38, wet: 0.3 });
      tone(at, 90, 0.3, 0.35 * power, { type: 'square', to: 35 });
      hiss(at, 0.18, 0.55 * power, { filter: 'lowpass', freq: 3500, to: 200, wet: 0.5 });
    },
    clack(at, power, freq = 2600) {
      hiss(at, 0.05, 0.6 * power, { freq, q: 2, attack: 0.001 });
      tone(at, freq / 3, 0.06, 0.3 * power, { type: 'square', to: freq / 6 });
    },
    /** 火花 */
    sparks(at, power) {
      for (let i = 0; i < 6; i++) {
        hiss(at + i * 0.035, 0.05, 0.3 * power * (1 - i / 8), { filter: 'highpass', freq: 5200 + i * 500, wet: 0.4 });
        tone(at + i * 0.04, 2100 + ((i * 617) % 1500), 0.09, 0.08 * power, { type: 'triangle', wet: 0.6 });
      }
    },
    riser(at, dur, power) {
      hiss(at, dur, 0.3 * power, { freq: 300, to: 5000, q: 3, attack: dur * 0.9 });
      tone(at, 120, dur, 0.18 * power, { type: 'sawtooth', to: 720, attack: dur * 0.9 });
    },
    chord(at, freqs, dur, gain, type = 'sawtooth') {
      for (const f of freqs) {
        tone(at, f, dur, gain, { type, wet: 0.5 });
        tone(at, f * 1.006, dur, gain * 0.6, { type: 'square', wet: 0.3 });
      }
    },
  };
}

// 良いことは明るい長調で上がる音、悪いことは濁った低い音で下がる音にそろえる。
// impact は「当たり」の秒で、画面の演出も同じ値に合わせる。
export const SOUNDS = {
  button: { priority: 1, build: (k) => { k.tone(0, 660, 0.06, 0.14, { type: 'triangle', to: 880 }); } },
  type: { priority: 0, build: (k) => { k.hiss(0, 0.025, 0.12, { freq: 3800, q: 3 }); k.tone(0, 1500, 0.025, 0.05); } },
  select: { priority: 1, build: (k) => { k.tone(0, 520, 0.07, 0.18, { type: 'triangle' }); k.tone(0.04, 780, 0.07, 0.12, { type: 'triangle' }); } },
  pick: { priority: 2, build: (k) => { k.clack(0, 0.35, 1800); k.tone(0.03, 440, 0.14, 0.2, { type: 'triangle', to: 880 }); } },
  dice: {
    priority: 4, impact: 0.5, duck: 0.5,
    build(k) {
      for (const [i, at] of [0, 0.05, 0.1, 0.16, 0.23, 0.31, 0.4].entries()) k.clack(at, 0.35 + i * 0.04, 1800 + ((i * 733) % 1700));
      k.riser(0.1, 0.38, 0.5);
      k.boom(0.5, 0.75);
      k.clack(0.5, 1, 2200);
      k.sparks(0.52, 0.6);
    },
  },
  slam: {
    priority: 4, impact: 0.18, duck: 0.4,
    build(k) {
      k.hiss(0, 0.18, 0.3, { freq: 600, to: 3200, q: 2, attack: 0.16 });
      k.boom(0.18, 0.9);
      k.clack(0.18, 0.9, 1500);
      k.sparks(0.2, 0.45);
    },
  },
  strain: {
    priority: 3,
    build(k, { level = 3 }) {
      const hard = level >= 4;
      k.tone(0.4, 180, 0.5, 0.2, { type: 'sawtooth', to: hard ? 520 : 360, attack: 0.3 });
      k.tone(0.4, 191, 0.5, 0.16, { type: 'sawtooth', to: hard ? 560 : 380, attack: 0.3 });
      for (let i = 0; i < (hard ? 6 : 4); i++) k.hiss(0.45 + i * 0.075, 0.04, 0.2, { freq: 900 + i * 120, q: 8 });
    },
  },
  'word-ok': { priority: 3, build: (k) => { for (const [i, f] of [659, 880, 1319].entries()) k.tone(i * 0.06, f, 0.22, 0.22, { type: 'triangle', wet: 0.4 }); } },
  'word-ng': { priority: 3, build: (k) => { for (const at of [0, 0.14]) { k.tone(at, 155, 0.12, 0.3, { type: 'sawtooth' }); k.tone(at, 147, 0.12, 0.3, { type: 'square' }); } } },
  'word-ask': { priority: 3, build: (k) => { k.tone(0, 392, 0.14, 0.2, { type: 'triangle' }); k.tone(0.14, 415, 0.26, 0.2, { type: 'triangle', to: 494 }); } },
  throw: {
    priority: 4, impact: 0.75, duck: 0.6,
    build(k) {
      k.riser(0.2, 0.3, 0.6);
      k.hiss(0.48, 0.28, 0.5, { freq: 500, to: 6000, q: 2, attack: 0.2 });
      k.boom(0.75, 0.95);
      k.clack(0.75, 1, 3000);
      k.sparks(0.76, 0.9);
    },
  },
  'card-hide': { priority: 2, build: (k) => { k.hiss(0, 0.16, 0.3, { freq: 3000, to: 700, q: 1.5 }); k.tone(0.13, 140, 0.14, 0.3, { to: 70 }); k.tone(0.15, 311, 0.2, 0.08, { type: 'triangle', wet: 0.5 }); } },
  'card-flip': {
    priority: 4, impact: 0.3, duck: 0.5,
    build(k) {
      for (let i = 0; i < 9; i++) k.hiss(i * 0.03, 0.03, 0.1 + i * 0.03, { freq: 900, q: 1.5 });
      k.clack(0.3, 1, 2400);
      k.boom(0.3, 0.6);
    },
  },
  shibari: {
    priority: 5, impact: 0.55, duck: 0.9,
    build(k, { good = false }) {
      for (const [i, at] of [0.34, 0.39, 0.44, 0.49].entries()) { k.clack(at, 0.6, 3400 - i * 300); k.tone(at, 1244 - i * 90, 0.12, 0.1, { type: 'square' }); }
      k.boom(0.55, 1);
      if (good) cheer(k, 0.6);
      else k.chord(0.55, [110, 117, 165], 0.7, 0.13);
    },
  },
  yubi: {
    priority: 5, impact: 0.55, duck: 0.9,
    build(k, { good = false }) {
      k.riser(0.32, 0.22, 0.7);
      k.boom(0.55, 0.9);
      if (good) return cheer(k, 0.6);
      k.chord(0.55, [147, 208], 0.55, 0.16);
      k.tone(0.55, 988, 0.4, 0.14, { type: 'square', to: 494, wet: 0.5 });
    },
  },
  bluff: {
    priority: 5, impact: 0.55, duck: 0.8,
    build(k) {
      k.tone(0.34, 300, 0.2, 0.2, { type: 'triangle', to: 900 });
      k.clack(0.55, 0.9, 1900);
      k.tone(0.55, 466, 0.18, 0.28, { type: 'sawtooth', to: 440 });
      k.tone(0.74, 370, 0.45, 0.28, { type: 'sawtooth', to: 185, wet: 0.4 });
      k.sparks(0.56, 0.4);
    },
  },
  guard: { priority: 3, build: (k) => { k.hiss(0, 0.1, 0.2, { freq: 1200, to: 4000 }); k.clack(0.08, 0.6, 3600); k.chord(0.08, [523, 784], 0.35, 0.08, 'triangle'); } },
  'turn-you': { priority: 2, build: (k) => { k.tone(0, 523, 0.1, 0.18, { type: 'triangle' }); k.tone(0.09, 1047, 0.2, 0.18, { type: 'triangle', wet: 0.3 }); } },
  'turn-cpu': { priority: 2, build: (k) => { k.tone(0, 294, 0.1, 0.18, { type: 'square' }); k.tone(0.09, 196, 0.2, 0.18, { type: 'square', wet: 0.3 }); } },
  tick: { priority: 4, build: (k) => { k.clack(0, 0.35, 4200); k.tone(0, 1200, 0.05, 0.12, { type: 'square' }); } },
  rush: {
    priority: 5,
    build(k, { sec = 5 }) {
      const power = (6 - sec) / 5; // 0.2（残り5秒）から 1（残り1秒）
      k.tone(0, 90, 0.16, 0.4 + 0.3 * power, { to: 45 });
      k.tone(0.2, 80, 0.14, 0.3 + 0.3 * power, { to: 40 });
      k.tone(0, 880 + 440 * power, 0.12, 0.16 + 0.1 * power, { type: 'square' });
      k.tone(0.5, 880 + 440 * power, 0.08, 0.1 + 0.1 * power, { type: 'square' });
      k.hiss(0.6, 0.3, 0.1 + 0.2 * power, { freq: 700, to: 4000, attack: 0.28 });
    },
  },
  'score-0': { priority: 2, build: (k) => { k.tone(0, 330, 0.2, 0.18, { type: 'triangle', to: 262 }); } },
  'score-2': {
    priority: 5, impact: 0.3, duck: 0.8,
    build(k, { good = true }) {
      if (!good) return taken(k, 2);
      for (const [i, f] of [523, 659, 784].entries()) k.tone(i * 0.08, f, 0.12, 0.16, { type: 'square' });
      k.boom(0.3, 0.45);
      k.chord(0.3, [523, 784, 1047], 0.5, 0.08);
      k.sparks(0.32, 0.5);
    },
  },
  'score-3': {
    priority: 5, impact: 0.3, duck: 1.2,
    build(k, { good = true }) {
      if (!good) return taken(k, 3);
      k.riser(0, 0.28, 0.8);
      k.boom(0.3, 0.8);
      k.chord(0.3, [523, 659, 784], 0.35, 0.09);
      k.chord(0.55, [587, 740, 880], 0.7, 0.09);
      k.sparks(0.32, 0.9);
      k.sparks(0.58, 0.7);
    },
  },
  'score-4': {
    priority: 6, impact: 0.3, duck: 1.9,
    build(k, { good = true }) {
      if (!good) return taken(k, 4);
      k.riser(0, 0.3, 1);
      k.boom(0.3, 1);
      for (const [i, f] of [523, 659, 784, 1047, 1319, 1568].entries()) k.tone(0.3 + i * 0.06, f, 0.14, 0.14, { type: 'square', wet: 0.4 });
      k.boom(0.72, 0.9);
      k.chord(0.72, [523, 659, 784, 1047], 1.1, 0.075);
      k.sparks(0.32, 1);
      k.sparks(0.75, 1);
      k.sparks(1.05, 0.7);
    },
  },
  collapse: {
    priority: 6, impact: 0.25, duck: 1.6,
    build(k, { good = false }) {
      if (good) cheer(k, 0.7);
      k.tone(0, 240, 0.26, 0.2, { type: 'sawtooth', to: 420, attack: 0.2 });
      k.boom(0.25, 1);
      k.tone(0.25, 320, 0.9, 0.25, { type: 'sawtooth', to: 40, wet: 0.5 });
      k.tone(0.25, 339, 0.9, 0.2, { type: 'square', to: 43 });
      for (const [i, at] of [0.3, 0.38, 0.5, 0.62, 0.78, 0.98].entries()) { k.clack(at, 0.8 - i * 0.1, 1400 - i * 150); k.hiss(at, 0.12, 0.25, { filter: 'lowpass', freq: 900 - i * 100 }); }
    },
  },
  win: {
    priority: 7, impact: 0.5, duck: 3,
    build(k) {
      for (let i = 0; i < 12; i++) k.hiss(i * 0.04, 0.05, 0.1 + i * 0.025, { freq: 1500, q: 1 });
      k.boom(0.5, 1);
      for (const [at, chord, dur] of [[0.5, [523, 659, 784], 0.2], [0.75, [523, 659, 784], 0.14], [0.95, [587, 740, 880], 0.3], [1.3, [659, 784, 1047], 1.3]]) k.chord(at, chord, dur, 0.09);
      k.boom(1.3, 0.8);
      for (const at of [0.52, 0.95, 1.32, 1.7]) k.sparks(at, 0.9);
    },
  },
  lose: {
    priority: 7, impact: 0.4, duck: 3,
    build(k) {
      k.tone(0, 440, 0.4, 0.2, { type: 'sawtooth', to: 220, attack: 0.3 });
      k.boom(0.4, 0.8);
      for (const [at, f, dur] of [[0.4, 392, 0.3], [0.72, 370, 0.3], [1.04, 349, 0.3], [1.36, 233, 1.1]]) k.chord(at, [f, f * 1.19], dur, 0.1, 'triangle');
    },
  },
  draw: {
    priority: 7, impact: 0.4, duck: 2,
    build(k) {
      k.riser(0, 0.38, 0.5);
      k.clack(0.4, 1, 2000);
      k.boom(0.4, 0.6);
      for (const at of [0.4, 0.75]) k.chord(at, [392, 523, 587], 0.3, 0.1, 'triangle');
    },
  },
};

/** あなたに良い出来事の締め。明るい長調で駆け上がる */
function cheer(k, at) {
  for (const [i, f] of [523, 659, 784, 1047, 1319].entries()) k.tone(at + i * 0.07, f, 0.22, 0.2, { type: 'square', wet: 0.4 });
  k.sparks(at + 0.3, 0.8);
}

/** 相手の得点。当たりの強さは同じで、低い短調で下がる。本数が多いほど長い */
function taken(k, count) {
  k.riser(0, 0.28, 0.4);
  k.boom(0.3, 0.4 + count * 0.15);
  for (const [i, f] of [440, 349, 294, 233, 175].slice(0, count + 1).entries()) k.chord(0.3 + i * 0.16, [f, f * 1.19], i === count ? 0.7 : 0.18, 0.09);
}

/** 効果音を1つ、when（ctx の時刻）から組み立てる */
export function scheduleSound(bus, name, when, opts = {}) {
  const def = SOUNDS[name];
  if (!def) throw new Error(`音が無い: ${name}`);
  def.build(kit(bus, when, def.priority, bus.sfx), opts);
  if (def.duck) {
    const g = bus.duck.gain;
    const hit = when + (def.impact ?? 0);
    g.cancelScheduledValues(when);
    g.setValueAtTime(1, when);
    g.linearRampToValueAtTime(0.3, hit);
    g.setValueAtTime(0.3, hit + def.duck * 0.5);
    g.linearRampToValueAtTime(1, hit + def.duck);
  }
}

// ---- BGM。16分音符を1歩として、歩の番号だけで中身が決まる ----
export const MOODS = {
  calm: { bpm: 96, roots: [110, 87.3, 130.8, 98] },
  battle: { bpm: 132, roots: [110, 110, 87.3, 98] },
  rush: { bpm: 160, roots: [116.5, 123.5, 130.8, 138.6] },
};
export const stepSeconds = (mood) => 60 / MOODS[mood].bpm / 4;

export function scheduleStep(bus, mood, step, when) {
  const k = kit(bus, when, 1, bus.bgm);
  const s = step % 16;
  const root = MOODS[mood].roots[Math.floor(step / 16) % 4];
  const d = stepSeconds(mood);
  const kick = () => k.tone(0, 130, 0.16, 0.5, { to: 45 });
  const hat = (g) => k.hiss(0, 0.035, g, { filter: 'highpass', freq: 7000 });
  if (mood === 'calm') {
    if (s === 0) for (const r of [2, 2.4, 3]) k.tone(0, root * r, d * 15, 0.09, { type: 'triangle', attack: d * 4 });
    if (s % 8 === 0) k.tone(0, root, d * 6, 0.22);
    if (s % 2 === 0) k.tone(0, root * [4, 6, 4.8, 6, 8, 6, 4.8, 6][s / 2], d * 1.6, 0.07, { type: 'triangle' });
    return;
  }
  if (s % 4 === 0) kick();
  if (s % 8 === 4) k.hiss(0, 0.11, 0.25, { freq: 1800, q: 0.8 });
  if (s % 2 === 1) hat(0.12);
  if ([0, 3, 6, 8, 11, 14].includes(s)) k.tone(0, root * (s === 14 ? 1.5 : 1), d * 1.8, 0.22, { type: 'sawtooth' });
  if ([2, 7, 10, 12].includes(s)) k.tone(0, root * [4, 4.8, 6, 7.2][(s + Math.floor(step / 16)) % 4], d * 1.4, 0.08, { type: 'square' });
  if (mood === 'rush') {
    hat(0.14);
    k.tone(0, root * (s % 2 ? 12 : 8), d * 0.8, 0.05, { type: 'square' });
    if (s >= 12) k.hiss(0, 0.06, 0.1 + (s - 12) * 0.05, { freq: 2200 });
  }
}
