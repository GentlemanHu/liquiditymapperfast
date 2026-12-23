import assert from 'node:assert/strict';
import test from 'node:test';
import { otherView, pulledBy } from '../src/app/macro/lever.ts';

test('pulled, the lever gives at half the pace of the hand, and then it is over', () => {
  // 32 px to go.
  assert.deepEqual(pulledBy(0, 32), { place: 0, over: false });
  assert.deepEqual(pulledBy(8, 32), { place: 0.125, over: false });
  assert.equal(pulledBy(21, 32).over, false);
  assert.equal(pulledBy(22, 32).over, true);
  // Pulled the other way, against its own end, it stays.
  assert.deepEqual(pulledBy(-40, 32), { place: 0, over: false });
});

test('there is no place between its two ends the lever could be left at', () => {
  for (let by = 0; by <= 80; by++) { const q = pulledBy(by, 32); assert.ok(q.over || q.place < 0.34, `${by} px`); assert.ok(q.place <= 1 / 3 + 1e-9); }
  // A slot no taller than its lever has no way to go, and no number that is none.
  assert.ok(Number.isFinite(pulledBy(3, 0).place)); assert.ok(Number.isFinite(pulledBy(0, -4).place));
});

test('there is one other end', () => {
  assert.equal(otherView('live'), 'macro'); assert.equal(otherView('macro'), 'live');
  assert.equal(otherView(otherView('live')), 'live');
});
