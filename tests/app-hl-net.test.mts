import test from 'node:test';
import assert from 'node:assert/strict';
import { NET_BAR_MS, netBarAt, netBarMs, netBars, netGaps, netGapsBy, netLean, netReadingsFixed, netReadingsLive, ownNet, spreadOf, type NetReading } from '../src/app/hl-net.ts';
import type { HlCell, HlRow } from '../src/app/hl-sides.ts';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** 2026-11-15T00:00:00Z. */
const D = 1_794_700_800_000;

/** A reading at `t`: the profitable group `pl` long and `ps` short in dollars, the unprofitable `nl` and `ns` (made-up figures). */
const reading = (t: number, pl: number, ps: number, nl: number, ns: number): NetReading => ({ t, pos: { long: pl, short: ps }, neg: { long: nl, short: ns } });

test('a reading\'s difference is the profitable net less the unprofitable net over both groups\' positions', () => {
  // +PnL: 100 long, 300 short (net -200); -PnL: 300 long, 100 short (net +200); both hold 800.
  assert.equal(spreadOf(reading(D, 100, 300, 300, 100)), -400 / 800);
  // Both net short: the profitable group less so gives a positive difference.
  assert.equal(spreadOf(reading(D, 40, 60, 20, 80)), ((40 - 60) - (20 - 80)) / 200);
  assert.equal(spreadOf(reading(D, 0, 0, 0, 0)), null);
  assert.equal(ownNet({ long: 30, short: 70 }), -0.4);
  assert.equal(ownNet({ long: 0, short: 0 }), null);
});

test('with live labels the difference is the profitable wallets\' net over the whole open interest', () => {
  // Every long has a short: the eight bands together are as long as short, so -PnL's net is minus +PnL's.
  const cells: HlCell[] = [[1, 1, 50, 10], [1, 1, 40, 30], [1, 1, 10, 20], [1, 1, 0, 40], [1, 1, 60, 20], [1, 1, 10, 40], [1, 1, 20, 30], [1, 1, 30, 30]];
  const long = cells.reduce((a, c) => a + c[2], 0), short = cells.reduce((a, c) => a + c[3], 0);
  assert.equal(long, short);
  const row: HlRow = { asOf: D, createdAt: D, fetchedAt: D + 5 * MIN, mark: 1, all: [8, 8, long, short], pnl: cells, size: null };
  const [r] = netReadingsLive([row]);
  assert.equal(r!.t, D + 5 * MIN);
  assert.deepEqual(r!.pos, { long: 100, short: 100 });
  assert.deepEqual(r!.neg, { long: 120, short: 120 });
  const plusNet = r!.pos.long - r!.pos.short;
  assert.equal(spreadOf(r!), 2 * plusNet / (long + short));
});

test('a fixed group\'s readings are its members\' dollars at each later snapshot', () => {
  const file = { rows: [{ createdAt: D, fetchedAt: D + MIN, pos: [3, 4, 30, 40] as HlCell, neg: [5, 6, 50, 60] as HlCell }] };
  assert.deepEqual(netReadingsFixed(file), [reading(D + MIN, 30, 40, 50, 60)]);
});

test('bars are 12 hours on the UTC grid, or the drawn candle where that is longer', () => {
  assert.equal(NET_BAR_MS, 12 * HOUR);
  assert.equal(netBarMs(HOUR), 12 * HOUR);
  assert.equal(netBarMs(4 * HOUR), 12 * HOUR);
  assert.equal(netBarMs(DAY), DAY);
});

