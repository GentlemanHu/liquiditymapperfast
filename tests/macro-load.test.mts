import test from 'node:test';
import assert from 'node:assert/strict';
import { readOrigins, readProfile } from '../src/app/macro/load.ts';
import { DAY } from '../src/app/macro/candles.ts';

/** The on-chain service's own answers, laid on what the page holds: checked field by field, since they come from outside. */
const map = { rows: 10, rowFrom: (p: number): number => Math.round(Math.log10(p) * 2) };
test('a day of the coins’ cost is laid on the map’s own rows; coins with no price and prices past its ends are not lost to the wrong place', () => {
  const r = readProfile({ close: 47_000, buckets: { price: [0, 1, 10, 10.4, 1e9], supply: [5, 1, 2, 3, 4] } }, map)!; assert.equal(r.close, 47_000); assert.deepEqual([...r.rows], [1, 0, 5, 0, 0, 0, 0, 0, 0, 4]); assert.equal(r.free, 5, 'the coins with no price are counted apart');
  for (const bad of [null, {}, { close: 'x', buckets: { price: [], supply: [] } }, { close: 1, buckets: { price: [1], supply: [1, 2] } }, { close: 1, buckets: null }, [], 'text']) assert.equal(readProfile(bad, map), null);
  assert.deepEqual([...readProfile({ close: 1, buckets: { price: ['1', -3, NaN, 1], supply: [9, 9, 9, 'x'] } }, map)!.rows], new Array(10).fill(0), 'a price or an amount that is none is left out');
});
test('the coins that moved on a day are counted by the day they had last moved', () => {
  // Blocks 0-9 on the first day, 10-19 on the second, 20 and on the third; the day asked about begins at block 30.
  const first = [0, 10, 20, 30], got = readOrigins({ first: 30, spent: { height: [3, 12, 5, 19, 31, 25], supply: [1, 2, 4, 8, 99, 16] } }, first)!, day = (n: number): number => Date.UTC(2009, 0, 1) + n * DAY;
  assert.deepEqual(got, [{ from: day(0), coins: 5 }, { from: day(1), coins: 10 }, { from: day(2), coins: 16 }], 'whatever the order they come in; those of the day itself are left out');
  for (const bad of [null, {}, { first: 'x', spent: { height: [], supply: [] } }, { first: 1, spent: { height: [1], supply: [] } }]) assert.equal(readOrigins(bad, first), null);
});
