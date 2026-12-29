import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// main.js は画面が要るので試験で読み込めない。import する名前が実在するかだけを確かめる
test('画面のモジュールが import する名前は、すべて export されている', async () => {
  const src = readFileSync(new URL('../site/play/main.js', import.meta.url), 'utf8');
  for (const [, names, star, file] of src.matchAll(/^import (?:\{([^}]+)\}|\* as (\w+)) from '\.\/([\w.]+)';/gm)) {
    const mod = await import(`../site/play/${file}`);
    const used = names
      ? names.split(',').map((n) => n.trim())
      : [...src.matchAll(new RegExp(`\\b${star}\\.(\\w+)`, 'g'))].map((m) => m[1]);
    for (const n of used) assert.ok(n in mod, `${file} に ${n} が無い`);
  }
});
