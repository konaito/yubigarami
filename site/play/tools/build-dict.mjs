// JMdict（jmdict-simplified の JSON）から、かな書きの名詞の一覧を作る。
// 使い方: node site/play/tools/build-dict.mjs <jmdict-eng-X.json>
// 出力は JMdict の派生物なので CC BY-SA 4.0（site/play/data/LICENSE.txt）。
import { readFileSync, writeFileSync } from 'node:fs';

const src = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const NOUN = new Set(['n', 'n-adv', 'n-t', 'n-pr', 'pn']);
const SKIP = new Set(['vulg', 'X', 'derog', 'sl']);
const toHira = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const common = new Map();
const all = new Set();
for (const w of src.words) {
  const senses = w.sense.filter((s) => s.partOfSpeech.some((p) => NOUN.has(p)) && !s.misc.some((m) => SKIP.has(m)));
  if (!senses.length) continue;
  // CPU が使うのは、第1の語義が名詞で、古語などでないよく使う語だけ
  const first = w.sense[0];
  const everyday = senses.includes(first) && !first.misc.some((m) => ['arch', 'obs', 'rare', 'dated'].includes(m));
  for (const k of w.kana) {
    if (k.tags.includes('sk') || k.tags.includes('ok')) continue;
    const h = toHira(k.text);
    if (!/^[ぁ-ゖー]{2,12}$/.test(h)) continue;
    all.add(h);
    if (everyday && k.common && !common.has(h)) {
      const kanji = w.kanji.find((x) => x.common && (k.appliesToKanji.includes('*') || k.appliesToKanji.includes(x.text)));
      const uk = first.misc.includes('uk');
      common.set(h, !uk && kanji ? kanji.text : k.text === h ? '' : k.text);
    }
  }
}
const out = new URL('../data/', import.meta.url);
writeFileSync(new URL('common.tsv', out), [...common].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([h, k]) => `${h}\t${k}`).join('\n') + '\n');
writeFileSync(new URL('nouns.txt', out), [...all].filter((h) => !common.has(h)).sort().join('\n') + '\n');
writeFileSync(new URL('version.json', out), JSON.stringify({ source: 'JMdict', jmdictDate: src.dictDate, via: 'jmdict-simplified ' + src.version, common: common.size, total: all.size }) + '\n');
console.log(common.size, all.size, src.dictDate);
