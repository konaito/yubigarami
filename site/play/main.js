// 画面。判定は game.js / rules.js、CPU は cpu.js。通信は同じ場所の辞書の読み込みだけ。
import * as G from './game.js';
import * as C from './cpu.js';
import * as F from './fx.js';
import * as A from './sound.js';
import { drawHands, resetHands } from './hands.js';
import { seededRng } from './seed.js';
import { BOARD, CARDS, DEFENSE, FINGERS, GROUPS, POINTS, groupOf, held, judgeWord, nextLetter, seion, toHiragana } from './rules.js';

const { winner } = G;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const YOU = 0;
const CPU = 1;
// ?seed=数 を付けると、同じ配り・出目の対局を作り直せる（録画と不具合の再現用。無ければ毎回違う）
const seed = new URLSearchParams(globalThis.location?.search ?? '').get('seed');
let rng = Math.random;
const CPU_DELAY = 900; // 出目や字の受け渡しを目で追える間合い
const EFFECTS = { shibari: 'しばり発動！ 4文字以上', yubi: 'ゆび指定発動！' };
const fxText = {
  who: (i) => (i === null ? '' : name(i)),
  finger: (f) => FINGERS[f],
  card: (c) => CARDS[c],
  effect: (c) => EFFECTS[c],
  isDefense: (c) => DEFENSE.includes(c),
  reason: (r) => REASONS[r],
  word: (e) => esc(e.word),
};

let dict, vocab, s, opts, ui;

async function load() {
  const get = async (f) => {
    const r = await fetch(`data/${f}`);
    if (!r.ok) throw new Error(f);
    return r.text();
  };
  try {
    const [c, n, v] = await Promise.all([get('common.tsv'), get('nouns.txt'), get('version.json')]);
    const kanji = new Map(c.trim().split('\n').map((l) => l.split('\t')));
    dict = { kanji, all: new Set([...kanji.keys(), ...n.trim().split('\n')]) };
    vocab = C.buildVocabulary([...kanji.keys()]);
    $('dict-date').textContent = `（辞書の日付 ${JSON.parse(v).jmdictDate}）`;
    $('start').textContent = 'CPU と遊ぶ';
    $('start').disabled = false;
  } catch {
    $('start').textContent = '辞書を読み込めませんでした。再読み込みしてください';
  }
}
const isNoun = (w) => dict.all.has(w);
const show = (id) => ['intro', 'game', 'result'].forEach((m) => ($(m).hidden = m !== id));
const name = (i) => (i === YOU ? 'あなた' : 'CPU');
const withKanji = (w) => (dict.kanji.get(w) ? `${w}（${dict.kanji.get(w)}）` : w);

function start() {
  opts = { seconds: Number($('opt-time').value), stumble: $('opt-stumble').checked };
  clearInterval(ui?.tick);
  if (seed !== null) rng = seededRng(Number(seed));
  F.clearFx();
  resetHands();
  s = G.createGame({ rng });
  ui = { seen: 0, preview: null, busy: false, message: '', unknown: null, left: 0, running: false, tick: null, draft: '', approvals: 0, seconds: [], cpuReport: null, announced: null, slam: null, typedAt: 0 };
  A.bgm.start('battle');
  show('game');
  scrollTo(0, 0);
  proceed();
}

// ---- 進行 ----
function proceed() {
  ui.preview = null;
  ui.message = '';
  if (s.phase === 'over' && ui.cpuReport === null) return finish();
  if (s.phase !== 'over' && ui.cpuReport === null && G.actor(s) === CPU) return cpuStep();
  render();
}

/** CPU の操作を1つ進め、CPU の手番が終わったら結果を見せて止まる */
function cpuStep() {
  ui.busy = true;
  render();
  setTimeout(() => {
    const turn = s.turn;
    const mine = G.current(s) === CPU;
    const empty = s.cell === null;
    act();
    if (empty && s.cell !== null && s.turn === turn) slammed(G.current(s));
    ui.busy = false;
    if (mine && (s.turn !== turn || s.phase === 'over')) ui.cpuReport = turn;
    proceed();
  }, CPU_DELAY);
}

