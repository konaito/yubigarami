import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../site/play/game.js';
import * as C from '../site/play/cpu.js';
import { held } from '../site/play/rules.js';

const read = (f) => readFileSync(new URL(`../site/play/data/${f}`, import.meta.url), 'utf8').trim().split('\n');
const common = read('common.tsv').map((l) => l.split('\t')[0]);
const nouns = new Set([...common, ...read('nouns.txt')]);
const vocab = C.buildVocabulary(common);
const isNoun = (w) => nouns.has(w);

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** CPU 同士で1手進める */
function step(s, rng) {
  const me = G.actor(s);
  const v = C.viewFor(s, me);
  if (s.phase === 'unwind') G.unwind(s, C.chooseUnwind(v, rng));
  else if (s.phase === 'designate' || s.phase === 'chooseFinger') G.chooseFinger(s, C.chooseFingerFor(v, rng));
  else if (s.phase === 'defense') G.useDefense(s, C.chooseDefense(v, vocab, rng));
  else if (s.phase === 'pass') G.passCard(s, C.choosePass(v, rng));
  else {
    const cell = C.chooseCell(v, rng);
    if (cell === null) return G.collapse(s, 'reach');
    G.place(s, cell);
    const word = C.chooseWord(C.viewFor(s, me), vocab, rng);
    if (word === null) return G.collapse(s, 'time');
    assert.equal(G.submitWord(s, word, isNoun).code, 'ok', word);
  }
}

test('CPU 同士の300ゲームが8周で終わり、決まりを破らない', () => {
  const outcomes = new Set();
  const reasons = {};
  for (let seed = 1; seed <= 300; seed++) {
    const rng = seeded(seed);
    const s = G.createGame({ rng });
    for (let i = 0; s.phase !== 'over'; i++) {
      assert.ok(i < 200, '終わらない');
      step(s, rng);
      const cells = s.players.flatMap((p) => p.fingers.filter((c) => c !== null));
      assert.equal(new Set(cells).size, cells.length, '1マスに指は1本');
      for (const p of s.players) assert.ok(p.hand.length <= 4 && held(p) <= 4);
    }
    assert.deepEqual(s.players.map((p) => p.turns), [8, 8]);
    assert.deepEqual(s.players.map(held), [0, 0]);
    for (const e of s.log) if (e.type === 'collapse') reasons[e.reason] = (reasons[e.reason] ?? 0) + 1;
    outcomes.add(`${G.winner(s)}:${s.players.map((p) => p.points)}`);
  }
  assert.ok(outcomes.size > 30, `結果が偏りすぎ: ${outcomes.size}`);
  assert.ok(reasons.reach > 0 && reasons.time > 0);
  console.log('300ゲームの崩れ', reasons, '結果の種類', outcomes.size);
});

/** 手番の組を置いた状態まで進めた対局 */
function atWord(seed) {
  const s = G.createGame({ rng: seeded(seed) });
  if (s.phase === 'chooseFinger') G.chooseFinger(s, 0);
  G.useDefense(s, null);
  return s;
}

test('始まり札の手番で崩れても点は入らず、次も始まり札', () => {
  const s = atWord(1);
  G.collapse(s, 'time');
  assert.deepEqual(s.players.map((p) => p.points), [0, 0]);
  assert.equal(s.log.filter((e) => e.type === 'start').length, 2);
});

test('崩し点は指の本数（置こうとした1本も数える）で2〜4点', () => {
  for (const [before, points] of [[0, 2], [1, 2], [2, 3], [3, 4]]) {
    const s = atWord(2);
    const me = G.current(s);
    s.passer = 1 - me;
    s.players[me].fingers = [0, 1, 2, 3, 4].map((i) => (i < before ? 30 + i : null));
    G.collapse(s, 'reach');
    assert.equal(s.players[1 - me].points, points, `${before}本`);
    assert.equal(held(s.players[me]), 0);
  }
});

test('ほどく点は 1〜4本で 0・2・5・9、4本は必ずほどく', () => {
  for (const [n, points] of [[2, 2], [3, 5], [4, 9]]) {
    const s = atWord(3);
    const me = G.current(s);
    s.phase = 'unwind';
    s.players[me].fingers = [0, 1, 2, 3, 4].map((i) => (i < n ? i : null));
    if (n === 4) assert.throws(() => G.unwind(s, false));
    G.unwind(s, true);
    assert.equal(s.players[me].points, points);
  }
});

test('手番は交互。「ん」は言い直せず崩れる', () => {
  const s = atWord(4);
  const me = G.current(s);
  G.place(s, G.reachableCells(s)[0]);
  assert.throws(() => G.place(s, 0));
  assert.equal(G.submitWord(s, `${s.topic}ん`, isNoun).code, 'collapse');
  assert.equal(s.players[me].collapses, 1);
  assert.equal(G.current(s), 1 - me);
});

test('ゆび指定は渡した組が指を選ぶ', () => {
  const s = atWord(5);
  const me = G.current(s);
  s.players[me].hand = ['yubi'];
  G.place(s, G.reachableCells(s)[0]);
  G.submitWord(s, `${s.topic}め`, isNoun, { approved: true });
  G.passCard(s, 'yubi');
  assert.equal(s.phase, 'designate');
  assert.equal(G.actor(s), me);
  assert.throws(() => G.useDefense(s, null));
});

test('CPU は見えないはずの情報で手を変えない', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const rng = seeded(seed);
    const s = G.createGame({ rng });
    for (let i = 0; s.phase !== 'over'; i++) {
      const me = G.actor(s);
      const other = { ...s, players: structuredClone(s.players), deck: [...s.deck].reverse(), starts: [...s.starts].reverse() };
      other.players[1 - me].hand = other.players[1 - me].hand.map(() => 'shibari');
      other.players[1 - me].points += 100;
      if (other.pending) other.pending = other.pending === 'yubi' ? 'nakama' : 'yubi';
      assert.deepEqual(C.viewFor(other, me), C.viewFor(s, me));
      step(s, rng);
    }
  }
});
