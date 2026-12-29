// 演出と音。どれも画面に重ねて見せるだけで、操作を待たせず、時計も進行も触らない。
// 素材は使わない（音は WebAudio で作り、絵は CSS と文字）。画面の無い所（試験）では何もしない。
const hasDom = () => typeof document !== 'undefined' && !!document.body?.appendChild;
const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- 音 ----
let audio = null;
let muted = false;
try { muted = globalThis.localStorage?.getItem('yubigarami-mute') === '1'; } catch { /* 保存できなくてもよい */ }
export const isMuted = () => muted;
export function setMuted(v) {
  muted = v;
  try { globalThis.localStorage?.setItem('yubigarami-mute', v ? '1' : '0'); } catch { /* 同上 */ }
}
/** 操作の中で呼ぶ。操作の前には音の仕組みを作らない */
export function unlockAudio() {
  const Ctx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (muted || !Ctx) return;
  audio ??= new Ctx();
  if (audio.state === 'suspended') audio.resume();
}
// [周波数, 始まる秒, 長さ, 波形, 終わりの周波数]
const SOUNDS = {
  dice: [[520, 0, 0.04, 'square'], [430, 0.09, 0.04, 'square'], [610, 0.18, 0.04, 'square'], [880, 0.32, 0.12, 'triangle']],
  place: [[220, 0, 0.14, 'sine', 90]],
  word: [[523, 0, 0.1, 'triangle'], [784, 0.09, 0.18, 'triangle']],
  card: [[300, 0, 0.16, 'sawtooth', 700]],
  bluff: [[500, 0, 0.12, 'square'], [380, 0.13, 0.22, 'square', 250]],
  score: [[523, 0, 0.1, 'square'], [659, 0.08, 0.1, 'square'], [784, 0.16, 0.1, 'square'], [1047, 0.24, 0.3, 'square']],
  collapse: [[200, 0, 0.5, 'sawtooth', 40], [90, 0.05, 0.5, 'square', 30]],
  tick: [[1200, 0, 0.04, 'square']],
  win: [[523, 0, 0.15, 'square'], [523, 0.16, 0.1, 'square'], [784, 0.3, 0.2, 'square'], [1047, 0.52, 0.5, 'triangle']],
  lose: [[392, 0, 0.25, 'triangle'], [330, 0.25, 0.25, 'triangle'], [262, 0.5, 0.5, 'triangle']],
};
export function sound(name) {
  if (muted || !audio) return;
  for (const [f, at, len, type, to] of SOUNDS[name]) {
    const t = audio.currentTime + at;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t + len);
    gain.gain.setValueAtTime(0.08, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + len);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + len);
  }
}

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
function stage() {
  layer ??= node('fx', '', document.body);
  layer.setAttribute('aria-hidden', 'true'); // 同じ内容は、操作の欄の一覧が読み上げる
  return layer;
}
/** 見せ物を1つ、順番に出す。進行は待たない */
function show(cls, html, ms, snd) {
  const mine = generation;
  queue = queue.then(() => new Promise((done) => {
    if (mine !== generation) return done();
    const n = node(`pop ${cls}`, html, stage());
    place(n);
    if (snd) sound(snd);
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
/** 残っている見せ物を捨てる（新しいゲーム、自分の入力の番） */
export function clearFx() {
  generation++;
  if (layer) layer.innerHTML = '';
  queue = Promise.resolve();
}

function burst(count, cls) {
  if (calm()) return;
  const box = node(`burst ${cls}`, '', stage());
  for (let i = 0; i < count; i++) {
    const p = node('bit', '', box);
    const a = (i / count) * Math.PI * 2;
    const far = 90 + (i % 5) * 34;
    p.style.setProperty('--x', `${Math.cos(a) * far}px`);
    p.style.setProperty('--y', `${Math.sin(a) * far}px`);
    p.style.setProperty('--h', `${(i * 47) % 360}`);
  }
  setTimeout(() => box.remove(), 1300);
}

const DICE = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const die = (n) => `<span class="die">${DICE[n - 1]}</span>`;

/** 記録に増えた出来事を見せる。text は、画面の側の言い方（{ who, finger, card, reason }） */
export function playEvents(events, text) {
  if (!hasDom()) return;
  for (const e of events) {
    const side = e.player === 0 ? 'you' : 'cpu';
    const who = text.who(e.player);
    switch (e.type) {
      case 'first':
        show(side, `<div class="dice">${die(e.rolls[0])}<b>対</b>${die(e.rolls[1])}</div><p>${who}が先手！</p>`, 1100, 'dice');
        break;
      case 'roll':
        show(side, `<div class="dice">${die(e.roll)}</div><p>${who}の指は <strong>${e.finger === undefined ? '好きな指' : text.finger(e.finger)}</strong></p>`, 950, 'dice');
        break;
      case 'finger':
        show(side, `<p>${e.designated ? `${who}が指を指定` : who}</p><strong class="big">${text.finger(e.finger)}</strong>`, 800);
        break;
      case 'reveal': {
        const bluff = text.isDefense(e.card);
        show(`card-pop ${bluff ? 'bluff' : 'attack'}`,
          `<div class="flipcard"><div class="face back">伏</div><div class="face front">${text.card(e.card)}</div></div><p><strong>${bluff ? 'はったり！ 何も起きない' : text.effect(e.card)}</strong></p>`,
          1300, bluff ? 'bluff' : 'card');
        break;
      }
      case 'pass':
        show(`fly-card ${side}`, '<div class="face back">伏</div><p>札を伏せた</p>', 700, 'card');
        break;
      case 'defense':
        show(`card-pop ${side}`, `<div class="face front">${text.card(e.card)}</div><p>${who}の守り札</p>`, 800, 'card');
        break;
      case 'word':
        show(`relay from-${side}`, `<p>${who}「${text.word(e)}」</p><div class="glyph">${e.next}</div><p>${e.player === 0 ? 'CPU' : 'あなた'}に渡った！</p>`, 1200, 'word');
        break;
      case 'unwind':
        if (e.points) {
          show(`score ${side}`, `<p>${who}がほどいた</p><strong class="big">+${e.points}点</strong>`, 1100, 'score');
          burst(28, side);
        } else show(side, `<p>${who}がほどいた（0点）</p>`, 700);
        break;
      case 'collapse':
        show('collapse', `<strong class="big">崩れ！</strong><p>${who}：${text.reason(e.reason)}${e.points ? `<br>${text.who(e.to)}に +${e.points}点` : ''}</p>`, 1500, 'collapse');
        shake();
        break;
      default:
    }
  }
}

function shake() {
  if (calm()) return;
  const t = document.getElementById('table');
  if (!t?.classList) return;
  t.classList.remove('shake');
  void t.offsetWidth; // 続けて崩れても、もう一度揺らす
  t.classList.add('shake');
}

/** 勝敗。won: true / false / null（引き分け） */
export function fanfare(won) {
  if (!hasDom()) return;
  clearFx();
  sound(won === false ? 'lose' : 'win');
  if (won) for (const t of [0, 350, 700]) setTimeout(() => burst(36, 'you'), t);
}