function act() {
  const view = C.viewFor(s, CPU);
  if (s.phase === 'unwind') G.unwind(s, C.chooseUnwind(view, rng));
  else if (s.phase === 'designate' || s.phase === 'chooseFinger') G.chooseFinger(s, C.chooseFingerFor(view, rng));
  else if (s.phase === 'defense') G.useDefense(s, C.chooseDefense(view, vocab, rng));
  else if (s.phase === 'pass') G.passCard(s, C.choosePass(view, rng));
  else if (s.cell === null) {
    const cell = C.chooseCell(view, rng);
    if (cell === null) G.collapse(s, 'reach');
    else G.place(s, cell);
  } else {
    const word = C.chooseWord(view, vocab, rng, { stumble: opts.stumble });
    if (word === null) G.collapse(s, 'time');
    else G.submitWord(s, word, isNoun);
  }
}

/** 指を盤に置いた。3本目からは苦しい音を重ねる */
function slammed(player) {
  ui.slam = s.cell;
  A.play('slam');
  const fingers = held(s.players[player]);
  if (fingers >= 3) A.play('strain', { level: fingers });
  F.strike('slam');
}

// ---- 時計 ----
function startClock() {
  F.clearFx({ keepSounds: true }); // 時計が動く間は、盤に何も重ねない
  ui.beeped = 0;
  ui.left = opts.seconds * 1000;
  ui.used = 0;
  ui.running = true;
  let last = performance.now();
  clearInterval(ui.tick);
  ui.tick = setInterval(() => {
    const now = performance.now();
    if (ui.running && !document.hidden && !$('howto').open) {
      ui.used += now - last;
      if (opts.seconds) ui.left -= now - last;
    }
    last = now;
    drawClock();
    if (opts.seconds && ui.left <= 0) failWord('time');
  }, 200);
}
function stopClock() {
  clearInterval(ui.tick);
  ui.running = false;
  $('timebar').hidden = true;
  A.bgm.start('battle');
  ui.seconds.push(Math.round(ui.used / 1000));
}
function drawClock() {
  const el = $('clock');
  if (!el) return;
  el.textContent = opts.seconds ? `残り ${Math.max(0, Math.ceil(ui.left / 1000))} 秒${ui.running ? '' : '（停止中）'}` : '時間は無制限';
  el.classList.toggle('low', !!opts.seconds && ui.left < 10000);
  const sec = Math.ceil(ui.left / 1000);
  const counting = !!opts.seconds && ui.running && !document.hidden && !$('howto').open;
  if (counting) A.bgm.start(sec <= 10 ? 'rush' : 'battle');
  if (counting && sec <= 10 && sec > 0 && ui.beeped !== sec) {
    ui.beeped = sec;
    if (sec <= 5) A.play('rush', { sec });
    else A.play('tick');
  }
  const bar = $('timebar');
  bar.hidden = !opts.seconds || !ui.running;
  bar.style?.setProperty('--left', String(Math.max(0, ui.left / (opts.seconds * 1000 || 1))));
  bar.classList.toggle('low', ui.left < 10000);
}
function failWord(reason) {
  stopClock();
  ui.unknown = null;
  ui.draft = '';
  report(() => G.collapse(s, reason));
}
/** 自分の操作で崩れたか対局が終わったら、何が起きたかを見せて止まる */
function report(action) {
  const turn = s.turn;
  action();
  if (s.phase === 'over' || s.log.some((e) => e.turn === turn && e.type === 'collapse')) ui.cpuReport = turn;
  proceed();
}

function submit(approved = false) {
  const raw = approved ? ui.unknown : $('word').value;
  ui.draft = raw;
  // 時計を止めるかは、裁きを見てから決める
  const r = judgeWord(raw, { topic: s.topic, nakama: s.defense === 'nakama', shibari: s.shibari, used: s.used, passed: s.passed }, isNoun, approved);
  if (r.code === 'retry' || r.code === 'unknown') {
    ui.unknown = r.code === 'unknown' ? r.word : null;
    ui.running = r.code !== 'unknown';
    ui.message = r.message;
    A.play(r.code === 'unknown' ? 'word-ask' : 'word-ng');
    return render();
  }
  stopClock();
  if (approved) ui.approvals++;
  ui.unknown = null;
  ui.draft = '';
  report(() => G.submitWord(s, raw, isNoun, { approved, seconds: ui.seconds.at(-1) }));
}

