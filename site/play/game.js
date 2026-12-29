// 手番の進行。状態を1つ持ち、操作の関数で進める。
// いまは2組だけ。3組・4組は、order を周ごとに並べ直し、点の相手を passer で持つ形のまま足せる。
import {
  CARDS, DEFENSE, FINGERS, POINTS, ROUNDS, START_LETTERS, canReach, held, judgeWord, legalCells, occupiedCells, shuffle,
} from './rules.js';

export function createGame({ names = ['あなた', 'CPU'], rng = Math.random, rounds = ROUNDS } = {}) {
  if (names.length !== 2) throw new Error('いまは2組だけ');
  const die = () => 1 + Math.floor(rng() * 6);
  const deck = shuffle(Object.keys(CARDS).flatMap((c) => Array(8).fill(c)), rng);
  const players = names.map((name) => ({
    name, hand: deck.splice(0, 3), points: 0, collapses: 0, turns: 0, fingers: [null, null, null, null, null],
  }));
  let a, b;
  do [a, b] = [die(), die()];
  while (a === b);
  const first = a > b ? 0 : 1;
  const s = {
    rng, rounds, players, deck, discard: [], starts: shuffle(START_LETTERS, rng),
    order: Array.from({ length: rounds * 2 }, (_, i) => (first + i) % 2),
    turn: 0, phase: 'over', needStart: true, topic: null, passer: null, pending: null,
    shibari: false, yubi: false, finger: null, cell: null, defense: null,
    used: new Set(), passed: [], words: [], log: [], history: [],
  };
  note(s, 'first', first, { rolls: [a, b] });
  beginTurn(s);
  return s;
}

export const current = (s) => s.order[s.turn];
/** いま操作する組（ゆび指定は、札を渡した組が選ぶ） */
export const actor = (s) => (s.phase === 'designate' ? s.passer : current(s));
export const freeFingers = (p) => p.fingers.flatMap((c, i) => (c === null ? [i] : []));
export const round = (s) => Math.floor(s.turn / 2) + 1;

function note(s, type, player, data = {}) {
  s.log.push({ type, player, turn: s.turn, ...data });
}
function expect(s, phase) {
  if (s.phase !== phase) throw new Error(`いまは ${s.phase}。${phase} の操作はできない`);
}

function beginTurn(s) {
  const me = s.players[current(s)];
  Object.assign(s, { shibari: false, yubi: false, finger: null, cell: null, defense: null });
  if (s.needStart) {
    if (!s.starts.length) s.starts = shuffle(START_LETTERS, s.rng);
    Object.assign(s, { topic: s.starts.pop(), passer: null, pending: null, needStart: false });
    note(s, 'start', current(s), { letter: s.topic });
  }
  if (held(me) >= 2) s.phase = 'unwind';
  else reveal(s);
}

function unwindFingers(s, i, forced) {
  const p = s.players[i];
  const count = held(p);
  if (!count) return;
  p.points += POINTS[count];
  p.fingers.fill(null);
  note(s, 'unwind', i, { count, points: POINTS[count], end: forced });
}

export function unwind(s, yes) {
  expect(s, 'unwind');
  if (!yes && held(s.players[current(s)]) >= 4) throw new Error('4本置いていれば必ずほどく');
  if (yes) unwindFingers(s, current(s), false);
  reveal(s);
}

function reveal(s) {
  if (s.pending) {
    note(s, 'reveal', current(s), { card: s.pending });
    s.shibari = s.pending === 'shibari';
    s.yubi = s.pending === 'yubi';
    s.discard.push(s.pending);
    s.pending = null;
  }
  if (s.yubi) {
    s.phase = 'designate';
    return;
  }
  const roll = 1 + Math.floor(s.rng() * 6);
  if (roll === 6) {
    note(s, 'roll', current(s), { roll });
    s.phase = 'chooseFinger';
    return;
  }
  const free = freeFingers(s.players[current(s)]);
  let f = roll - 1;
  while (!free.includes(f)) f = (f + 1) % FINGERS.length;
  note(s, 'roll', current(s), { roll, finger: f });
  s.finger = f;
  s.phase = 'defense';
}

