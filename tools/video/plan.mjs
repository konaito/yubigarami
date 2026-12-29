// 録画する対局を Node で作る。main.js の進行と同じ順で乱数を使うので、同じ種と操作なら画面も同じになる。
// 自分の操作は別の乱数で選び、対局の乱数は使わない。
// 使い方: node tools/video/plan.mjs                  場面がそろう種と選び方を探して match.json に書く
//         node tools/video/plan.mjs <種> <選び方>    その手順を表示する
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as G from '../../site/play/game.js';
import * as C from '../../site/play/cpu.js';
import { seededRng } from '../../site/play/seed.js';
import { BOARD, DEFENSE, canReach, held, judgeWord, occupiedCells } from '../../site/play/rules.js';

const read = (f) => readFileSync(new URL(`../../site/play/data/${f}`, import.meta.url), 'utf8').trim().split('\n');
const common = read('common.tsv').map((l) => l.split('\t')[0]);
const all = new Set([...common, ...read('nouns.txt')]);
const isNoun = (w) => all.has(w);
const vocab = C.buildVocabulary(common);
const WORDS = `あさがお あひる あめ いるか いちご いす うさぎ うみ うし かめら かさ かに かえる きつね きのこ きりん くるま くじら くつ こあら こま さくら さる しか しまうま すいか すずめ すいとう
たぬき たいこ たまご ちくわ ちず つくえ つばめ てがみ とけい とまと とら なす なまけもの なし にわとり にじ ぬりえ ねこ ねずみ のり はさみ はと はなび ひこうき ひまわり ふね ふくろう へちま ほたる
まくら まど みかん みみず みずうみ むしめがね めがね めだか もも もぐら やかん やま ゆきだるま ゆり よる らくだ らっぱ りす りんご るすばん れもん ろうそく わに わかめ
がっこう ぎたあ ぐみ げた ごりら ざりがに じてんしゃ ずかん ぞう だるま でんわ どんぐり ばなな びわ ぶどう べると ぼうし ぱんだ ぴあの ぷりん ぺんぎん ぽすと`.split(/\s+/).filter(isNoun);

