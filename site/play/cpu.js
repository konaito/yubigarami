// CPU の考え方。受け取るのは viewFor が作る「見えてよい情報」だけ（design/06）。
import {
  ATTACK, DEFENSE, canReach, groupOf, held, legalCells, nextLetter, occupiedCells, seion, startsOk, BOARD,
} from './rules.js';
import { actor, current } from './game.js';

/** 相手の手札、山札の並び、伏せ札の中身、相手の点は入れない */
export function viewFor(s, me) {
  return structuredClone({
    me,
    phase: s.phase,
    myTurn: current(s) === me,
    acting: actor(s) === me,
    turnPlayer: current(s),
    hand: s.players[me].hand,
    myPoints: s.players[me].points,
    players: s.players.map((p) => ({ fingers: p.fingers, collapses: p.collapses, turns: p.turns, handCount: p.hand.length })),
    rounds: s.rounds,
    topic: s.topic,
    finger: s.finger,
    cell: s.cell,
    defense: s.defense,
    shibari: s.shibari,
    hasPending: s.pending !== null,
    used: s.used,
    passed: s.passed,
  });
}

/** よく使う名詞から CPU の語彙を作る */
export function buildVocabulary(words) {
  const byFirst = new Map();
  for (const w of words) {
    if (nextLetter(w) === 'ん') continue;
    if (!byFirst.has(w[0])) byFirst.set(w[0], []);
    byFirst.get(w[0]).push(w);
  }
  return byFirst;
}

const pick = (list, rng) => list[Math.floor(rng() * list.length)];
const best = (list, score) => list.reduce((a, x) => { const v = score(x); return v > a.v ? { x, v } : a; }, { x: null, v: -Infinity }).x;
const reach = (view, player, topic, finger, anywhere = false) =>
  legalCells(occupiedCells(view.players), topic, anywhere).filter((c) => canReach(view.players[player].fingers, finger, c));

function candidates(view, vocab, nakama) {
  const firsts = [...vocab.keys()].filter((c) => startsOk(c, view.topic, nakama));
  const recent = view.passed.slice(-3).map(seion);
  return firsts.flatMap((c) => vocab.get(c)).filter(
    (w) => !view.used.has(w) && (!view.shibari || w.length >= 4) && !recent.includes(seion(nextLetter(w))),
  );
}

export function chooseUnwind(view, rng) {
  const me = view.players[view.me];
  const n = held(me);
  if (n >= 4) return true;
  let p = n === 3 ? 0.7 : 0.25;
  if (view.hasPending) p += 0.15;
  if (me.turns === view.rounds - 1) p += 0.2;
  return rng() < p;
}

/** 自分の番なら届くマスが多い指、ゆび指定なら相手の届くマスが少ない指 */
export function chooseFingerFor(view, rng) {
  const t = view.turnPlayer;
  const free = view.players[t].fingers.flatMap((c, i) => (c === null ? [i] : []));
  const sign = t === view.me ? 1 : -1;
  return best(free, (f) => sign * reach(view, t, view.topic, f).length + rng() * 0.9);
}

export function chooseDefense(view, vocab, rng) {
  const has = (c) => view.hand.includes(c);
  if (!reach(view, view.me, view.topic, view.finger).length)
    return has('dokodemo') && reach(view, view.me, view.topic, view.finger, true).length ? 'dokodemo' : null;
  if (has('nakama') && candidates(view, vocab, false).length < (view.shibari ? 60 : 25)) return 'nakama';
  if (has('dokodemo') && held(view.players[view.me]) >= 2 && rng() < 0.25) return 'dokodemo';
  return null;
}

/** 置いた後に、残りの指が次に使えるマスが多い所を選ぶ。置けなければ null */
export function chooseCell(view, rng) {
  const cells = reach(view, view.me, view.topic, view.finger, view.defense === 'dokodemo');
  const me = view.players[view.me];
  const occupied = occupiedCells(view.players);
  return best(cells, (cell) => {
    const fingers = me.fingers.with(view.finger, cell);
    let room = 0;
    for (let f = 0; f < 5; f++)
      if (fingers[f] === null) room += BOARD.filter((_, c) => c !== cell && !occupied.has(c) && canReach(fingers, f, c)).length;
    return room * (0.7 + rng() * 0.6);
  });
}

/** 言う言葉。思いつかなければ null（時間切れ）。stumble は、人並みに詰まるかどうか */
export function chooseWord(view, vocab, rng, { stumble = true } = {}) {
  const list = candidates(view, vocab, view.defense === 'nakama');
  if (!list.length) return null;
  // 設計の仮の値（04 第3節）: ふつうの字5%、難しい字25%、しばりで+10%
  const hard = (vocab.get(view.topic)?.length ?? 0) < 150;
  if (stumble && rng() < (hard ? 0.25 : 0.05) + (view.shibari ? 0.1 : 0)) return null;
  const opp = 1 - view.me;
  const occupied = occupiedCells(view.players);
  const oppFree = view.players[opp].fingers.flatMap((c, i) => (c === null ? [i] : []));
  const room = new Map();
  const attack = (w) => {
    const next = nextLetter(w);
    if (!room.has(next)) {
      const cells = legalCells(occupied, next);
      const open = oppFree.reduce((n, f) => n + cells.filter((c) => canReach(view.players[opp].fingers, f, c)).length, 0);
      room.set(next, groupOf(next) ? open / Math.max(1, oppFree.length) : 4);
    }
    return -room.get(next) - Math.log((vocab.get(next)?.length ?? 0) + 1) * 0.6;
  };
  // 無作為に拾った中から攻めの強いものを選ぶ。毎回同じ言葉にしないため
  const sample = Array.from({ length: Math.min(12, list.length) }, () => pick(list, rng));
  return best(sample, (w) => attack(w) + rng() * 2);
}

export function choosePass(view, rng) {
  if (!view.hand.length || rng() < 0.3) return null;
  const attacks = view.hand.filter((c) => ATTACK.includes(c));
  const bluffs = view.hand.filter((c) => DEFENSE.includes(c));
  if (attacks.length && (rng() < 0.75 || !bluffs.length)) return pick(attacks, rng);
  return bluffs.length && rng() < 0.6 ? pick(bluffs, rng) : null;
}
