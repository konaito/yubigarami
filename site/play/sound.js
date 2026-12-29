// 音の入口。画面の側は、ここの play と bgm だけを使う。鳴らした音は名前と時刻で記録する（design/07 第5節）。
import { SOUNDS, createBus, scheduleSound, scheduleStep, stepSeconds } from './synth.js';

const KEYS = { se: 'yubigarami-se', bgm: 'yubigarami-bgm' };

/** 保存した設定。新しいキーが無ければ、前の「音なし」を両方に引き継ぐ */
export function loadSettings(storage) {
  const read = (k) => {
    try { return storage?.getItem(k) ?? null; } catch { return null; }
  };
  const old = read('yubigarami-mute') === '1';
  const on = (k) => (read(k) === null ? !old : read(k) === '1');
  return { se: on(KEYS.se), bgm: on(KEYS.bgm) };
}

const storage = () => {
  try { return globalThis.localStorage; } catch { return null; }
};
let settings = loadSettings(storage());
let unlocked = false;
let ctx = null;
let bus = null;
const holds = new Set();
const log = [];
let wanted = null; // 画面が流したい曲
let playing = null; // いま流れている曲
let timer = null;
let step = 0;
let nextAt = 0;

/** 画面が隠れている間と動画を開いている間は全部止める。言葉を確かめる問いの間（ask）は BGM だけ止める */
const silenced = () => holds.has('video') || holds.has('hidden');
const record = (name, opts) => log.push({ name, at: performance.now(), wall: Date.now(), ...(opts && { opts }) });

export const isEnabled = (kind) => settings[kind];
export function setEnabled(kind, on) {
  settings[kind] = on;
  try { storage()?.setItem(KEYS[kind], on ? '1' : '0'); } catch { /* 保存できなくてもよい */ }
  if (kind === 'se' && !on) bus?.resetSfx();
  sync();
}

/** 利用者の操作の中で呼ぶ。それより前には AudioContext を作らない */
export function unlock() {
  unlocked = true;
  const Ctx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (Ctx && !ctx) {
    ctx = new Ctx();
    bus = createBus(ctx);
    playing = null;
  }
  if (ctx && ctx.state !== 'running') ctx.resume();
  sync();
}

export function play(name, opts) {
  if (!SOUNDS[name]) throw new Error(`音が無い: ${name}`);
  if (!unlocked || !settings.se || silenced()) return;
  record(name, opts);
  if (bus) scheduleSound(bus, name, ctx.currentTime + 0.01, opts);
}

export const bgm = {
  start(mood) {
    wanted = mood;
    sync();
  },
  stop() {
    wanted = null;
    sync();
  },
};

export function hold(reason, on) {
  if (on === holds.has(reason)) return;
  if (on) holds.add(reason);
  else holds.delete(reason);
  if (on && silenced()) bus?.resetSfx();
  sync();
}

function sync() {
  const next = unlocked && settings.bgm && !silenced() && !holds.has('ask') ? wanted : null;
  if (next === playing) return;
  if (playing) bus?.resetBgm();
  playing = next;
  record('bgm', { mood: next });
  clearInterval(timer);
  timer = null;
  if (!next || !bus) return;
  step = 0;
  nextAt = ctx.currentTime + 0.05;
  const pump = () => {
    if (nextAt < ctx.currentTime) nextAt = ctx.currentTime + 0.02;
    while (nextAt < ctx.currentTime + 0.25) {
      scheduleStep(bus, playing, step++, nextAt);
      nextAt += stepSeconds(playing);
    }
  };
  pump();
  timer = setInterval(pump, 80);
}

/** テストと録画の台本が読む記録。bgm は { mood } で、null は停止 */
export const soundLog = () => log.map((e) => ({ ...e }));

/** テスト用。読み込んだ直後の状態に戻す */
export function reset() {
  clearInterval(timer);
  log.length = 0;
  holds.clear();
  settings = loadSettings(storage());
  unlocked = false;
  ctx = bus = timer = wanted = playing = null;
}

// 効果音1つが鳴り終わるまでの、いちばん長い秒
const LONGEST = 5;

/**
 * 記録から同じ音を作り直す。context は OfflineAudioContext でよい。
 * origin は、記録の時刻（at のミリ秒）のうち、context の0秒に当たる値。
 * 区間より前に始まった音は入らない。
 */
export function renderLog(context, entries, origin = 0) {
  const target = createBus(context);
  const seconds = (e) => (e.at - origin) / 1000;
  const end = context.length / context.sampleRate;
  const jobs = [];
  const songs = entries.filter((e) => e.name === 'bgm');
  for (const [i, e] of songs.entries()) {
    if (!e.opts.mood) continue;
    const until = Math.min(end, songs[i + 1] ? seconds(songs[i + 1]) : end);
    const d = stepSeconds(e.opts.mood);
    for (let n = 0, t = seconds(e) + 0.05; t < until; n++, t += d) if (t >= 0) jobs.push([t, () => scheduleStep(target, e.opts.mood, n, t)]);
  }
  for (const e of entries) {
    const t = seconds(e);
    if (e.name !== 'bgm' && t >= 0 && t < end) jobs.push([t, () => scheduleSound(target, e.name, t, e.opts)]);
  }
  for (const [t, job] of jobs.sort((a, b) => a[0] - b[0])) {
    target.now = t;
    job();
  }
}

/**
 * 記録全体を chunk 秒ごとに描いてつなぎ、左右の波形を返す。1ゲーム分を1回で描くと終わらなかった。
 * 区間をまたぐ音が切れないように、各区間は LONGEST 秒前から描いて、余りを捨てる。
 */
export async function renderAll(entries, { origin = entries[0].at, seconds, chunk = 10, rate = 48000 }) {
  const out = [new Float32Array(Math.ceil(seconds * rate)), new Float32Array(Math.ceil(seconds * rate))];
  for (let from = 0; from < seconds; from += chunk) {
    const lead = Math.min(from, LONGEST);
    const context = new OfflineAudioContext(2, Math.ceil((lead + Math.min(chunk, seconds - from)) * rate), rate);
    renderLog(context, entries, origin + (from - lead) * 1000);
    const buffer = await context.startRendering();
    out.forEach((data, c) => data.set(buffer.getChannelData(c).subarray(lead * rate, lead * rate + data.length - from * rate), from * rate));
  }
  return out;
}

globalThis.yubigaramiSound = { play, bgm, log: soundLog, renderLog, renderAll, isEnabled };