// ---- 表示 ----
function sentence(e) {
  const who = e.player === null ? '' : name(e.player);
  switch (e.type) {
    case 'first': return `サイコロ あなた${e.rolls[0]}・CPU${e.rolls[1]} → 先手は${who}`;
    case 'start': return `${who}の手番は始まり札「${e.letter}」から`;
    case 'reveal': return `${who}が伏せ札をめくった: ${CARDS[e.card]}${DEFENSE.includes(e.card) ? '（はったり。何も起きない）' : ''}`;
    case 'roll': return e.finger === undefined ? `${who}のサイコロは6（好きな指）` : `${who}のサイコロは${e.roll} → ${FINGERS[e.finger]}`;
    case 'finger': return e.designated ? `${who}が指を指定: ${FINGERS[e.finger]}` : `${who}は${FINGERS[e.finger]}を選んだ`;
    case 'defense': return `${who}が「${CARDS[e.card]}」を使った`;
    case 'word': return `${who}「${e.word === toHiragana(e.word) && e.player === CPU ? withKanji(e.word) : e.word}」→ 次の字は「${e.next}」${e.approved ? '（自分で認めた）' : ''}`;
    case 'badWord': return `${who}「${e.word}」`;
    case 'pass': return e.player === YOU ? `あなたは「${CARDS[e.card]}」を伏せて渡した` : 'CPU が札を1枚伏せて渡した';
    case 'unwind': return `${who}が${e.count}本ほどいて ${e.points}点${e.end ? '（最後の手番）' : ''}`;
    case 'collapse': return `${who}が崩れた（${REASONS[e.reason]}）${e.points ? `→ ${name(e.to)}に${e.points}点` : '（点は入らない）'}`;
    default: return 'ゲーム終了';
  }
}
const REASONS = { time: '言葉が間に合わない', reach: '指が届かない', n: '「ん」で終わった' };

function renderBoard() {
  const yourPlace = !ui.busy && ui.cpuReport === null && s.phase === 'word' && G.current(s) === YOU && s.cell === null;
  const open = yourPlace ? G.reachableCells(s) : [];
  // 守り札を選ぶ段階でも、どこに置けるかは見える
  const peek = ui.cpuReport === null && s.phase === 'defense' && G.current(s) === YOU;
  const hint = peek ? G.reachableCells(s, null) : open;
  const group = groupOf(s.topic);
  $('board').replaceChildren(...BOARD.map((g, cell) => {
    const b = document.createElement('button');
    const owner = s.players.findIndex((p) => p.fingers.includes(cell));
    const finger = owner < 0 ? null : s.players[owner].fingers.indexOf(cell);
    b.className = `g-${g ?? 'none'}`;
    b.type = 'button';
    b.innerHTML = g ? `<span class="mark">${GROUPS[g].mark}</span><span class="label">${GROUPS[g].label}</span>` : '<span class="label">空き地</span>';
    b.setAttribute('aria-label', `${Math.floor(cell / 6) + 1}行${(cell % 6) + 1}列 ${g ? GROUPS[g].label : '空き地'}`);
    if (owner >= 0) {
      b.className += ` held ${owner === YOU ? 'you' : 'cpu'}`;
      b.setAttribute('aria-label', `${b.getAttribute('aria-label')} ${name(owner)}の${FINGERS[finger]}`);
    }
    if (hint.includes(cell)) b.classList.add('open');
    else if ((yourPlace || peek) && owner < 0 && g === group) b.classList.add('far');
    if (ui.preview === cell) b.classList.add('preview');
    if (ui.slam === cell) b.classList.add('slam');
    if (open.includes(cell)) b.onclick = () => {
      if (ui.preview !== cell) {
        ui.preview = cell;
        A.play('select');
      } else {
        ui.draft = $('word')?.value ?? '';
        ui.preview = null;
        G.place(s, cell);
        slammed(YOU);
      }
      render();
    };
    return b;
  }));
}

/** sound は押した音。押した結果の音が別にあるボタンは null */
function button(label, onClick, primary = false, sound = 'button') {
  const b = document.createElement('button');
  b.textContent = label;
  b.type = 'button';
  if (primary) b.className = 'primary';
  b.onclick = () => {
    if (sound) A.play(sound);
    onClick();
  };
  return b;
}