export function chooseFinger(s, f) {
  if (s.phase !== 'designate') expect(s, 'chooseFinger');
  if (!freeFingers(s.players[current(s)]).includes(f)) throw new Error('その指は空いていない');
  note(s, 'finger', actor(s), { finger: f, designated: s.phase === 'designate' });
  s.finger = f;
  s.phase = 'defense';
}

export function useDefense(s, card) {
  expect(s, 'defense');
  if (card) {
    const hand = s.players[current(s)].hand;
    if (!DEFENSE.includes(card) || !hand.includes(card)) throw new Error('その守り札は使えない');
    hand.splice(hand.indexOf(card), 1);
    s.discard.push(card);
    s.defense = card;
    note(s, 'defense', current(s), { card });
  }
  s.phase = 'word';
}

/** いまの指で置けて、届くマス */
export function reachableCells(s, defense = s.defense) {
  const p = s.players[current(s)];
  return legalCells(occupiedCells(s.players), s.topic, defense === 'dokodemo').filter((c) => canReach(p.fingers, s.finger, c));
}

export function place(s, cell) {
  expect(s, 'word');
  if (s.cell !== null) throw new Error('指がふれたマスで決まり');
  if (!reachableCells(s).includes(cell)) throw new Error('そのマスには置けない');
  s.players[current(s)].fingers[s.finger] = cell;
  s.cell = cell;
}

export function submitWord(s, raw, isNoun, { approved = false, seconds = null } = {}) {
  expect(s, 'word');
  if (s.cell === null) throw new Error('先に指を置く');
  const r = judgeWord(raw, { topic: s.topic, nakama: s.defense === 'nakama', shibari: s.shibari, used: s.used, passed: s.passed }, isNoun, approved);
  if (r.code === 'collapse') {
    note(s, 'badWord', current(s), { word: r.word });
    collapse(s, 'n');
  } else if (r.code === 'ok') {
    const i = current(s);
    s.used.add(r.word);
    s.passed.push(r.next);
    s.words.push({ player: i, word: r.word, next: r.next });
    note(s, 'word', i, { word: r.word, next: r.next, approved, seconds });
    s.topic = r.next;
    s.passer = i;
    if (s.turn === s.order.length - 1) finishTurn(s);
    else s.phase = 'pass';
  }
  return r;
}

/** reason: time（時間切れ・言葉が出ない）/ reach（届かない）/ n（「ん」） */
export function collapse(s, reason) {
  expect(s, 'word');
  const i = current(s);
  const p = s.players[i];
  // 置こうとしていた（または置いた）1本も数える
  const count = held(p) + (s.cell === null ? 1 : 0);
  const points = s.passer === null ? 0 : Math.min(4, Math.max(2, count));
  if (points) s.players[s.passer].points += points;
  p.fingers.fill(null);
  p.collapses++;
  s.needStart = true;
  note(s, 'collapse', i, { reason, count, points, to: s.passer });
  finishTurn(s);
}

export function passCard(s, card) {
  expect(s, 'pass');
  if (card) {
    const hand = s.players[current(s)].hand;
    if (!hand.includes(card)) throw new Error('その札は持っていない');
    hand.splice(hand.indexOf(card), 1);
    s.pending = card;
    note(s, 'pass', current(s), { card });
  }
  finishTurn(s);
}

function finishTurn(s) {
  const i = current(s);
  const p = s.players[i];
  if (p.hand.length < 4) {
    if (!s.deck.length) s.deck = shuffle(s.discard.splice(0), s.rng);
    if (s.deck.length) p.hand.push(s.deck.pop());
  }
  p.turns++;
  if (p.turns === s.rounds) unwindFingers(s, i, true);
  s.history.push(s.players.map((q) => q.points));
  s.turn++;
  if (s.turn === s.order.length) {
    s.turn--;
    s.phase = 'over';
    note(s, 'over', null);
  } else beginTurn(s);
}

/** 勝者の番号。引き分けは null */
export function winner(s) {
  const [a, b] = s.players;
  if (a.points !== b.points) return a.points > b.points ? 0 : 1;
  if (a.collapses !== b.collapses) return a.collapses < b.collapses ? 0 : 1;
  return null;
}
