import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { firstDays, type Days } from '../src/app/macro/candles.ts';
import { readPrices } from '../src/app/macro/data.ts';
import { daysLike, fallsOf, pickDay, underNow } from '../src/app/macro/tour/like.ts';

/** Days whose open, high, low and close are all one price. */
const daysOf = (...p: number[]): Days => { const a = Float64Array.from(p); return { from: 0, n: p.length, o: a, h: a, l: a, c: a, v: new Float64Array(p.length) }; };
const run = (from: number, to: number, n: number): number[] => Array.from({ length: n }, (_, i) => from + (to - from) * (i + 1) / n);
const held = (coin: string): Days => readPrices(JSON.parse(fs.readFileSync(new URL(`../src/app/public/macro/prices/${coin}.json`, import.meta.url), 'utf8')))!.days;

test('a fall runs from a high to its lowest price and is over at the next higher high; one still under way is not told', () => {
  const d = daysOf(50, 100, 80, 40, 60, 90, 101, 120, 70, 80), f = fallsOf(d);
  assert.deepEqual(f.map(q => [q.high, q.low, q.over, Number(q.depth.toFixed(2))]), [[1, 3, 6, 0.6]]);
  // The fall from 120 has seen no higher high yet: whether its low is behind it, nobody can say.
  assert.deepEqual(underNow(d), { under: 1 - 80 / 120, high: 7 });
  assert.deepEqual(fallsOf(d, 0.7), [], 'a fall smaller than asked for is none');
});

test('days like today are those as far under their high, each with what came after it', () => {
  // 200 days to a high of 100, down to 30 in 70 days, up to 110 in 80, and now down to 60 % of it.
  const d = daysOf(...run(10, 100, 200), ...run(100, 30, 70), ...run(30, 110, 80), ...run(110, 44, 60)), like = daysLike(d);
  assert.equal(like.today, false, 'too few of them are no choice: the tour then takes a depth of its own');
  const own = daysLike(daysOf(...run(10, 100, 200), ...run(100, 30, 700), ...run(30, 110, 800), ...run(110, 44, 60)));
  assert.equal(own.today, true); assert.equal(own.falls, 1); assert.ok(own.days.length > 60);
  for (const q of own.days) { assert.ok(Math.abs(q.under - own.under) <= 0.05 + 1e-9); assert.equal(q.ahead, q.day < q.fall.low); assert.ok(q.day > q.fall.high && q.day < q.fall.over); }
  assert.equal(own.ahead, own.days.filter(q => q.ahead).length); assert.ok(own.ahead > 0 && own.ahead < own.days.length);
});

test('near its high a price has no day like it, and the depth the tour takes instead is said to be its own', () => {
  const like = daysLike(daysOf(...run(10, 100, 200), ...run(100, 30, 700), ...run(30, 110, 800))); assert.equal(like.today, false); assert.equal(like.under, 0.5);
});

test('the day that is shown is chosen by chance alone, and never one that was shown already', () => {
  const like = daysLike(daysOf(...run(10, 100, 200), ...run(100, 30, 700), ...run(30, 110, 800), ...run(110, 44, 60))), n = like.days.length;
  const seen = new Set(Array.from({ length: n }, (_, i) => pickDay(like, () => (i + 0.5) / n)!.day)); assert.equal(seen.size, n, 'every one of them can come');
  assert.equal(pickDay(like, () => 0)!.day, like.days[0]!.day); assert.equal(pickDay(like, () => 0.999999)!.day, like.days[n - 1]!.day);
  assert.notEqual(pickDay(like, () => 0, [like.days[0]!.day])!.day, like.days[0]!.day);
  assert.ok(pickDay(like, () => 0.5, like.days.map(q => q.day)), 'all of them shown, they begin again');
  assert.equal(pickDay({ ...like, days: [] }, () => 0.5), null);
});

test('in the histories of the page the low of the great falls is where people know it to be', () => {
  const d = held('BTC'), day = (i: number): string => new Date(d.from + i * 86_400_000).toISOString().slice(0, 10), known = firstDays(d, Math.floor((Date.UTC(2026, 11, 21) - d.from) / 86_400_000) + 1);
  const great = fallsOf(known, 0.5).filter(f => f.over - f.high >= 300).map(f => `${day(f.high)} ${day(f.low)}`);
  for (const f of ['2013-11-30 2015-01-14', '2017-12-17 2018-12-15', '2021-11-10 2022-11-21']) assert.ok(great.includes(f), `${f} in ${great.join(', ')}`);
  const like = daysLike(known); assert.equal(like.today, true); assert.ok(like.falls >= 4 && like.days.length > 500);
});
