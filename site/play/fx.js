// 演出。どれも画面に重ねて見せるだけで、操作を待たせず、時計も進行も触らない。
// 素材は使わない（絵は CSS と文字、音は sound.js）。画面の無い所（試験）では音だけを順に鳴らす。
import { play } from './sound.js';
import { SOUNDS } from './synth.js';

const hasDom = () => typeof document !== 'undefined' && !!document.body?.appendChild;
const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- 画面の演出 ----
function node(cls, html, parent) {
  const n = document.createElement('div');
  n.className = cls;
  n.innerHTML = html;
  parent.appendChild(n);
  return n;
}
let layer = null;
let queue = Promise.resolve();
let generation = 0;
const waiting = new Set(); // まだ見せていない演出の音
function stage() {
  layer ??= node('fx', '', document.body);
  layer.setAttribute('aria-hidden', 'true'); // 同じ内容は、操作の欄の一覧が読み上げる
  return layer;
}
/** 見せ物を1つ、順番に出す。進行は待たない。音は見せ始めに鳴らし、当たりの秒を演出にも使う */
function show(cls, html, ms, ...snds) {
  if (!hasDom()) return snds.forEach(([name, opts]) => play(name, opts));
  const mine = generation;
  const sounds = () => snds.forEach(([name, opts]) => play(name, opts));
  waiting.add(sounds);
  queue = queue.then(() => new Promise((done) => {
    if (mine !== generation) return done();
    waiting.delete(sounds);
    const n = node(`pop ${cls}`, html, stage());
    place(n);
    sounds();
    const main = snds.map(([name]) => name).findLast((name) => SOUNDS[name].impact !== undefined);
    if (main) impact(main, n);
    setTimeout(() => { n.remove(); done(); }, ms);
  }));
}
/** 盤の上に出す。操作の欄（お題、時計、ボタン）を隠さないように */
function place(n) {
  const r = document.getElementById('table')?.getBoundingClientRect?.();
  if (!r?.width) return;
  const half = n.offsetHeight / 2;
  n.style.left = `${r.left + r.width / 2}px`;
  n.style.top = `${Math.max(half, Math.min(innerHeight - half, r.top + r.height / 2))}px`;
}
/** 残っている見せ物を捨てる。keepSounds なら、まだ見せていない演出の音はここで鳴らす（出来事の音は落とさない） */
export function clearFx({ keepSounds = false } = {}) {
  generation++;
  if (keepSounds) waiting.forEach((sounds) => sounds());
  waiting.clear();
  if (layer) layer.innerHTML = '';
  queue = Promise.resolve();
}

// 当たりの強さ。光と輪の大きさ、盤の揺れが変わる
const POWER = { dice: 1, 'card-flip': 1, 'score-2': 1, draw: 1, throw: 2, shibari: 2, yubi: 2, bluff: 2, 'score-3': 2, lose: 2, collapse: 3, 'score-4': 3, win: 3 };
const FLASH_GAP = 700; // 強い点滅をくり返さない
let flashed = -Infinity;

/** 盤の上の指が当たる秒と強さを CSS に渡す */
export function strike(name) {
  if (!hasDom() || calm()) return;
  shake(2, SOUNDS[name].impact);
}

/** 当たりの瞬間の光、輪、揺れ。どれも CSS の遅延で、音の impact に合わせる */
function impact(name, pop) {
  if (calm()) return;
  const at = SOUNDS[name].impact;
  const level = POWER[name] ?? 1;
  pop?.style.setProperty('--hit', `${at}s`);
  pop?.classList.add('hit');
  const start = performance.now() + at * 1000;
  const parts = ['wave'];
  if (start - flashed >= FLASH_GAP) {
    flashed = start;
    parts.push('flash');
  }
  for (const part of parts) {
    const n = node(`${part} l${level}`, '', stage());
    n.style.setProperty('--hit', `${at}s`);
    setTimeout(() => n.remove(), at * 1000 + 600);
  }
  if (level >= 2) shake(level, at);
}

