// The heatmap's cell details (heatmap/rest-card.ts; Karl, 2026-12-10): the history of the cell's price on one scale for both sides, the
// exchanges as shares on a 0-100 % track, the coverage count, the answer kept for one cell only, and the setting that opens it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { historyBars, peakCaption, peakOf, reachText, rowHistory, shareText, spansDays, tickLabels, venueShares, SHARE_FLOOR, type RowHistory } from '../src/app/heatmap/rest-card.ts';
import { CellSlot, cellKey, cellReach, reachInCell, type ColumnStore, type Reach } from '../src/app/cell-sources.ts';
import { KEEP_ALWAYS } from '../src/shared/recorder.ts';

const history = (bid: number[], ask: number[]): RowHistory => ({ t0: 0, t1: bid.length * 100, bid: Float64Array.from(bid), ask: Float64Array.from(ask) });

test('the heat card reads one price across the picture', () => {
  // 4 columns, 2 rows, [bid, ask] a cell.
  const g = { w: 4, h: 2, data: [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 3, 0, 0, 8, 0, 4], bounds: { t0: 0, t1: 400 } };
  const r = rowHistory(g, 1, 0, 400, 2, 10)!;
  assert.deepEqual([...r.bid], [20, 0]); assert.deepEqual([...r.ask], [0, 60]);
  assert.deepEqual(peakOf(r), { t: 300, usd: 60, side: 'ask' });
  assert.equal(peakOf(rowHistory(g, 0, 0, 400, 4, 1)!), null);
  assert.equal(rowHistory(g, 2, 0, 400, 4, 1), null); assert.equal(rowHistory(g, 1, 500, 600, 4, 1), null);
});

test('the most a price held names its side, and neither where both held as much then', () => {
  assert.equal(peakOf(history([5, 9, 2], [1, 3, 4]))!.side, 'bid');
  assert.deepEqual(peakOf(history([5, 7, 2], [1, 7, 4])), { t: 150, usd: 7, side: null });
});

test('bids above and asks below one zero line, on one scale for both: no bar ever runs past its half (the stacked bars did)', () => {
  // The old drawing stacked the ask on the bid against the larger of the two alone: where both were near their largest, twice the box.
  const both = history([10, 9, 3], [8, 10, 1]), bars = historyBars(both, 25);
  assert.equal(bars.scale, 10);
  assert.deepEqual([...bars.up], [25, 22.5, 7.5]); assert.deepEqual([...bars.down], [20, 25, 2.5]);
  // A bid and an ask of the same size stand as tall.
  assert.equal(historyBars(history([6], [6]), 20).up[0], historyBars(history([6], [6]), 20).down[0]);
  let seed = 7;
  const rand = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let round = 0; round < 200; round++) {
    const n = 1 + Math.floor(rand() * 60), bid = Array.from({ length: n }, () => rand() < 0.3 ? 0 : rand() * 1e7), ask = Array.from({ length: n }, () => rand() < 0.3 ? 0 : rand() * 1e7);
    const half = 5 + rand() * 40, b = historyBars(history(bid, ask), half);
    for (let i = 0; i < n; i++) { assert.ok(b.up[i]! <= half + 1e-9 && b.up[i]! >= 0); assert.ok(b.down[i]! <= half + 1e-9 && b.down[i]! >= 0); }
    if (b.scale > 0) assert.ok(Math.max(...b.up, ...b.down) > half - 1e-9, 'the largest of either side fills its half');
  }
  assert.deepEqual([...historyBars(history([0, 0], [0, 0]), 20).up], [0, 0], 'nothing held: no bars');
});

