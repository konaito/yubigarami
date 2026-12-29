// 画面。判定は game.js / rules.js、CPU は cpu.js。通信は同じ場所の辞書の読み込みだけ。
import * as G from './game.js';
import * as C from './cpu.js';
import { BOARD, CARDS, DEFENSE, FINGERS, GROUPS, POINTS, groupOf, held, judgeWord, nextLetter, seion, toHiragana } from './rules.js';

const { winner } = G;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const YOU = 0;
const CPU = 1;
const rng = Math.random;
const CPU_DELAY = 700;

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
  s = G.createGame({ rng });
  ui = { seen: 0, preview: null, busy: false, message: '', unknown: null, left: 0, running: false, tick: null, draft: '', approvals: 0, seconds: [], cpuReport: null };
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
    act();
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

// ---- 時計 ----
function startClock() {
  ui.left = opts.seconds * 1000;
  ui.used = 0;
  ui.running = true;
  let last = performance.now();
  clearInterval(ui.tick);
  ui.tick = setInterval(() => {
    const now = performance.now();
    if (ui.running && !document.hidden) {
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
  ui.seconds.push(Math.round(ui.used / 1000));
}
function drawClock() {
  const el = $('clock');
  if (!el) return;
  el.textContent = opts.seconds ? `残り ${Math.max(0, Math.ceil(ui.left / 1000))} 秒${ui.running ? '' : '（停止中）'}` : '時間は無制限';
  el.classList.toggle('low', !!opts.seconds && ui.left < 10000);
}
function failWord(reason) {
  stopClock();
  ui.unknown = null;
  ui.draft = '';
  report(() => G.collapse(s, reason));
}
/** 自分の操作で崩れたら、何が起きたかを見せて止まる */
function report(action) {
  const turn = s.turn;
  action();
  if (s.log.some((e) => e.turn === turn && e.type === 'collapse')) ui.cpuReport = turn;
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
    b.innerHTML = g ? `<span class="mark">${GROUPS[g].mark}</span><span class="label">${GROUPS[g].label}</span>` : '<span class="label">空き地</span>';
    b.setAttribute('aria-label', `${Math.floor(cell / 6) + 1}行${(cell % 6) + 1}列 ${g ? GROUPS[g].label : '空き地'}`);
    if (owner >= 0) {
      b.innerHTML += `<span class="token ${owner === YOU ? 'you' : 'cpu'}">${owner === YOU ? 'あ' : 'C'}${FINGERS[finger][0]}</span>`;
      b.setAttribute('aria-label', `${b.getAttribute('aria-label')} ${name(owner)}の${FINGERS[finger]}`);
    }
    if (hint.includes(cell)) b.classList.add('open');
    else if ((yourPlace || peek) && owner < 0 && g === group) b.classList.add('far');
    if (ui.preview === cell) b.classList.add('preview');
    if (open.includes(cell)) b.onclick = () => {
      if (ui.preview !== cell) {
        ui.preview = cell;
      } else {
        ui.draft = $('word')?.value ?? '';
        ui.preview = null;
        G.place(s, cell);
      }
      render();
    };
    return b;
  }));
}

function button(label, onClick, primary = false) {
  const b = document.createElement('button');
  b.textContent = label;
  b.type = 'button';
  if (primary) b.className = 'primary';
  b.onclick = onClick;
  return b;
}

