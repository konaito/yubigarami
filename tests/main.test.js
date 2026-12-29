// main.js の進行（CPU のタイマー、報告の画面、時計）を、最小の代わりの画面で動かして確かめる
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../site/play/game.js';
import * as A from '../site/play/sound.js';

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** main.js が触るものだけを持つ要素 */
function element() {
  const attrs = {};
  return {
    children: [], html: '', textContent: '', innerHTML: '', value: '', checked: false, hidden: false, disabled: false, className: '',
    classList: { add() {}, toggle() {} },
    setAttribute: (k, v) => { attrs[k] = v; },
    getAttribute: (k) => attrs[k],
    replaceChildren(...c) { this.children = c; this.html = ''; },
    append(...c) { this.children.push(...c); },
    insertAdjacentHTML(_, h) { this.html += h; },
    focus() {},
    querySelector: () => ({ after() {} }),
  };
}

const saved = { rng: Math.random };
let now = 0;
let loaded = 0;

function restore() {
  mock.timers.reset();
  mock.restoreAll();
  Math.random = saved.rng;
  for (const k of ['document', 'fetch', 'addEventListener', 'scrollTo', 'confirm']) delete globalThis[k];
}

/** 新しい画面で main.js を読み込み、first が先手のゲームを始める */
async function startGame(t, seed, first) {
  while (G.createGame({ rng: seeded(seed) }).order[0] !== first) seed++;
  const els = new Map();
  const $ = (id) => els.get(id) ?? els.set(id, element()).get(id);
  Object.assign(globalThis, {
    document: { hidden: false, getElementById: $, createElement: element },
    fetch: async (url) => ({ ok: true, text: async () => readFileSync(new URL(`../site/play/${url}`, import.meta.url), 'utf8') }),
    addEventListener() {}, scrollTo() {}, confirm: () => true,
  });
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  mock.method(performance, 'now', () => now);
  Math.random = seeded(seed); // main.js は読み込んだときの Math.random を使う
  t.after(restore);
  A.reset();
  await import(`../site/play/main.js?game=${++loaded}`);
  while ($('start').disabled !== false) await new Promise((r) => setImmediate(r));
  $('opt-time').value = '60';
  $('opt-stumble').checked = true; // 画面の初期値と同じ
  $('start').onclick();

  const panel = $('panel');
  const buttons = () => panel.children.filter((c) => c.onclick);
  return {
    seed,
    $,
    wait(ms) {
      for (let i = 0; i < ms; i += 100) { now += 100; mock.timers.tick(100); }
    },
    screen: () => [panel.html, ...buttons().map((b) => b.textContent)].join('\n'),
    log: () => $('log').innerHTML,
    has: (label) => buttons().some((b) => b.textContent.startsWith(label)),
    press(label) {
      const b = buttons().find((x) => x.textContent.startsWith(label));
      assert.ok(b, `「${label}」のボタンが無い`);
      b.onclick();
    },
  };
}

/** 報告の画面の間は、何秒待っても進まない */
function assertWaits(g) {
  const before = [g.screen(), g.log()];
  g.wait(8000);
  assert.deepEqual([g.screen(), g.log()], before);
}

/** 自分の手番まで進め、守り札を決めて時計が動くことを確かめる */
function assertClockRuns(g) {
  const ready = () => g.has('使わずに時計を返す') || g.has('崩れる');
  for (let i = 0; i < 20 && !ready(); i++) {
    if (g.has('持ち続ける')) g.press('持ち続ける');
    else if (g.has('次へ')) g.press('次へ');
    else if (g.screen().includes('サイコロは6。置く指を')) g.press('');
    else g.wait(700);
  }
  g.press('使わずに時計を返す');
  g.wait(1000);
  assert.equal(g.$('clock').textContent, '残り 59 秒');
  g.wait(2000);
  assert.equal(g.$('clock').textContent, '残り 57 秒');
}

test('最初の手番で自分が崩れたら、「次へ」を押すまで CPU は進まない', async (t) => {
  const g = await startGame(t, 1, 0);
  g.press('使わずに時計を返す');
  g.press('あきらめる');
  assert.match(g.screen(), /あなたは崩れました/);
  assertWaits(g);
  g.press('次へ');
  g.wait(700 * 8);
  assert.match(g.screen(), /CPU の手番が終わりました/);
  assertWaits(g);
  g.press('次へ');
  assertClockRuns(g);
});

