import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readPrices } from '../src/app/macro/data.ts';
import { turnsOf, type Turn } from '../src/app/macro/turns.ts';
import { BAND, GREAT, rulerOf, tagAt, tagsOf, tagsSaid, wordsOf, type Ruler, type Tag } from '../src/app/macro/tags.ts';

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

/** A text's width where every letter is 6 px wide, and the stretch of the ruler each of its labels takes. */
const wide = (text: string): number => text.length * 6, two = (v: number): string => v.toFixed(2), FROM = Date.UTC(2010, 0, 1), on = (year: number): number => (Date.UTC(year, 5, 1) - FROM) / 864e5;
const spans = (r: Ruler): [number, number, string][] => [...(r.now ? [r.now] : []), ...r.marks, ...r.numbers].filter(q => q.text).map(q => [q.x - wide(q.text) / 2, q.x + wide(q.text) / 2, q.text] as [number, number, string]).sort((a, b) => a[0] - b[0]);
const highsAndLows: Tag[] = [[2011, 7.6, 'high'], [2013, 8.98, 'high'], [2017, 8.9, 'high'], [2021, 3.2, 'high'], [2025, 2.53, 'high'], [2011, -0.61, 'low'], [2015, -0.5, 'low'], [2018, -0.4, 'low'], [2022, -0.3, 'low'], [2013, 3.52, 'low']].map(([year, v, side]) => ({ day: on(year as number), v: v as number, side: side as Tag['side'] }));

test('the ruler carries its scale: round numbers, the lines its author drew and today, none written over another', () => {
  const r = rulerOf(highsAndLows, FROM, -0.08, [0, 7], 440, false, wide, two)!;
  assert.deepEqual(r.marks.map(q => [q.v, q.text]), [[0, ''], [7, '7.00']], 'the line at nothing stands, its number gives way to today’s reading beside it'); assert.equal(r.now!.text, 'now -0.08'); assert.deepEqual(r.numbers.map(q => q.v), [2, 4, 6, 8]);
  const all = spans(r); all.forEach((q, i) => { if (i) assert.ok(q[0] >= all[i - 1]![1], `${all[i - 1]![2]} and ${q[2]}`); assert.ok(q[0] >= 0 && q[1] <= 440 || q[2].startsWith('now')); });
  // One scale for everything on it: equal steps of the reading are equal steps across.
  const [a, b] = r.numbers, step = (b!.x - a!.x) / 2; for (const q of [...r.tags.map(q => ({ v: q.tag.v, x: q.x })), ...r.marks, r.now!]) assert.ok(Math.abs(q.x - (a!.x + (q.v - 2) * step)) < 1e-6);
});
test('a line of its author’s that lies far off is left out rather than pushing the readings together; on a growth scale nothing stands at nothing', () => {
  assert.deepEqual(rulerOf(highsAndLows, FROM, 1, [0, 40], 440, false, wide, two)!.marks.map(q => q.v), [0]);
  const grow: Tag[] = [{ day: 1, v: 0.5, side: 'low' }, { day: 2, v: 8, side: 'high' }, { day: 3, v: -1, side: 'low' }], r = rulerOf(grow, FROM, NaN, [0, 1], 440, true, wide, two)!; assert.equal(r.now, null); assert.deepEqual(r.marks.map(q => q.v), [1]); assert.equal(r.tags.length, 2);
  assert.equal(new Set(rulerOf([{ day: 1, v: 0.0001, side: 'low' }, { day: 2, v: 8, side: 'high' }], FROM, NaN, [], 440, true, wide, two)!.numbers.map(q => q.text)).size, rulerOf([{ day: 1, v: 0.0001, side: 'low' }, { day: 2, v: 8, side: 'high' }], FROM, NaN, [], 440, true, wide, two)!.numbers.length, 'no number is written twice');
  const x = (v: number): number => [...r.numbers, ...r.marks, ...r.tags.map(q => ({ v: q.tag.v, x: q.x }))].find(q => q.v === v)!.x; assert.ok(Math.abs((x(1) - x(0.5)) * 4 - (x(8) - x(0.5))) < 1e-6, 'a doubling is as wide anywhere');
  assert.equal(rulerOf([], FROM, 1, [], 440, false, wide, two), null); const one = rulerOf([{ day: 1, v: 3, side: 'high' }], FROM, 3, [], 440, false, wide, two)!; assert.ok(Math.abs(one.tags[0]!.x - 220) < 1, 'one reading stands in the middle');
});
test('years stand in two rows where marks crowd, and a mark is found on its own side of the ruler', () => {
  const r = rulerOf(highsAndLows, FROM, 1, [], 440, false, wide, two)!, low = r.tags.filter(q => q.tag.side === 'low'); assert.deepEqual(low.map(q => q.row), [0, 1, null, null, 0], 'four lows side by side: two rows of years, and none for the rest'); for (const row of [0, 1]) for (const side of ['high', 'low']) { const at = r.tags.filter(q => q.row === row && q.tag.side === side).map(q => q.x); at.forEach((x, i) => { if (i) assert.ok(x - at[i - 1]! >= 17); }); }
  const high = r.tags.find(q => q.tag.v === 3.2)!, under = r.tags.find(q => q.tag.v === 3.52)!; assert.equal(tagAt(r, high.x + 3, BAND[0] - 6), high); assert.equal(tagAt(r, under.x - 3, BAND[1] + 6), under); assert.equal(tagAt(r, high.x + 100, BAND[0] - 6), null);
});
