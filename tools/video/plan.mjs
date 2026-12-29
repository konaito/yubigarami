// 録画する対局を Node で作る。main.js の進行と同じ順で乱数を使うので、同じ種と操作なら画面も同じになる。
// 使い方: node tools/video/plan.mjs          種を探す
//         node tools/video/plan.mjs <種>     その種の手順を表示する
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as G from '../../site/play/game.js';
import * as C from '../../site/play/cpu.js';
import { seededRng } from '../../site/play/seed.js';
import { DEFENSE, ATTACK, held, judgeWord } from '../../site/play/rules.js';

const read = (f) => readFileSync(new URL(`../../site/play/data/${f}`, import.meta.url), 'utf8').trim().split('\n');
const common = read('common.tsv').map((l) => l.split('\t')[0]);
const all = new Set([...common, ...read('nouns.txt')]);
const isNoun = (w) => all.has(w);
const vocab = C.buildVocabulary(common);
const WORDS = `あさがお あひる あめ いるか いちご いす うさぎ うみ うし かめら かさ かに かえる きつね きのこ きりん くるま くじら くつ こあら こま さくら さる しか しまうま すいか すずめ すいとう
たぬき たいこ たまご ちくわ ちず つくえ つばめ てがみ とけい とまと とら なす なまけもの なし にわとり にじ ぬりえ ねこ ねずみ のり はさみ はと はなび ひこうき ひまわり ふね ふくろう へちま ほたる
まくら まど みかん みみず みずうみ むしめがね めがね めだか もも もぐら やかん やま ゆきだるま ゆり よる らくだ らっぱ りす りんご るすばん れもん ろうそく わに わかめ
がっこう ぎたあ ぐみ げた ごりら ざりがに じてんしゃ ずかん ぞう だるま でんわ どんぐり ばなな びわ ぶどう べると ぼうし ぱんだ ぴあの ぷりん ぺんぎん ぽすと`.split(/\s+/).filter(isNoun);

export function plan(seed, { turns = 8 } = {}) {
  const rng = seededRng(seed);
  const s = G.createGame({ rng });
  const steps = [];
  let report = null;
  let myTurns = 0;
  let passedAttack = false;
  let showedBan = false;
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
  while (s.turn < turns && s.phase !== 'over') {
    if (report !== null) {
      steps.push({ do: 'next', turn: report });
      report = null;
      continue;
    }
    const turn = s.turn;
    if (G.actor(s) === 1) {
      const mine = G.current(s) === 1;
      cpu();
      if (mine && s.turn !== turn) report = turn;
      continue;
    }
    const at = { turn };
    if (s.phase === 'unwind') {
      const yes = held(s.players[0]) >= 2;
      steps.push({ do: 'unwind', yes, count: held(s.players[0]), ...at });
      G.unwind(s, yes);
    } else if (s.phase === 'designate') {
      return null;
    } else if (s.phase === 'chooseFinger') {
      const f = G.freeFingers(s.players[0])[0];
      steps.push({ do: 'finger', finger: f, ...at });
      G.chooseFinger(s, f);
    } else if (s.phase === 'defense') {
      if (!G.reachableCells(s, null).length) return null;
      steps.push({ do: 'clock', topic: s.topic, shibari: s.shibari, ...at });
      G.useDefense(s, null);
    } else if (s.phase === 'word' && s.cell === null) {
      const cell = G.reachableCells(s)[0];
      steps.push({ do: 'place', cell, ...at });
      G.place(s, cell);
    } else if (s.phase === 'word') {
      const ctx = { topic: s.topic, nakama: false, shibari: s.shibari, used: s.used, passed: s.passed };
      const judged = WORDS.map((w) => ({ w, r: judgeWord(w, ctx, isNoun) }));
      const ok = judged.find((x) => x.r.code === 'ok');
      if (!ok) return null;
      const ng = !showedBan && judged.find((x) => x.r.code === 'retry' && x.r.message.includes('直近3回'));
      if (ng) {
        showedBan = true;
        steps.push({ do: 'ban', word: ng.w, letter: ng.r.next, ...at });
      }
      steps.push({ do: 'word', word: ok.w, next: ok.r.next, ...at });
      G.submitWord(s, ok.w, isNoun);
      myTurns++;
    } else if (s.phase === 'pass') {
      const hand = s.players[0].hand;
      const attack = !passedAttack && hand.find((c) => ATTACK.includes(c) && c === 'shibari');
      const card = attack || (passedAttack ? hand.find((c) => DEFENSE.includes(c)) : null) || null;
      if (attack) passedAttack = true;
      steps.push({ do: 'pass', card, ...at });
      G.passCard(s, card);
    }
  }
  return { seed, steps, log: s.log };
}

function score(p) {
  if (!p) return -1;
  const has = (f) => p.log.findIndex(f);
  const unwind = p.log.find((e) => e.type === 'unwind' && e.player === 0);
  const cpuFall = p.log.find((e) => e.type === 'collapse' && e.player === 1 && e.points > 0);
  if (!unwind || !cpuFall) return -1;
  if (p.log.some((e) => e.type === 'collapse' && e.player === 0)) return -1;
  const bluff = has((e) => e.type === 'reveal' && DEFENSE.includes(e.card)) >= 0;
  const attack = has((e) => e.type === 'reveal' && e.card === 'shibari') >= 0;
  const ban = p.steps.some((x) => x.do === 'ban');
  const end = Math.max(cpuFall.turn, unwind.turn) + 1;
  return (bluff ? 40 : 0) + (attack ? 20 : 0) + (ban ? 20 : 0) - end * 5 + (p.log[0].player === 0 ? 3 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2]) console.log(plan(Number(process.argv[2])));
  else {
    const found = [];
    for (let seed = 1; seed <= 6000; seed++) {
      const p = plan(seed);
      const v = score(p);
      if (v > 0) found.push([v, seed]);
    }
    found.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    console.log(found.slice(0, 8));
  }
}
