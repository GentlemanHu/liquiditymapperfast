import assert from 'node:assert/strict';
import test from 'node:test';
import { endAt, otherView, placeAt } from '../src/app/macro/lever.ts';

test('the lever follows a hand along its slot and stops at both ends', () => {
  // A slot of 51 px that begins at 16, a lever of 19.
  assert.equal(placeAt(16 + 9.5, 16, 51, 19), 0);
  assert.equal(placeAt(16 + 51 - 9.5, 16, 51, 19), 1);
  assert.equal(placeAt(16 + 25.5, 16, 51, 19), 0.5);
  assert.equal(placeAt(-200, 16, 51, 19), 0);
  assert.equal(placeAt(900, 16, 51, 19), 1);
  // A slot no taller than its lever has no way to go, and no number that is none.
  assert.ok(Number.isFinite(placeAt(20, 16, 19, 19)));
});

test('let go, it always falls to one of its two ends', () => {
  for (let k = 0; k <= 100; k++) assert.ok(['live', 'macro'].includes(endAt(k / 100)));
  assert.equal(endAt(0), 'live'); assert.equal(endAt(0.49), 'live'); assert.equal(endAt(0.51), 'macro'); assert.equal(endAt(1), 'macro');
});

test('there is one other end', () => {
  assert.equal(otherView('live'), 'macro'); assert.equal(otherView('macro'), 'live');
  assert.equal(otherView(otherView('live')), 'live');
});