function renderPanel() {
  const panel = $('panel');
  const me = s.players[YOU];
  const add = (html) => panel.insertAdjacentHTML('beforeend', html);
  const todo = (t) => add(`<p class="todo">${t}</p>`);
  panel.replaceChildren();
  const thisTurn = (turn) => `<ul class="note">${s.log.filter((e) => e.turn === turn && e.type !== 'over').map((e) => `<li>${esc(sentence(e))}</li>`).join('')}</ul>`;

  if (ui.cpuReport !== null) {
    todo(s.order[ui.cpuReport] === CPU ? 'CPU の手番が終わりました。確かめて次へ' : 'あなたは崩れました。確かめて次へ');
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
    G.freeFingers(s.players[CPU]).forEach((f) => panel.append(button(FINGERS[f], () => { G.chooseFinger(s, f); proceed(); })));
    return;
  }

  const topic = `<p>お題 <span class="topic">${esc(s.topic)}</span> ${s.passer === null ? '（始まり札）' : '（CPU から）'}${s.shibari ? ' <b>しばり: 4文字以上</b>' : ''}</p>`;
  const recent = s.passed.slice(-3);
  const banned = `<p class="note">渡せない字（これで終わる言葉は不可）: ${recent.length ? recent.join('・') : 'なし'}　／「ん」は崩れ</p>`;

  if (s.phase === 'unwind') {
    const n = held(me);
    todo(n >= 4 ? '指が4本です。必ずほどいて点にします' : `指が${n}本あります。ほどきますか？`);
    add(topic + `<p>ほどくと ${POINTS[n]}点。持ち続けて次に${n + 1}本目を置けば、ほどく点は ${POINTS[n + 1] ?? 9}点。${s.pending ? '<b>伏せ札があります（めくる前に決めます）。</b>' : ''}</p>`);
    panel.append(button(`ほどく（+${POINTS[n]}点）`, () => { G.unwind(s, true); proceed(); }, true));
    if (n < 4) panel.append(button('持ち続ける', () => { G.unwind(s, false); proceed(); }));
  } else if (s.phase === 'chooseFinger') {
    todo('サイコロは6。置く指を選んでください');
    add(topic);
    G.freeFingers(me).forEach((f) => panel.append(button(FINGERS[f], () => { G.chooseFinger(s, f); proceed(); })));
  } else if (s.phase === 'defense') {
    const can = G.reachableCells(s, null).length;
    todo('守り札を使うか決めて、時計を返してください');
    add(topic + `<p>置く指は <b>${FINGERS[s.finger]}</b>。光っているマスに置けます。</p>` + banned);
    if (!can) add('<p class="msg">この指はどのマスにも届きません。「どこでも」が無ければ崩れます。</p>');
    const go = (card) => () => {
      G.useDefense(s, card);
      if (!G.reachableCells(s).length) return report(() => G.collapse(s, 'reach'));
      startClock();
      render();
    };
    panel.append(button(can ? '使わずに時計を返す' : '崩れる', go(null), true));
    for (const c of DEFENSE) if (me.hand.includes(c)) panel.append(button(`「${CARDS[c]}」を使って時計を返す`, go(c)));
    add('<p class="note">時計を返すと、マスを選んで言葉を打ちます。</p>');
  } else if (s.phase === 'word') {
    const placed = s.cell !== null;
    todo(!placed ? `① 光るマスを選ぶ（${FINGERS[s.finger]}）${ui.preview !== null ? ' → 同じマスをもう一度押すと決定' : ''}` : `② 「${s.topic}」で始まる名詞を打つ`);
    add(topic + `<p id="clock" class="timer"></p>` + banned);
    if (s.defense === 'nakama') add(`<p class="note">なかま: 「${[...GROUPS[groupOf(s.topic)].chars].join('')}」のどれで始めてもよい</p>`);
    else if (seion(s.topic) !== s.topic) add(`<p class="note">「${seion(s.topic)}」で始めてもよい</p>`);
    const form = document.createElement('form');
    form.innerHTML = '<input id="word" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ひらがな・カタカナ" aria-label="言葉"> <button class="primary">言う</button><p id="preview" class="note"></p>';
    panel.append(form);
    const input = $('word');
    input.value = ui.draft;
    const preview = () => {
      const w = toHiragana(input.value);
      const next = /^[ぁ-ゖー]{2,}$/.test(w) ? nextLetter(w) : '';
      $('preview').textContent = !next ? '' : next === 'ん' ? '「ん」で終わっています。出すと崩れます' : `相手に渡る字: ${next}`;
    };
    input.oninput = () => { ui.draft = input.value; preview(); };
    preview();
    // 変換を確定する Enter で送らない
    input.onkeydown = (e) => { if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) e.preventDefault(); };
    form.onsubmit = (e) => {
      e.preventDefault();
      if (s.cell === null) { ui.message = '先にマスを選んで指を置いてください。'; ui.draft = input.value; return render(); }
      submit();
    };
    add(`<p class="msg">${esc(ui.message)}</p>`);
    if (ui.unknown) {
      add(`<p>「${esc(ui.unknown)}」は名詞で、ほかの人にも通じる言葉ですか？（時計は止まっています）</p>`);
      panel.append(button('名詞なので認める', () => submit(true)), button('言い直す', () => { ui.unknown = null; ui.running = true; ui.message = ''; ui.draft = ''; render(); }));
    } else panel.append(button('あきらめる（崩れ）', () => { if (confirm('崩れにします。よいですか？')) failWord('time'); }));
    if (placed) input.focus({ preventScroll: true });
    drawClock();
  } else if (s.phase === 'pass') {
    const last = s.words.at(-1);
    todo('札を1枚伏せて渡しますか？');
    add(`<p>「${esc(last.word)}」を言いました。CPU のお題は <span class="topic">${esc(s.topic)}</span></p><p class="note">攻め札は効きます。守り札は「はったり」です。CPU からは中身が見えません。</p>`);
    panel.append(button('伏せない', () => { G.passCard(s, null); proceed(); }, true));
    for (const c of new Set(me.hand)) panel.append(button(`「${CARDS[c]}」を伏せる${DEFENSE.includes(c) ? '（はったり）' : ''}`, () => { G.passCard(s, c); proceed(); }));
  }
  // 出来事の一覧は、操作の下に置く（狭い画面で操作が隠れないように）
  add(thisTurn(s.turn));
}

function render() {
  const [me, cpu] = s.players;
  $('status').innerHTML = `<span><b>${G.round(s)}</b>/${s.rounds}周</span><span>あなた: ${me.points}点・指${held(me)}本・崩れ${me.collapses}</span><span>CPU: 点は秘密・指${held(cpu)}本・崩れ${cpu.collapses}・手札${cpu.hand.length}枚</span>${s.pending ? '<span><b>伏せ札あり</b></span>' : ''}`;
  renderPanel();
  renderBoard();
  $('hand').innerHTML = `<h2>あなたの手札</h2>${me.hand.map((c) => `<span class="card">${CARDS[c]}（${DEFENSE.includes(c) ? '守り' : '攻め'}）</span>`).join('') || 'なし'}`;
  $('log').innerHTML = s.log.map((e) => `<li>${esc(sentence(e))}</li>`).reverse().join('');
}

// ---- 振り返り ----
function finish() {
  show('result');
  scrollTo(0, 0);
  const w = winner(s);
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
    <h2>${w === null ? '引き分け' : w === YOU ? 'あなたの勝ち' : 'CPU の勝ち'}（${s.players[0].points} 対 ${s.players[1].points}）</h2>
    <h2>試遊の振り返り</h2>
    <table><tr><th></th><th>あなた</th><th>CPU</th></tr>${Object.keys(rows[0]).map((k) => `<tr><th>${k}</th><td>${esc(rows[0][k])}</td><td>${esc(rows[1][k])}</td></tr>`).join('')}</table>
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
  $('result').querySelector('h2').after(button('もう一度遊ぶ', () => show('intro'), true), copy);
}

$('start').onclick = start;
addEventListener('beforeunload', (e) => { if (s && s.phase !== 'over') e.preventDefault(); });
load();