test('CPU の最初の手番の後は、「次へ」を押すまで進まない（ゆび指定を伏せた場合も時計が動く）', async (t) => {
  // CPU が最初の手番で「ゆび指定」を伏せる種を探す
  let seed = 1;
  for (; ; seed++) {
    assert.ok(seed < 500, '当たる種が無い');
    const g = await startGame(t, seed, 1);
    seed = g.seed;
    for (let i = 0; i < 100 && !g.has('次へ'); i++) g.wait(100);
    let found = false;
    if (g.log().includes('CPU が札を1枚伏せて渡した')) {
      g.press('次へ');
      found = g.screen().includes('CPU が指を指定しています');
    }
    restore();
    if (found) break;
  }
  const g = await startGame(t, seed, 1);
  for (let i = 0; i < 100 && !g.has('次へ'); i++) g.wait(100);
  assert.match(g.screen(), /CPU の手番が終わりました/);
  assertWaits(g);
  g.press('次へ');
  assertClockRuns(g);
});

test('遊び方の動画を開いている間は、残り時間が減らない', async (t) => {
  const g = await startGame(t, 1, 0);
  g.press('使わずに時計を返す');
  g.wait(2000);
  const before = g.$('clock').textContent;
  g.$('howto').open = true;
  g.wait(90000);
  assert.equal(g.$('clock').textContent, before);
  g.$('howto').open = false;
  g.wait(2000);
  assert.equal(g.$('clock').textContent, '残り 56 秒');
});

/** 自分の番は1手番目から崩れて流し、8手番目だけ言葉を通す */
function playToLastWord(g) {
  const vocabulary = readFileSync(new URL('../site/play/data/common.tsv', import.meta.url), 'utf8').trim().split('\n').map((l) => l.split('\t')[0]);
  const form = () => g.$('panel').children.find((c) => c.onsubmit);
  let mine = 0;
  for (let i = 0; i < 2000; i++) {
    if (g.has('次へ')) g.press('次へ');
    else if (g.has('持ち続ける')) g.press('持ち続ける');
    else if (g.screen().includes('サイコロは6。置く指を')) g.press('');
    else if (g.has('使わずに時計を返す') || g.has('崩れる')) {
      mine++;
      g.press(g.has('崩れる') ? '崩れる' : '使わずに時計を返す');
      if (mine < 8) {
        if (g.has('あきらめる')) g.press('あきらめる');
        continue;
      }
      const cell = g.$('board').children.find((c) => c.onclick);
      cell.onclick();
      g.$('board').children.find((c) => c.onclick).onclick();
      for (const word of vocabulary.filter((w) => !/[んン]$/.test(w))) {
        g.$('word').value = word;
        form().onsubmit({ preventDefault() {} });
        if (!g.$('word') || g.screen().includes('次へ') || g.screen().includes('結果を見る') || g.$('result').hidden === false) return;
        if (g.has('言い直す')) g.press('言い直す');
      }
      assert.fail('通る言葉が無い');
    } else g.wait(700);
  }
  assert.fail('最後の手番まで進まない');
}

test('自分の最後の手番の結果を見せてから、勝敗の画面へ進む', async (t) => {
  const g = await startGame(t, 1, 1);
  playToLastWord(g);
  assert.equal(g.$('result').hidden, true);
  assert.match(g.screen(), /最後の手番が終わりました/);
  assertWaits(g);
  g.press('結果を見る');
  assert.equal(g.$('result').hidden, false);
});

/** 1ゲームを最後まで遊ぶ。通る言葉を順に言い、札はあれば伏せる */
function playWholeGame(g) {
  const vocabulary = readFileSync(new URL('../site/play/data/common.tsv', import.meta.url), 'utf8').trim().split('\n').map((l) => l.split('\t')[0]).filter((w) => !/[んン]$/.test(w));
  const open = () => g.$('board').children.find((c) => c.onclick);
  for (let i = 0; i < 3000; i++) {
    if (g.$('result').hidden === false) return;
    if (g.has('結果を見る')) g.press('結果を見る');
    else if (g.has('次へ')) g.press('次へ');
    else if (g.has('ほどく（')) g.press('ほどく（');
    else if (g.screen().includes('サイコロは6。置く指を') || g.screen().includes('使わせる指を選んで')) g.press('');
    else if (g.has('使わずに時計を返す') || g.has('崩れる')) g.press(g.has('「') ? '「' : g.has('崩れる') ? '崩れる' : '使わずに時計を返す');
    else if (g.has('あきらめる') && open()) {
      open().onclick();
      open().onclick();
      const passed = vocabulary.some((word) => {
        g.$('word').value = word;
        g.$('panel').children.find((c) => c.onsubmit).onsubmit({ preventDefault() {} });
        if (g.has('言い直す')) g.press('言い直す');
        return !g.has('あきらめる');
      });
      if (!passed) g.press('あきらめる');
    } else if (g.has('伏せない')) g.press(g.has('「') ? '「' : '伏せない');
    else g.wait(100);
  }
  assert.fail(`終わらない\n${g.screen()}`);
}