function renderPanel() {
  const panel = $('panel');
  const me = s.players[YOU];
  const add = (html) => panel.insertAdjacentHTML('beforeend', html);
  const todo = (t) => add(`<p class="todo">${t}</p>`);
  // 手番の中の、いまの段階
  const steps = (now) => add(`<ol class="steps">${['指を決める', 'マスを押す', '言葉を言う', '札を渡す'].map((t, i) => `<li class="${i === now ? 'now' : i < now ? 'done' : ''}">${t}</li>`).join('')}</ol>`);
  panel.replaceChildren();
  const thisTurn = (turn) => `<ul class="note">${s.log.filter((e) => e.turn === turn && e.type !== 'over').map((e) => `<li>${esc(sentence(e))}</li>`).join('')}</ul>`;

  if (ui.cpuReport !== null) {
    const collapsed = s.log.some((e) => e.turn === ui.cpuReport && e.type === 'collapse');
    todo(s.order[ui.cpuReport] === CPU ? 'CPU の手番が終わりました。確かめて次へ' : collapsed ? 'あなたは崩れました。確かめて次へ' : '最後の手番が終わりました。確かめて次へ');
    add(thisTurn(ui.cpuReport));
    panel.append(button(s.phase === 'over' ? '結果を見る' : '次へ', () => { ui.cpuReport = null; proceed(); }, true));
    return;
  }
  if (ui.busy) {
    todo(G.current(s) === CPU ? 'CPU の手番です…' : 'CPU が指を指定しています…');
    add(`<p>お題 <span class="topic">${esc(s.topic)}</span></p>` + thisTurn(s.turn));
    return;
  }
  if (s.phase === 'designate') {
    todo('CPU の手番: あなたの「ゆび指定」です。CPU に使わせる指を選んでください');
    add(`<p>CPU のお題 <span class="topic">${esc(s.topic)}</span>。届くマスが少なくなる指が有利です。</p>`);
    G.freeFingers(s.players[CPU]).forEach((f) => panel.append(button(FINGERS[f], () => { G.chooseFinger(s, f); proceed(); }, false, null)));
    return;
  }

  const topic = `<p>お題 <span class="topic">${esc(s.topic)}</span> ${s.passer === null ? '（始まり札）' : '（CPU から）'}${s.shibari ? ' <b>しばり: 4文字以上</b>' : ''}</p>`;
  const recent = s.passed.slice(-3);
  const banned = `<p class="note banned">渡せない字（これで終わる言葉は不可）: ${recent.length ? recent.join('・') : 'なし'}　／「ん」は崩れ</p>`;

  if (s.phase === 'unwind') {
    const n = held(me);
    todo(n >= 4 ? '指が4本です。必ずほどいて点にします' : `指が${n}本あります。ほどきますか？`);
    add(topic + `<p>ほどくと ${POINTS[n]}点。持ち続けて次に${n + 1}本目を置けば、ほどく点は ${POINTS[n + 1] ?? 9}点。${s.pending ? '<b>伏せ札があります（めくる前に決めます）。</b>' : ''}</p>`);
    panel.append(button(`ほどく（+${POINTS[n]}点）`, () => { G.unwind(s, true); proceed(); }, true, null));
    if (n < 4) panel.append(button('持ち続ける', () => { G.unwind(s, false); proceed(); }));
  } else if (s.phase === 'chooseFinger') {
    steps(0);
    todo('サイコロは6。置く指を選んでください');
    add(topic);
    G.freeFingers(me).forEach((f) => panel.append(button(FINGERS[f], () => { G.chooseFinger(s, f); proceed(); }, false, null)));
  } else if (s.phase === 'defense') {
    const can = G.reachableCells(s, null).length;
    steps(0);
    todo(can ? '準備ができたら「時計を返す」を押してください' : '守り札を使うか決めて、時計を返してください');
    add(topic + `<p>置く指は <b>${FINGERS[s.finger]}</b>。光っているマスに置けます。</p>` + banned);
    if (!can) add('<p class="msg">この指はどのマスにも届きません。「どこでも」が無ければ崩れます。</p>');
    const go = (card) => () => {
      G.useDefense(s, card);
      if (!G.reachableCells(s).length) return report(() => G.collapse(s, 'reach'));
      if (card) A.play('guard');
      startClock();
      render();
    };
    panel.append(button(can ? '使わずに時計を返す' : '崩れる', go(null), true, can ? 'button' : null));
    for (const c of DEFENSE) if (me.hand.includes(c)) panel.append(button(`「${CARDS[c]}」を使って時計を返す`, go(c), false, null));
    add('<p class="note">押すと時計が動きます。次に、光るマスを押して、言葉を打ちます。</p>');
  } else if (s.phase === 'word') {
    const placed = s.cell !== null;
    steps(placed ? 2 : 1);
    todo(!placed ? `① 光るマスを選ぶ（${FINGERS[s.finger]}）${ui.preview !== null ? ' → 同じマスをもう一度押すと決定' : ''}` : `② 「${s.topic}」で始まる名詞を打つ${s.shibari ? '（しばり: 4文字以上）' : ''}`);
    add(topic + `<p id="clock" class="timer"></p>` + banned);
    if (s.defense === 'nakama') add(`<p class="note hint">なかま: 「${[...GROUPS[groupOf(s.topic)].chars].join('')}」のどれで始めてもよい</p>`);
    else if (seion(s.topic) !== s.topic) add(`<p class="note hint">「${seion(s.topic)}」で始めてもよい</p>`);
    const form = document.createElement('form');
    form.innerHTML = '<input id="word" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ひらがな・カタカナ" aria-label="言葉"> <button class="primary">言う</button><p id="preview" class="note"></p>';
    if (!placed) form.className = 'waiting'; // 狭い画面では、指を置くまで入力欄を隠して盤を見せる
    panel.append(form);
    const input = $('word');
    input.value = ui.draft;
    const preview = () => {
      const w = toHiragana(input.value);
      const next = /^[ぁ-ゖー]{2,}$/.test(w) ? nextLetter(w) : '';
      $('preview').textContent = !next ? '' : next === 'ん' ? '「ん」で終わっています。出すと崩れます' : `相手に渡る字: ${next}`;
    };
    // 変換中は鳴らさず、確定したときに1回鳴らす
    const typed = () => {
      if (performance.now() - ui.typedAt < 60) return;
      ui.typedAt = performance.now();
      A.play('type');
    };
    input.oninput = (e) => { ui.draft = input.value; preview(); if (!e?.isComposing) typed(); };
    input.oncompositionend = typed;
    preview();
    // 変換を確定する Enter で送らない
    input.onkeydown = (e) => { if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) e.preventDefault(); };
    form.onsubmit = (e) => {
      e.preventDefault();
      if (s.cell === null) { A.play('word-ng'); ui.message = '先にマスを選んで指を置いてください。'; ui.draft = input.value; return render(); }
      submit();
    };
    add(`<p class="msg">${esc(ui.message)}</p>`);
    if (ui.unknown) {
      add(`<p class="ask">「${esc(ui.unknown)}」は名詞で、ほかの人にも通じる言葉ですか？（時計は止まっています）</p>`);
      const answers = [button('名詞なので認める', () => submit(true), false, null), button('言い直す', () => { ui.unknown = null; ui.running = true; ui.message = ''; ui.draft = ''; render(); })];
      for (const b of answers) b.className += ' ask';
      panel.append(...answers);
    } else panel.append(button('あきらめる（崩れ）', () => { if (confirm('崩れにします。よいですか？')) failWord('time'); }, false, null));
    if (placed) input.focus({ preventScroll: true });
    drawClock();
  } else if (s.phase === 'pass') {
    const last = s.words.at(-1);
    steps(3);
    todo('札を1枚伏せて渡しますか？（「伏せない」でも大丈夫）');
    add(`<p>「${esc(last.word)}」を言いました。CPU のお題は <span class="topic">${esc(s.topic)}</span></p><p class="note">攻め札は効きます。守り札は「はったり」です。CPU からは中身が見えません。</p>`);
    panel.append(button('伏せない', () => { G.passCard(s, null); proceed(); }, true));
    for (const c of new Set(me.hand)) panel.append(button(`「${CARDS[c]}」を伏せる${DEFENSE.includes(c) ? '（はったり）' : ''}`, () => { G.passCard(s, c); proceed(); }, false, null));
  }
  // 出来事の一覧は、操作の下に置く（狭い画面で操作が隠れないように）
  add(thisTurn(s.turn));
}