test('a bar is the mean of the readings inside it; a bar with none is left out, never carried', () => {
  const readings = [
    reading(D + HOUR, 10, 30, 30, 10), // -0.5
    reading(D + 11 * HOUR, 30, 10, 10, 30), // +0.5
    reading(D + 12 * HOUR, 20, 20, 20, 20), // 0, the next bar
    // Nothing from D + 24 h to D + 36 h.
    reading(D + 37 * HOUR, 0, 0, 0, 0), // no positions: counts in no bar
    reading(D + 40 * HOUR, 40, 0, 0, 40), // +1
  ];
  const bars = netBars(readings, NET_BAR_MS, D + 41 * HOUR);
  assert.deepEqual(bars.map(b => [b.start - D, b.n]), [[0, 2], [12 * HOUR, 1], [36 * HOUR, 1]]);
  assert.equal(bars[0]!.value, 0);
  assert.equal(bars[2]!.value, 1);
  assert.deepEqual(bars.map(b => b.partial), [false, false, true], 'the bar under way');
  assert.equal(netBarAt(bars, D + 30 * HOUR), null, 'an empty bar has no reading');
  assert.equal(netBarAt(bars, D + 5 * HOUR), bars[0]);
  assert.equal(netBarAt(bars, D + 47 * HOUR), bars[2]);
  assert.equal(netBarAt(bars, D + 48 * HOUR), null);
  assert.equal(netBarAt(bars, D - 1), null);
});

test('the groups\' figures of a bar are means over the same readings as its difference', () => {
  const readings = [reading(D + HOUR, 10, 30, 30, 10), reading(D + 2 * HOUR, 60, 20, 10, 50)];
  const [bar] = netBars(readings, NET_BAR_MS, D + 100 * HOUR);
  assert.equal(bar!.value, (spreadOf(readings[0]!)! + spreadOf(readings[1]!)!) / 2);
  assert.equal(bar!.pos.own, (ownNet(readings[0]!.pos)! + ownNet(readings[1]!.pos)!) / 2);
  assert.equal(bar!.neg.own, (ownNet(readings[0]!.neg)! + ownNet(readings[1]!.neg)!) / 2);
  assert.equal(bar!.pos.open, (40 + 80) / 2);
  assert.equal(bar!.neg.net, (20 + -40) / 2);
  // A group with no position at a reading leaves that reading out of its own net only.
  const [one] = netBars([reading(D, 0, 0, 10, 30), reading(D + HOUR, 30, 10, 10, 30)], NET_BAR_MS, Infinity);
  assert.equal(one!.pos.own, 0.5);
  assert.equal(one!.pos.open, 20);
});

test('daily bars start at UTC midnight', () => {
  const bars = netBars([reading(D + 3 * HOUR, 10, 0, 0, 10), reading(D + 20 * HOUR, 10, 0, 0, 10), reading(D + 25 * HOUR, 0, 10, 10, 0)], DAY, 0);
  assert.deepEqual(bars.map(b => [b.start - D, b.n, b.value]), [[0, 2, 1], [DAY, 1, -1]]);
  assert.ok(bars.every(b => !b.partial));
});

test('a hole is a stretch between two readings longer than a reading holds, never before the first or after the last', () => {
  const period = 30 * MIN;
  const ts = [D, D + 30 * MIN, D + 60 * MIN, D + 10 * HOUR, D + 10 * HOUR + 30 * MIN];
  assert.deepEqual(netGaps(ts.map(t => ({ t })), period), [{ from: D + 60 * MIN, to: D + 10 * HOUR }]);
  assert.deepEqual(netGaps([{ t: D }, { t: D + 90 * MIN }], period), [], 'three periods is still held');
  assert.deepEqual(netGaps([], period), []);
});