test('the exchanges are shares of the side, on a track of 0 to 100 %, four named and the rest together, a venue under 1 % always with the rest', () => {
  const ids = [5, 9, 1, 7, 3, 2].map((usd, i) => ({ id: `v${i}`, bid: usd, ask: 0 }));
  const rows = venueShares(ids, 'bid');
  assert.deepEqual(rows.map(x => [x.id, x.n]), [['v1', 1], ['v3', 1], ['v0', 1], ['v4', 1], [null, 2]]);
  assert.ok(Math.abs(rows.reduce((s, r) => s + r.share, 0) - 1) < 1e-12, 'the shares add up to the whole side');
  assert.equal(rows[0]!.share, 9 / 27, 'a share of the side, not of the largest venue (the bars were scaled to the largest)');
  for (const r of rows) assert.ok(r.share > 0 && r.share <= 1);
  assert.equal(venueShares(ids.slice(0, 5), 'bid').length, 5, 'one more than the most is named, not "1 other"');
  assert.deepEqual(venueShares(ids, 'ask'), []);
  // A venue under 1 % is never named, even among the four largest, and is the only one in "1 other" only when it is.
  const thin = [{ id: 'big', bid: 990, ask: 0 }, { id: 'tiny', bid: 5, ask: 0 }, { id: 'tinier', bid: 4, ask: 0 }];
  assert.deepEqual(venueShares(thin, 'bid').map(x => [x.id, x.n]), [['big', 1], [null, 2]]);
  assert.deepEqual(venueShares([{ id: 'big', bid: 999, ask: 0 }, { id: 'tiny', bid: 1, ask: 0 }], 'bid').map(x => x.id), ['big', null]);
  assert.ok(venueShares(thin, 'bid').slice(0, -1).every(x => x.share >= SHARE_FLOOR));
  assert.equal(shareText(0.004), '<1%'); assert.equal(shareText(0.006), '1%'); assert.equal(shareText(0.42), '42%'); assert.equal(shareText(1), '100%');
});

test('the history\'s labels: the pointer\'s always, an end\'s only where it stays clear of it', () => {
  const w = { start: 30, pointer: 30, end: 30 };
  assert.deepEqual(tickLabels(0, 250, 125, w), { start: true, end: true, pointerX: 125 });
  assert.deepEqual(tickLabels(0, 250, 20, w), { start: false, end: true, pointerX: 20 });
  assert.deepEqual(tickLabels(0, 250, 249, w), { start: true, end: false, pointerX: 235 }, 'the pointer\'s label kept inside the chart');
  assert.equal(spansDays(Date.UTC(2026, 11, 10, 10), Date.UTC(2026, 11, 10, 11)), false);
  assert.equal(spansDays(Date.UTC(2026, 11, 8, 10), Date.UTC(2026, 11, 10, 11)), true);
});

test('the peak\'s caption names its side, its amount set apart to be drawn in that side\'s colour', () => {
  assert.deepEqual(peakCaption('ask', '≈380 BTC', '13:24'), { before: 'Most: ', amount: '≈380 BTC', after: ' of asks at 13:24' });
  assert.deepEqual(peakCaption('bid', '≈380 BTC', '13:24'), { before: 'Most: ', amount: '≈380 BTC', after: ' of bids at 13:24' });
  assert.deepEqual(peakCaption(null, '≈5 BTC', '09:00'), { before: 'Most: ', amount: '≈5 BTC', after: ' at 09:00' });
});

/** One instrument's columns: each `[t, bins...]`, bins of step 10 with 1 USD on the bid. */
const store = (columns: [number, ...number[]][]): ColumnStore => {
  const bins = columns.flatMap(([, ...b]) => b);
  return { step: 10, times: Float64Array.from(columns.map(c => c[0])), counts: Uint32Array.from(columns.map(c => c.length - 1)), bins: Int32Array.from(bins), bid: new Float32Array(bins.length).fill(1), ask: new Float32Array(bins.length) };
};