/** どちらの組かの札。指の本数は丸の数、手番の側は光る */
function plate(i, points) {
  const p = s.players[i];
  const n = held(p);
  const turn = s.phase !== 'over' && G.current(s) === i;
  const pips = [0, 1, 2, 3, 4].map((k) => `<i class="${k < n ? 'on' : ''}"></i>`).join('');
  const strain = ['ゆったり', 'よゆう', 'きつい', '苦しい！', '限界！'][n] ?? '限界！';
  return `<div class="plate ${i === YOU ? 'you' : 'cpu'} strain-${n}${turn ? ' turn' : ''}"><b>${name(i)}${turn ? 'の番' : ''}</b><span class="pts">${points}</span><span class="pips">${pips}</span><span class="sub">指${n}本 ${strain}・崩れ${p.collapses}${i === CPU ? `・札${p.hand.length}` : ''}</span></div>`;
}

function drawFingers() {
  if (!s || $('game').hidden) return;
  const choosing = s.finger !== null && s.cell === null && ['defense', 'word'].includes(s.phase);
  drawHands($('hands'), $('board'), s.players, choosing ? { player: G.current(s), finger: s.finger } : null);
}

function render() {
  A.hold('ask', !!ui.unknown && s.phase === 'word');
  if (s.phase !== 'over' && ui.cpuReport === null && ui.announced !== s.turn) {
    ui.announced = s.turn;
    A.play(G.current(s) === YOU ? 'turn-you' : 'turn-cpu');
  }
  const me = s.players[YOU];
  const events = s.log.slice(ui.seen);
  ui.seen = s.log.length;
  const g = groupOf(s.topic);
  $('status').innerHTML = `${plate(YOU, `${me.points}点`)}<div class="center"><span class="round"><b>${G.round(s)}</b>/${s.rounds}周</span><span class="letter g-${g}">${s.topic}</span><span class="what">${name(G.current(s))}の受けた字</span>${s.pending ? '<span class="trap">伏せ札あり</span>' : ''}</div>${plate(CPU, '点は秘密')}`;
  renderPanel();
  renderBoard();
  ui.slam = null;
  fit();
  $('hand').innerHTML = `<h2>あなたの手札</h2>${me.hand.map((c) => `<span class="card ${DEFENSE.includes(c) ? 'def' : 'atk'}"><b>${CARDS[c]}</b>（${DEFENSE.includes(c) ? '守り' : '攻め'}）</span>`).join('') || 'なし'}`;
  $('log').innerHTML = s.log.map((e) => `<li>${esc(sentence(e))}</li>`).reverse().join('');
  // 時計が動く間（守り札を使った直後）は、演出を出さない
  F.playEvents(ui.running ? [] : events, fxText);
}

