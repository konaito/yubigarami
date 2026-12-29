import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../site/play/game.js';
import { seededRng } from '../site/play/seed.js';

test('同じ種なら、配り・始まり札・先手が同じになる（?seed= の再現）', () => {
  const deal = (seed) => {
    const s = G.createGame({ rng: seededRng(seed) });
    return JSON.stringify([s.players.map((p) => p.hand), s.deck, s.starts, s.order, s.log]);
  };
  assert.equal(deal(7), deal(7));
  assert.notEqual(deal(7), deal(8));
});