test('how many markets\' books reached a band: by each column\'s span of bins, the columns the shares read, a range where they differ', () => {
  const a = store([[0, 1, 2, 3, 4, 5], [60_000, 3, 4]]), b = store([[0, 4, 9], [60_000, 1, 2]]);
  const reach = (s: ColumnStore, t0: number, t1: number, p0: number, p1: number, cutoff = Infinity, cut = true): Map<number, Reach> => { const m = new Map<number, Reach>(); reachInCell(s, 60_000, t0, t1, p0, p1, cutoff, cut, m); return m; };
  // A band at 70-80 (bin 7) lies inside b's first column (bins 4 to 9) though nothing rests there: its book reached it. a's ends at bin 5.
  assert.deepEqual([...reach(a, 0, 60_000, 70, 80)], [[0, 'not']]);
  assert.deepEqual([...reach(b, 0, 60_000, 70, 80)], [[0, 'reached']]);
  assert.deepEqual(cellReach([reach(a, 0, 60_000, 70, 80), reach(b, 0, 60_000, 70, 80)], 2), { lo: 1, hi: 1, of: 2, atLeast: false });
  // Over both columns: bin 4 was reached by both markets in the first, by one in the second.
  assert.deepEqual(cellReach([reach(a, 0, 120_000, 40, 50), reach(b, 0, 120_000, 40, 50)], 2), { lo: 1, hi: 2, of: 2, atLeast: false });
  assert.equal(reachText({ lo: 1, hi: 2, of: 2, atLeast: false }), 'Depth reached here on 1–2 of 2 markets');
  assert.equal(reachText({ lo: 3, hi: 3, of: 3, atLeast: false }), 'Depth reached here on 3 of 3 markets');
  assert.equal(reachText({ lo: 1, hi: 1, of: 1, atLeast: false }), 'Depth reached here on 1 of 1 market');
  assert.equal(reachText(null), '');
  // The live minute is read from the live column, not from a recorded one at or after the cutoff (as `shareInCell` reads them).
  assert.deepEqual([...reach(a, 0, 120_000, 20, 30, 60_000)], [[0, 'reached']]);
  // A recorded column that may have lost its far bins (`KEEP_ALWAYS` or more) does not say a band beyond them was not reached; a live one does.
  const wide = store([[0, ...Array.from({ length: KEEP_ALWAYS }, (_, i) => i)]]), far = KEEP_ALWAYS * 10 + 50;
  assert.deepEqual([...reach(wide, 0, 60_000, far, far + 10)], [[0, 'unknown']]);
  assert.deepEqual([...reach(wide, 0, 60_000, far, far + 10, Infinity, false)], [[0, 'not']]);
  assert.deepEqual(cellReach([reach(wide, 0, 60_000, far, far + 10), reach(b, 0, 60_000, 70, 80)], 2), { lo: 1, hi: 1, of: 2, atLeast: true });
  assert.equal(reachText({ lo: 1, hi: 1, of: 2, atLeast: true }), 'Depth reached here on at least 1 of 2 markets');
  // A market with no column at a moment others have one is not known either; none recorded at all says nothing.
  assert.equal(cellReach([reach(a, 0, 60_000, 20, 30), new Map()], 2)!.atLeast, true);
  assert.equal(cellReach([new Map(), new Map()], 2), null);
});

test('the cell asked about is its markets, its recorded column and its band: a picture drawn again along in time asks about the same one', () => {
  const k = (ids: string[], t: number, until = Infinity) => cellKey(ids, t, 60_000, 100, 102, until);
  assert.equal(k(['b', 'a'], 120_000 + 5)!.key, k(['a', 'b'], 179_999)!.key, 'the markets by name in any order, any moment of the column');
  assert.notEqual(k(['a', 'b'], 120_000)!.key, k(['a', 'c'], 120_000)!.key, 'as many markets, but others: another cell (the count alone kept them apart)');
  assert.notEqual(k(['a', 'b'], 120_000)!.key, k(['a', 'b', 'c'], 120_000)!.key);
  assert.notEqual(k(['a'], 120_000)!.key, k(['a'], 180_000)!.key);
  assert.notEqual(cellKey(['a'], 0, 60_000, 100, 102)!.key, cellKey(['a'], 0, 60_000, 102, 104)!.key);
  assert.deepEqual(k(['a'], 120_000)!, { key: k(['a'], 120_000)!.key, t0: 120_000, t1: 180_000, p0: 100, p1: 102 });
  // A replay's moment cuts the column, and a column wholly after it has nothing to ask.
  assert.equal(k(['a'], 130_000, 150_000)!.t1, 150_000);
  assert.equal(k(['a'], 190_000, 150_000), null);
});

test('an answer is read only for the cell it was asked for: a reply for another cell is never drawn', async () => {
  const slot = new CellSlot<string>(), asked: string[] = [], resolvers = new Map<string, (v: string) => void>();
  let done = 0;
  const ask = (key: string) => () => { asked.push(key); return new Promise<string>(resolve => resolvers.set(key, resolve)); };
  const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(slot.read('A', 1, ask('A'), () => done++), null);
  assert.equal(slot.read('B', 1, ask('B'), () => done++), null, 'another cell before A answered');
  resolvers.get('A')!('answer for A'); await tick();
  assert.equal(slot.read('B', 1, ask('B'), () => done++), null, 'A\'s answer is not B\'s');
  assert.equal(done, 0, 'a reply no longer wanted is dropped');
  resolvers.get('B')!('answer for B'); await tick();
  assert.equal(slot.read('B', 1, ask('B'), () => done++), 'answer for B');
  assert.deepEqual(asked, ['A', 'B'], 'each cell asked once');
  // A new picture asks again, and the same cell's answer stands meanwhile (the figures do not blink).
  assert.equal(slot.read('B', 2, ask('B'), () => done++), 'answer for B');
  assert.deepEqual(asked, ['A', 'B', 'B']);
  assert.equal(slot.read('A', 2, ask('A'), () => done++), null, 'a held answer of another cell is never read');
  slot.clear(); assert.equal(slot.read('B', 2, ask('B'), () => done++), null);
});