export function plan(seed, pick) {
  const rng = seededRng(seed);
  const my = seededRng(pick);
  const choose = (list) => list[Math.floor(my() * list.length)];
  const s = G.createGame({ rng });
  const steps = [];
  const seen = {};
  let report = null;
  const done = () => ['nakama', 'dokodemo', 'yubi', 'four'].every((k) => seen[k] !== undefined);
  const cpu = () => {
    const view = C.viewFor(s, 1);
    if (s.phase === 'unwind') G.unwind(s, C.chooseUnwind(view, rng));
    else if (s.phase === 'designate' || s.phase === 'chooseFinger') G.chooseFinger(s, C.chooseFingerFor(view, rng));
    else if (s.phase === 'defense') G.useDefense(s, C.chooseDefense(view, vocab, rng));
    else if (s.phase === 'pass') G.passCard(s, C.choosePass(view, rng));
    else if (s.cell === null) {
      const cell = C.chooseCell(view, rng);
      if (cell === null) G.collapse(s, 'reach');
      else G.place(s, cell);
    } else {
      const word = C.chooseWord(view, vocab, rng, { stumble: true });
      if (word === null) G.collapse(s, 'time');
      else G.submitWord(s, word, isNoun);
    }
  };
  for (let guard = 0; s.phase !== 'over' && guard < 200; guard++) {
    if (report !== null) {
      steps.push({ do: 'next', turn: report });
      report = null;
      if (done()) break;
      continue;
    }
    const turn = s.turn;
    const at = { turn };
    const me = s.players[0];
    if (G.actor(s) === 1) {
      const mine = G.current(s) === 1;
      cpu();
      if (mine && (s.turn !== turn || s.phase === 'over')) report = turn;
      continue;
    }
    if (s.phase === 'unwind') {
      const n = held(me);
      const yes = n >= 4;
      steps.push({ do: 'unwind', yes, count: n, ...at });
      if (yes) seen.four = turn;
      G.unwind(s, yes);
    } else if (s.phase === 'designate') {
      const f = C.chooseFingerFor(C.viewFor(s, 0), my);
      steps.push({ do: 'designate', finger: f, ...at });
      seen.yubi = turn;
      G.chooseFinger(s, f);
    } else if (s.phase === 'chooseFinger') {
      const f = choose(G.freeFingers(me));
      steps.push({ do: 'finger', finger: f, ...at });
      G.chooseFinger(s, f);
    } else if (s.phase === 'defense') {
      const card = seen.dokodemo === undefined && me.hand.includes('dokodemo') && my() < 0.7 ? 'dokodemo'
        : seen.nakama === undefined && me.hand.includes('nakama') && my() < 0.8 ? 'nakama' : null;
      if (!G.reachableCells(s, card).length) return null;
      steps.push({ do: 'clock', card, finger: s.finger, topic: s.topic, shibari: s.shibari, ...at });
      if (card) seen[card] = turn;
      G.useDefense(s, card);
    } else if (s.phase === 'word' && s.cell === null) {
      const room = (cell) => {
        const fingers = me.fingers.with(s.finger, cell);
        const occupied = occupiedCells(s.players);
        let n = 0;
        for (let f = 0; f < 5; f++) if (fingers[f] === null) n += BOARD.filter((_, c) => c !== cell && !occupied.has(c) && canReach(fingers, f, c)).length;
        return n;
      };
      const cell = G.reachableCells(s).map((c) => [room(c) * (0.6 + my()), c]).sort((a, b) => b[0] - a[0])[0][1];
      steps.push({ do: 'place', cell, ...at });
      G.place(s, cell);
    } else if (s.phase === 'word') {
      const ctx = { topic: s.topic, nakama: s.defense === 'nakama', shibari: s.shibari, used: s.used, passed: s.passed };
      const judged = WORDS.map((w) => ({ w, r: judgeWord(w, ctx, isNoun) }));
      let ok = judged.filter((x) => x.r.code === 'ok');
      if (s.defense === 'nakama') ok = ok.filter((x) => judgeWord(x.w, { ...ctx, nakama: false }, isNoun).code !== 'ok');
      if (!ok.length) return null;
      const w = choose(ok);
      const ng = !seen.ban && judged.find((x) => x.r.code === 'retry' && x.r.message.includes('直近3回'));
      if (ng) {
        seen.ban = turn;
        steps.push({ do: 'ban', word: ng.w, letter: ng.r.next, ...at });
      }
      steps.push({ do: 'word', word: w.w, next: w.r.next, topic: s.topic, ...at });
      G.submitWord(s, w.w, isNoun);
    } else if (s.phase === 'pass') {
      const hand = me.hand;
      const card = seen.yubi === undefined && hand.includes('yubi') ? 'yubi'
        : !seen.shibari && hand.includes('shibari') && my() < 0.6 ? 'shibari' : null;
      if (card === 'shibari') seen.shibari = turn;
      steps.push({ do: 'pass', card, hand: [...hand], ...at });
      G.passCard(s, card);
    }
  }
  return done() ? { seed, pick, steps, seen, log: s.log } : null;
}

function score(p) {
  const has = (f) => p.log.some(f);
  if (has((e) => e.type === 'collapse' && e.player === 0)) return -1;
  const turnsUsed = p.log.at(-1).turn + 1;
  return 200 - turnsUsed * 6
    + (has((e) => e.type === 'collapse' && e.player === 1 && e.points > 0) ? 40 : 0)
    + (has((e) => e.type === 'reveal' && DEFENSE.includes(e.card)) ? 8 : 0)
    + (p.seen.shibari !== undefined ? 10 : 0)
    + (p.seen.ban !== undefined ? 15 : 0)
    + (has((e) => e.type === 'roll' && e.roll === 6 && e.player === 0) ? 5 : 0)
    + (p.log[0].player === 0 ? 3 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[3]) console.log(plan(Number(process.argv[2]), Number(process.argv[3])));
  else {
    let top = null;
    let found = 0;
    const end = Date.now() + Number(process.env.SEARCH_MS ?? 60000);
    for (let seed = 1; Date.now() < end; seed++) {
      for (let pick = 1; pick <= 4; pick++) {
        const p = plan(seed, pick);
        if (!p) continue;
        found++;
        const v = score(p);
        if (!top || v > top.v) {
          top = { v, p };
          console.log(v, seed, pick, JSON.stringify(p.seen), p.log.at(-1).turn + 1);
        }
      }
    }
    console.log('found', found);
    if (top) writeFileSync(new URL('match.json', import.meta.url), `${JSON.stringify({ seed: top.p.seed, pick: top.p.pick, steps: top.p.steps })}\n`);
  }
}
