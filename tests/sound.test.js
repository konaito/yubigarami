import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../site/play/sound.js';

function storage(init = {}) {
  const data = { ...init };
  return { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; }, data };
}

test('前の「音なし」は BGM と効果音の両方に引き継ぎ、新しい設定があればそちらを使う', () => {
  assert.deepEqual(A.loadSettings(storage()), { se: true, bgm: true });
  assert.deepEqual(A.loadSettings(storage({ 'yubigarami-mute': '1' })), { se: false, bgm: false });
  assert.deepEqual(A.loadSettings(storage({ 'yubigarami-mute': '1', 'yubigarami-se': '1' })), { se: true, bgm: false });
});

test('最初の操作の前は AudioContext を作らず、何も鳴らさない', (t) => {
  let made = 0;
  globalThis.AudioContext = class { constructor() { made++; throw new Error('ここでは作らない'); } };
  t.after(() => delete globalThis.AudioContext);
  A.reset();
  A.bgm.start('calm');
  A.play('button');
  A.hold('hidden', true);
  A.hold('hidden', false);
  assert.equal(made, 0);
  assert.deepEqual(A.soundLog(), []);
});

test('BGM と効果音は別々に消せて、読み直しても残る', (t) => {
  globalThis.localStorage = storage();
  t.after(() => delete globalThis.localStorage);
  A.reset();
  A.unlock();
  A.bgm.start('calm');
  A.setEnabled('se', false);
  A.play('button');
  assert.deepEqual(A.soundLog().map((e) => e.name), ['bgm']);
  A.reset();
  assert.equal(A.isEnabled('se'), false);
  assert.equal(A.isEnabled('bgm'), true);
  A.setEnabled('se', true);
  A.setEnabled('bgm', false);
  A.unlock();
  A.bgm.start('calm');
  A.play('button');
  assert.deepEqual(A.soundLog().map((e) => e.name), ['button']);
});

test('無い名前の音は、その場で失敗する', () => {
  assert.throws(() => A.play('nothing'), /音が無い/);
});
