import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readPrices } from '../src/app/macro/data.ts';
import { turnsOf, type Turn } from '../src/app/macro/turns.ts';
import { GREAT, tagsOf, tagsSaid, wordsOf } from '../src/app/macro/tags.ts';

const turn = (day: number, side: Turn['side']): Turn => ({ day, side, p: 1, size: 2 }), say = (v: number): string => `×${v}`;

test('an indicator is read on the days of the great turns, not where it had no value yet', () => {
  const read = [NaN, 5, 1, 4, 2, 3, 0.5], tags = tagsOf([turn(0, 'low'), turn(1, 'high'), turn(2, 'low'), turn(3, 'high'), turn(4, 'low'), turn(5, 'high'), turn(9, 'low')], read, 7);
  assert.deepEqual(tags.map(q => [q.day, q.v, q.side]), [[1, 5, 'high'], [2, 1, 'low'], [3, 4, 'high'], [4, 2, 'low'], [5, 3, 'high']]);
  const w = wordsOf(tags); assert.deepEqual(w, { highs: [3, 5], lows: [1, 2], apart: 1, falling: 3, rising: 0 });
  assert.equal(tagsSaid(tags, 0.5, say), 'On 3 great highs it read ×3 – ×5. On 2 great lows ×1 – ×2. The two never overlapped. Each of the last 3 highs read lower than the one before. Now ×0.5.');
});
test('it says when highs and lows overlap, when highs read under lows, and nothing of a run of two', () => {
  assert.equal(wordsOf([{ day: 1, v: 5, side: 'high' }, { day: 2, v: 6, side: 'low' }, { day: 3, v: 7, side: 'high' }]).apart, 0); assert.equal(wordsOf([{ day: 1, v: 5, side: 'high' }, { day: 2, v: 6, side: 'low' }]).apart, -1);
  assert.deepEqual([wordsOf([{ day: 1, v: 5, side: 'high' }, { day: 3, v: 4, side: 'high' }]).falling, wordsOf([]).apart], [0, 0]); assert.doesNotMatch(tagsSaid([{ day: 1, v: 5, side: 'high' }], NaN, say), /overlap|Now/);
});
test('great is a move to three times the price or a third of it: Bitcoin has had fifteen or so', () => {
  const days = readPrices(JSON.parse(readFileSync('src/app/public/macro/prices/BTC.json', 'utf8')))!.days, all = turnsOf(days, GREAT), year = (q: Turn): number => new Date(days.from + q.day * 864e5).getUTCFullYear();
  assert.deepEqual(all.filter(q => q.side === 'high').map(year).slice(-5), [2013, 2017, 2019, 2021, 2025]); assert.deepEqual(all.filter(q => q.side === 'low').map(year).slice(-4), [2015, 2018, 2020, 2022]);
});
