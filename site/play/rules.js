// design/01_rulebook.md の判定。画面にも時計にも依存しない。
export const GROUPS = {
  a: { label: 'あ', mark: '●', chars: 'あいうえお' },
  ka: { label: 'か', mark: '▲', chars: 'かきくけこがぎぐげご' },
  sa: { label: 'さ', mark: '■', chars: 'さしすせそざじずぜぞ' },
  ta: { label: 'た', mark: '◆', chars: 'たちつてとだぢづでど' },
  na: { label: 'な', mark: '★', chars: 'なにぬねの' },
  ha: { label: 'は', mark: '✚', chars: 'はひふへほばびぶべぼぱぴぷぺぽ' },
  ma: { label: 'ま', mark: '♥', chars: 'まみむめも' },
  ra: { label: 'ら', mark: '☾', chars: 'やゆよらりるれろわ' },
};
const ROWS = ['なあかさまな', 'またらはたあ', 'さは空空らか', 'から空空はさ', 'あたはらたま', 'なまさかあな'];
export const BOARD = [...ROWS.join('')].map((c) => Object.keys(GROUPS).find((k) => GROUPS[k].label === c) ?? null);
export const FINGERS = ['親指', '人差し指', '中指', '薬指', '小指'];
export const CARDS = { shibari: 'しばり', yubi: 'ゆび指定', nakama: 'なかま', dokodemo: 'どこでも' };
export const ATTACK = ['shibari', 'yubi'];
export const DEFENSE = ['nakama', 'dokodemo'];
export const START_LETTERS = [...'あいうかきくこさしすたちつとなにはひまみ'];
export const POINTS = [0, 0, 2, 5, 9];
export const ROUNDS = 8;

// 指の届き方のモデル（design/06）。同じ手の2本の指が置けるマス中心どうしの距離の上限（cm）。
export const CELL_CM = 4.5;
const SPAN = [
  [0, 16, 18, 19, 21],
  [16, 0, 10, 13, 16],
  [18, 10, 0, 8, 12],
  [19, 13, 8, 0, 9.5],
  [21, 16, 12, 9.5, 0],
];
export const distance = (a, b) => CELL_CM * Math.hypot((a % 6) - (b % 6), Math.floor(a / 6) - Math.floor(b / 6));

export const toHiragana = (s) =>
  s.normalize('NFKC').replace(/\s/g, '').replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
export const seion = (c) => c.normalize('NFD').replace(/[\u3099\u309A]/g, '');
export const groupOf = (c) => Object.keys(GROUPS).find((k) => GROUPS[k].chars.includes(c)) ?? null;

const SMALL = 'ぁぃぅぇぉっゃゅょゎゕゖ';
const BIG = 'あいうえおつやゆよわかけ';
/** 言葉の最後から次のお題を決める。'ん' は崩れ。 */
export function nextLetter(word) {
  let i = word.length - 1;
  while (i >= 0 && word[i] === 'ー') i--;
  let c = word[i] ?? '';
  if (SMALL.includes(c) && c) c = BIG[SMALL.indexOf(c)];
  return { ぢ: 'ち', づ: 'つ', を: 'お', ゔ: 'う' }[c] ?? c;
}

/** お題に対して、その言葉で始めてよいか。清音に点々を足すのは不可。 */
export function startsOk(word, topic, nakama = false) {
  const c = word[0];
  if (c === topic || c === seion(topic)) return true;
  return nakama && groupOf(c) !== null && groupOf(c) === groupOf(topic);
}

/**
 * 出した言葉を裁く。code: ok / retry（言い直せる）/ collapse（「ん」）/ unknown（辞書に無い）
 * ctx: { topic, nakama, shibari, used:Set, passed:[] }
 */
export function judgeWord(raw, ctx, isNoun, approved = false) {
  const word = toHiragana(raw);
  const res = (code, message) => ({ code, message, word, next: nextLetter(word) });
  if (!/^[ぁ-ゖ][ぁ-ゖー]*$/.test(word)) return res('retry', 'ひらがなかカタカナで入れてください。');
  if (word.length < 2) return res('retry', '2文字以上の言葉にしてください。');
  if (nextLetter(word) === 'ん') return res('collapse', '「ん」で終わりました。');
  if (!startsOk(word, ctx.topic, ctx.nakama))
    return res('retry', ctx.nakama ? `「${GROUPS[groupOf(ctx.topic)].label}」の組の字で始めてください。` : `「${ctx.topic}」で始めてください。`);
  if (ctx.used.has(word)) return res('retry', 'このゲームでもう使った言葉です。');
  if (ctx.shibari && word.length < 4) return res('retry', '「しばり」中です。4文字以上にしてください。');
  if (ctx.passed.slice(-3).map(seion).includes(seion(nextLetter(word))))
    return res('retry', `「${nextLetter(word)}」は直近3回に渡した字なので渡せません。`);
  if (!approved && !isNoun(word)) return res('unknown', '辞書に無い言葉です。');
  return res('ok', '');
}

/** 置いてよいマス（指の届きは見ない） */
export function legalCells(occupied, topic, anywhere = false) {
  const empty = BOARD.map((_, i) => i).filter((i) => !occupied.has(i));
  if (anywhere) return empty;
  const group = groupOf(topic);
  const own = empty.filter((i) => BOARD[i] === group);
  if (own.length) return own;
  const near = empty.filter((i) =>
    BOARD.some((g, j) => g === group && Math.abs((i % 6) - (j % 6)) <= 1 && Math.abs(Math.floor(i / 6) - Math.floor(j / 6)) <= 1),
  );
  return near.length ? near : empty;
}

/** fingers: 長さ5の配列（置いていない指は null）。finger を cell に置けるか */
export const canReach = (fingers, finger, cell) =>
  fingers.every((at, other) => at === null || other === finger || distance(at, cell) <= SPAN[finger][other]);
export const occupiedCells = (players) => new Set(players.flatMap((p) => p.fingers.filter((c) => c !== null)));
export const held = (p) => p.fingers.filter((c) => c !== null).length;

export function shuffle(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