function burst(count, cls, at = 0) {
  if (calm()) return;
  const box = node(`burst ${cls}`, '', stage());
  for (let i = 0; i < count; i++) {
    const p = node('bit', '', box);
    const a = (i / count) * Math.PI * 2;
    const far = 90 + (i % 5) * 34;
    p.style.setProperty('--x', `${Math.cos(a) * far}px`);
    p.style.setProperty('--y', `${Math.sin(a) * far}px`);
    p.style.setProperty('--h', `${(i * 47) % 360}`);
    p.style.setProperty('--hit', `${at}s`);
  }
  setTimeout(() => box.remove(), at * 1000 + 1300);
}

const DICE = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const die = (n) => `<span class="die">${DICE[n - 1]}</span>`;

/** 記録に増えた出来事を見せる。text は、画面の側の言い方（{ who, finger, card, reason }） */
export function playEvents(events, text) {
  for (const e of events) {
    const side = e.player === 0 ? 'you' : 'cpu';
    const who = text.who(e.player);
    switch (e.type) {
      case 'first':
        show(side, `<div class="dice">${die(e.rolls[0])}<b>対</b>${die(e.rolls[1])}</div><p>${who}が先手！</p>`, 1100, ['dice']);
        break;
      case 'roll':
        show(side, `<div class="dice">${die(e.roll)}</div><p>${who}の指は <strong>${e.finger === undefined ? '好きな指' : text.finger(e.finger)}</strong></p>`, 950, ['dice']);
        break;
      case 'finger':
        show(side, `<p>${e.designated ? `${who}が指を指定` : who}</p><strong class="big">${text.finger(e.finger)}</strong>`, 800, ['pick']);
        break;
      case 'reveal': {
        const bluff = text.isDefense(e.card);
        show(`card-pop ${bluff ? 'bluff' : 'attack'}`,
          `<div class="flipcard"><div class="face back">伏</div><div class="face front">${text.card(e.card)}</div></div><p><strong>${bluff ? 'はったり！ 何も起きない' : text.effect(e.card)}</strong></p>`,
          1300, ['card-flip'], bluff ? ['bluff'] : [e.card, { good: e.player !== 0 }]);
        break;
      }
      case 'pass':
        show(`fly-card ${side}`, '<div class="face back">伏</div><p>札を伏せた</p>', 700, ['card-hide']);
        break;
      case 'defense':
        show(`card-pop ${side}`, `<div class="face front">${text.card(e.card)}</div><p>${who}の守り札</p>`, 800, ['guard']);
        break;
      case 'word':
        show(`relay from-${side}`, `<p>${who}「${text.word(e)}」</p><div class="glyph">${e.next}</div><p>${e.player === 0 ? 'CPU' : 'あなた'}に渡った！</p>`, 1200, ['word-ok'], ['throw']);
        break;
      case 'badWord':
        play('word-ng');
        break;
      case 'unwind':
        if (e.points) {
          const snd = `score-${Math.min(e.count, 4)}`;
          show(`score ${side} n${e.count}`, `<p>${who}がほどいた</p><strong class="big">+${e.points}点</strong>`, 1100, [snd, { good: e.player === 0 }]);
          if (hasDom()) burst(e.count * 16, side, SOUNDS[snd].impact);
        } else show(side, `<p>${who}がほどいた（0点）</p>`, 700, ['score-0']);
        break;
      case 'collapse':
        show('collapse', `<strong class="big">崩れ！</strong><p>${who}：${text.reason(e.reason)}${e.points ? `<br>${text.who(e.to)}に +${e.points}点` : ''}</p>`, 1500, ['collapse', { good: e.player !== 0 }]);
        break;
      default:
    }
  }
}

function shake(level, at) {
  const t = document.getElementById('table');
  if (!t?.classList) return;
  t.classList.remove('shake', 'l1', 'l2', 'l3');
  void t.offsetWidth; // 続けて当たっても、もう一度揺らす
  t.style.setProperty('--hit', `${at}s`);
  t.classList.add('shake', `l${level}`);
}

/** 勝敗。won: true / false / null（引き分け） */
export function fanfare(won) {
  const name = won === null ? 'draw' : won ? 'win' : 'lose';
  if (hasDom()) clearFx({ keepSounds: true });
  play(name);
  if (!hasDom()) return;
  impact(name);
  const at = SOUNDS[name].impact;
  if (won) for (const t of [0, 0.45, 0.8]) burst(36, 'you', at + t);
}