test('1ゲームの出来事ごとに、決めた音が1回ずつ鳴る', async (t) => {
  const g = await startGame(t, 1, 1);
  playWholeGame(g);
  const names = A.soundLog().map((e) => e.name);
  const sounds = (...n) => names.filter((x) => n.includes(x)).length;
  const lines = (re) => g.log().split('</li>').filter((l) => re.test(l)).length;
  assert.equal(sounds('dice'), lines(/サイコロ/));
  assert.equal(sounds('word-ok'), lines(/次の字は/));
  assert.equal(sounds('throw'), lines(/次の字は/));
  assert.equal(sounds('collapse'), lines(/が崩れた/));
  assert.equal(sounds('score-0', 'score-2', 'score-3', 'score-4'), lines(/本ほどいて/));
  assert.equal(sounds('card-hide'), lines(/伏せて渡/));
  assert.equal(sounds('card-flip'), lines(/伏せ札をめくった/));
  assert.equal(sounds('shibari'), lines(/めくった: しばり/));
  assert.equal(sounds('yubi'), lines(/めくった: ゆび指定/));
  assert.equal(sounds('bluff'), lines(/はったり/));
  assert.equal(sounds('guard'), lines(/」を使った/));
  assert.equal(sounds('turn-you'), 8);
  assert.equal(sounds('turn-cpu'), 8);
  assert.equal(sounds('win', 'lose', 'draw'), 1);
  assert.ok(sounds('slam') >= lines(/次の字は/));
  assert.equal(A.soundLog().filter((e) => e.name === 'bgm').at(-1).opts.mood, null);
  for (const n of ['dice', 'slam', 'word-ok', 'collapse', 'card-hide', 'card-flip', 'select']) assert.ok(names.includes(n), n);
});

test('残り10秒からは1秒に1回ずつ鳴り、動画を開いている間は何も鳴らない', async (t) => {
  const g = await startGame(t, 1, 0);
  g.press('使わずに時計を返す');
  g.wait(52000);
  const count = (n) => A.soundLog().filter((e) => e.name === n).length;
  assert.equal(count('tick'), 3);
  g.$('howto').open = true;
  A.hold('video', true);
  const before = A.soundLog().length;
  g.wait(20000);
  A.play('slam');
  assert.equal(A.soundLog().length, before);
  assert.equal(A.soundLog().at(-1).opts.mood, null);
  g.$('howto').open = false;
  A.hold('video', false);
  assert.equal(A.soundLog().at(-1).opts.mood, 'rush');
  g.wait(9000);
  assert.equal(count('tick'), 5);
  assert.equal(count('rush'), 5);
  assert.equal(count('collapse'), 1);
});

test('辞書に無い言葉の問いの間は、警告音と BGM が止まる', async (t) => {
  const g = await startGame(t, 1, 0);
  g.press('使わずに時計を返す');
  g.wait(51000);
  g.$('board').children.find((c) => c.onclick).onclick();
  g.$('board').children.find((c) => c.onclick).onclick();
  const topic = g.screen().match(/class="topic">(.)/)[1];
  g.$('word').value = `${topic}ぬぺほ`;
  g.$('panel').children.find((c) => c.onsubmit).onsubmit({ preventDefault() {} });
  assert.equal(A.soundLog().filter((e) => e.name === 'word-ask').length, 1);
  assert.equal(A.soundLog().filter((e) => e.name === 'bgm').at(-1).opts.mood, null);
  const before = A.soundLog().length;
  g.wait(20000);
  assert.equal(A.soundLog().length, before);
});

test('打つ音は、変換中は鳴らさず、確定で1回だけ鳴る。相手の得点と崩れは、側が記録に残る', async (t) => {
  const g = await startGame(t, 1, 0);
  g.press('使わずに時計を返す');
  g.$('board').children.find((c) => c.onclick).onclick();
  g.$('board').children.find((c) => c.onclick).onclick();
  const input = g.$('word');
  const typed = () => A.soundLog().filter((e) => e.name === 'type').length;
  now += 1000;
  for (let i = 0; i < 5; i++) input.oninput({ isComposing: true });
  assert.equal(typed(), 0);
  input.oncompositionend();
  input.oninput({ isComposing: false });
  assert.equal(typed(), 1);
  g.press('あきらめる');
  assert.deepEqual(A.soundLog().find((e) => e.name === 'collapse').opts, { good: false });
});
