import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOARD, canReach, judgeWord, legalCells, nextLetter, startsOk, toHiragana } from '../site/play/rules.js';

test('盤: 8組×4マスと空き地4、90度回しても同じ', () => {
  const count = {};
  for (const g of BOARD) count[g] = (count[g] ?? 0) + 1;
  assert.deepEqual(Object.values(count), Array(9).fill(4));
  for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) assert.equal(BOARD[r * 6 + c], BOARD[c * 6 + (5 - r)]);
});

test('最後の字: 濁音、長音、小書き、を・ゔ、ぢ・づ、んー', () => {
  const cases = { すいか: 'か', うさぎ: 'ぎ', こーひー: 'ひ', みきさー: 'さ', でんしゃ: 'や', ぱーてぃー: 'い', はなぢ: 'ち', こづつみ: 'み', かんづ: 'つ', てにをは: 'は', かつを: 'お', らゔ: 'う', きりんー: 'ん', きりん: 'ん' };
  for (const [w, next] of Object.entries(cases)) assert.equal(nextLetter(w), next, w);
});

test('始めの字: 清音にしてよい、点々は足せない、なかまは同じ組', () => {
  assert.ok(startsOk('かめ', 'が'));
  assert.ok(startsOk('がっこう', 'が'));
  assert.ok(!startsOk('がっこう', 'か'));
  assert.ok(!startsOk('きつね', 'か'));
  assert.ok(startsOk('ぎんこう', 'か', true));
  assert.ok(!startsOk('さる', 'か', true));
});

test('カタカナと半角カタカナを受け付ける', () => {
  assert.equal(toHiragana(' コーヒー '), 'こーひー');
  assert.equal(toHiragana('ｶﾞﾑ'), 'がむ');
});

test('言葉の裁き', () => {
  const ctx = { topic: 'か', nakama: false, shibari: false, used: new Set(['かめ']), passed: ['ま', 'が', 'り', 'か'] };
  const noun = () => true;
  const code = (w, extra = {}, isNoun = noun, ok = false) => judgeWord(w, { ...ctx, ...extra }, isNoun, ok).code;
  assert.equal(code('かもめ'), 'ok');
  assert.equal(code('カメ'), 'retry'); // 使った言葉
  assert.equal(code('か'), 'retry');
  assert.equal(code('かばん'), 'collapse');
  assert.equal(code('かり'), 'retry'); // 直近3回の字
  assert.equal(code('かが'), 'retry'); // 濁点は無視して比べる
  assert.equal(code('かま'), 'ok'); // 4つ前の字は渡せる
  assert.equal(code('かもめ', { shibari: true }), 'retry');
  assert.equal(code('かまぼこ', { shibari: true }), 'ok');
  assert.equal(code('かもめ', {}, () => false), 'unknown');
  assert.equal(code('かもめ', {}, () => false, true), 'ok');
});

test('置けるマス: 組の空き → となり → どこでも', () => {
  const ka = BOARD.flatMap((g, i) => (g === 'ka' ? [i] : []));
  assert.deepEqual(legalCells(new Set(), 'が'), ka);
  const near = legalCells(new Set(ka), 'か');
  assert.ok(near.length > 0 && near.every((c) => BOARD[c] !== 'ka'));
  assert.equal(legalCells(new Set(), 'か', true).length, 36);
  const all = new Set([...ka, ...near]);
  assert.equal(legalCells(all, 'か').length, 36 - all.size);
});

test('指の届き: 離れすぎるマスには置けない', () => {
  assert.ok(canReach([null, null, null, null, null], 2, 35));
  assert.ok(canReach([0, null, null, null, null], 1, 2));
  assert.ok(!canReach([null, null, 0, null, null], 3, 35));
});