// ---- 画面の大きさ。文字のキーボードが出たら、お題と入力と盤を、見える高さに収める ----
function fit() {
  const vv = globalThis.visualViewport;
  if (vv && document.body?.style) {
    document.body.style.setProperty('--vvh', `${vv.height}px`);
    document.body.style.setProperty('--vvt', `${vv.offsetTop}px`);
    const typing = document.activeElement?.id === 'word' && vv.height < 600 && vv.width < 720;
    document.body.classList.toggle('kb', typing);
  }
  drawFingers();
}

// ---- 振り返り ----
function finish() {
  A.hold('ask', false);
  A.bgm.stop();
  show('result');
  document.body?.classList.remove('kb');
  scrollTo(0, 0);
  const w = winner(s);
  F.fanfare(w === null ? null : w === YOU);
  const logs = (type, i) => s.log.filter((e) => e.type === type && e.player === i);
  const rows = [0, 1].map((i) => {
    const collapses = logs('collapse', i);
    const unwinds = logs('unwind', i);
    const used = [...logs('defense', i), ...logs('pass', i)].map((e) => CARDS[e.card] + (e.type === 'pass' ? '（伏せ）' : ''));
    const count = (list) => Object.entries(list.reduce((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {})).map(([k, n]) => `${k}×${n}`).join('、') || 'なし';
    return {
      点: s.players[i].points,
      崩れた回数: collapses.length,
      崩れた理由: count(collapses.map((e) => REASONS[e.reason])),
      崩し点で得た点: s.log.filter((e) => e.type === 'collapse' && e.to === i).reduce((n, e) => n + e.points, 0),
      ほどいた回数: unwinds.length,
      ほどいた本数: unwinds.reduce((n, e) => n + e.count, 0),
      使った札: count(used),
    };
  });
  const avg = ui.seconds.length ? Math.round(ui.seconds.reduce((a, b) => a + b, 0) / ui.seconds.length) : 0;
  const points = s.history.map((h, i) => `<tr><td>${i + 1}</td><td>${name(s.order[i])}</td><td>${h[0]}</td><td>${h[1]}</td></tr>`).join('');
  $('result').innerHTML = `
    <h2 class="verdict ${w === null ? 'draw' : w === YOU ? 'won' : 'lost'}">${w === null ? '引き分け' : w === YOU ? 'あなたの勝ち' : 'CPU の勝ち'}<span>（${s.players[0].points} 対 ${s.players[1].points}）</span></h2>
    <h2>試遊の振り返り</h2>
    <div class="scroll"><table><tr><th></th><th>あなた</th><th>CPU</th></tr>${Object.keys(rows[0]).map((k) => `<tr><th>${k}</th><td>${esc(rows[0][k])}</td><td>${esc(rows[1][k])}</td></tr>`).join('')}</table></div>
    <p>あなたが言葉に使った時間: 平均 ${avg}秒（制限 ${opts.seconds || '無'}${opts.seconds ? '秒' : ''}）／自分で認めた言葉: ${ui.approvals}回</p>
    <h2>点の動き</h2>
    <table><tr><th>手番</th><th>した側</th><th>あなた</th><th>CPU</th></tr>${points}</table>
    <h2>全部の記録</h2>
    <ol>${s.log.map((e) => `<li>${esc(sentence(e))}</li>`).join('')}</ol>`;
  const copy = button('記録をコピー', async () => {
    try {
      await navigator.clipboard.writeText($('result').innerText);
      copy.textContent = 'コピーしました';
    } catch {
      copy.textContent = 'コピーできませんでした。画面を選んでコピーしてください';
    }
  });
  $('result').querySelector('h2').after(button('もう一度遊ぶ', () => { A.bgm.start('calm'); show('intro'); }, true), copy);
}

$('start').onclick = () => {
  A.unlock();
  A.play('button');
  start();
};
// 音は最初の操作の後から。指では pointerup が、キーでは keydown が操作になる
for (const type of ['pointerdown', 'pointerup', 'keydown', 'click']) addEventListener(type, () => A.unlock(), true);
addEventListener('visibilitychange', () => A.hold('hidden', document.hidden));
const TOGGLES = { bgm: 'BGM', se: '効果音' };
function drawToggles() {
  for (const [kind, label] of Object.entries(TOGGLES)) {
    const b = $(`${kind}-toggle`);
    const on = A.isEnabled(kind);
    b.textContent = `${on ? (kind === 'bgm' ? '♪' : '🔊') : '🔇'}${label}`;
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', `${label}: ${on ? 'あり' : 'なし'}`);
  }
}
for (const kind of Object.keys(TOGGLES)) {
  $(`${kind}-toggle`).onclick = () => {
    A.setEnabled(kind, !A.isEnabled(kind));
    A.unlock();
    A.play('button');
    drawToggles();
  };
}
function watch() {
  A.hold('video', true);
  $('howto').showModal?.();
  $('howto-video').play?.()?.catch?.(() => {});
}
$('watch').onclick = watch;
$('watch-intro').onclick = watch;
$('howto').onclose = () => {
  $('howto-video').pause?.();
  A.hold('video', false);
};
drawToggles();
A.bgm.start('calm');
globalThis.visualViewport?.addEventListener('resize', fit);
globalThis.visualViewport?.addEventListener('scroll', fit);
addEventListener('resize', drawFingers);
// 入力中にボタンを押しても焦点を移さない。移ると押している途中で配置が変わり、押したことにならない
addEventListener('mousedown', (e) => { if (document.activeElement?.id === 'word' && e.target.closest?.('button')) e.preventDefault(); });
addEventListener('focusin', fit);
addEventListener('focusout', () => setTimeout(fit, 100));
addEventListener('beforeunload', (e) => { if (s && s.phase !== 'over') e.preventDefault(); });
load();