test('who left a hole out: the provider where no snapshot is on record, the groups where snapshots came and they were not', () => {
  const hold = 90 * MIN, all = (): boolean => true;
  // Live labels: the holes are the snapshots' own, so the provider's, from where the reading before stops holding.
  assert.deepEqual(netGapsBy([{ from: D, to: D + 10 * HOUR }], hold, { snapshots: null, held: all }), [{ from: D + hold, to: D + 10 * HOUR, provider: true }]);
  // ... and none is drawn over a day not read yet (a day still loading is no gap).
  assert.deepEqual(netGapsBy([{ from: D, to: D + 10 * HOUR }], hold, { snapshots: null, held: () => false }), []);
  // Fixed groups over a stretch where the provider's snapshots kept coming: not recorded, all of it.
  const every = Array.from({ length: 21 }, (_, i) => D + i * 30 * MIN);
  assert.deepEqual(netGapsBy([{ from: D, to: D + 10 * HOUR }], hold, { snapshots: every, held: all }), [{ from: D + hold, to: D + 10 * HOUR, provider: false }]);
  // ... with no snapshot on record inside: the provider's (the snapshot at the hole's own start stands only until it begins).
  assert.deepEqual(netGapsBy([{ from: D, to: D + 10 * HOUR }], hold, { snapshots: [D, D + 10 * HOUR], held: all }), [{ from: D + hold, to: D + 10 * HOUR, provider: true }]);
  // ... and both: snapshots for the first hours, then none.
  const some = [D, D + 2 * HOUR, D + 3 * HOUR, D + 10 * HOUR];
  assert.deepEqual(netGapsBy([{ from: D, to: D + 10 * HOUR }], hold, { snapshots: some, held: all }), [
    { from: D + hold, to: D + 2 * HOUR, provider: true },
    { from: D + 2 * HOUR, to: D + 3 * HOUR + hold, provider: false },
    { from: D + 3 * HOUR + hold, to: D + 10 * HOUR, provider: true },
  ]);
  // Files not read over it: the groups' own (nothing on record says the provider sent none).
  assert.deepEqual(netGapsBy([{ from: D, to: D + 10 * HOUR }], hold, { snapshots: [], held: () => false }), [{ from: D + hold, to: D + 10 * HOUR, provider: false }]);
  // Only what the snapshots were read for: the rest is cut off, and judged by the files that cover what is left.
  let asked: [number, number] | null = null;
  const cut = netGapsBy([{ from: D, to: D + 10 * HOUR }], hold, { snapshots: [], held: (a, b) => { asked = [a, b]; return true; }, range: { lo: D + 4 * HOUR, hi: D + 6 * HOUR } });
  assert.deepEqual(cut, [{ from: D + 4 * HOUR, to: D + 6 * HOUR, provider: true }]);
  assert.deepEqual(asked, [D + 4 * HOUR, D + 6 * HOUR]);
  // A snapshot stands for its own series' hold, not the fixed file's: four-hour snapshots over a hole of a half-hourly file leave no provider stripes.
  const fourHourly = [D, D + 4 * HOUR, D + 8 * HOUR, D + 12 * HOUR];
  assert.deepEqual(netGapsBy([{ from: D, to: D + 12 * HOUR }], hold, { snapshots: fourHourly, snapHoldMs: 12 * HOUR, held: all }), [{ from: D + hold, to: D + 12 * HOUR, provider: false }]);
  assert.ok(netGapsBy([{ from: D, to: D + 12 * HOUR }], hold, { snapshots: fourHourly, held: all }).some(g => g.provider), 'held for the file\'s hold, the same snapshots leave stripes');
  // A hole no longer than the hold is none.
  assert.deepEqual(netGapsBy([{ from: D, to: D + hold }], hold, { snapshots: null, held: all }), []);
});

test('the leading side: the bar\'s sign with live labels, each group\'s own side with fixed groups', () => {
  const bar = (value: number, a: number | null, b: number | null) => ({ value, pos: { own: a, open: 1, net: 0 }, neg: { own: b, open: 1, net: 0 } });
  assert.deepEqual(netLean(bar(-0.3, -0.2, 0.3), true), { live: true, lead: -1 });
  assert.deepEqual(netLean(bar(0.2, 0.2, -0.2), true), { live: true, lead: 1 });
  assert.deepEqual(netLean(bar(0.005, 0, 0), true), { live: true, lead: 0 });
  // A positive bar with both groups net short: the profitable group less so.
  assert.deepEqual(netLean(bar(0.06, -0.3, -0.5), false), { live: false, pos: -1, neg: -1, further: 'neg' });
  assert.deepEqual(netLean(bar(0.1, 0.4, 0.1), false), { live: false, pos: 1, neg: 1, further: 'pos' });
  assert.deepEqual(netLean(bar(0.1, 0.2, -0.1), false), { live: false, pos: 1, neg: -1, further: 'even' });
  assert.deepEqual(netLean(bar(0, -0.3, -0.305), false), { live: false, pos: -1, neg: -1, further: 'even' });
  assert.equal(netLean(bar(0, null, -0.3), false), null);
});
