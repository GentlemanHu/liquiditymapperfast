import test from 'node:test';
import assert from 'node:assert/strict';
import { REF_PCT, heatGrid, heatReading, heatStrengths, liqLegendBackground, medianAndTop, ofLongs, contrastLut, type HeatInput } from '../src/app/liq-heat.ts';
import { cumulate } from '../src/app/liq-rows.ts';
import type { LiqRow } from '../src/app/liq-rows.ts';

/** The service's buckets (history.rs): 1/32 % to 5 %, then 5/16 % to 25 %. */
const EDGES = [...Array.from({ length: 160 }, (_, i) => (i + 1) / 32), ...Array.from({ length: 64 }, (_, i) => 5 + (i + 1) * 5 / 16)];
const H = 3_600_000;
/** A row at `asOf` with `long[i]` / `short[i]` dollars in bucket i. */
function row(asOf: number, at: Record<number, [number, number]>, mark = 100_000): LiqRow {
  const long = new Float64Array(EDGES.length), short = new Float64Array(EDGES.length);
  for (const [i, [l, s]] of Object.entries(at)) { long[Number(i)] = l; short[Number(i)] = s; }
  return cumulate({ asOf, createdAt: asOf, fetchedAt: asOf + 300_000, mark }, { long, short }, EDGES);
}
const input = (rows: LiqRow[], o: Partial<HeatInput> = {}): HeatInput =>
  ({ rows, edges: EDGES, capMs: 90 * 60_000, t0: 0, t1: 4 * H, p0: 90_000, p1: 110_000, cols: 40, cells: 400, now: 10 * H, ...o });
const sum = (a: Float32Array): number => a.reduce((s, v) => s + v, 0);

test('a bucket\'s dollars are kept whatever the cells: spread over its span, shaded per reference width', () => {
  // $1M in the first long bucket (0 to 1/32 % below $100,000: $99,968.75 to $100,000), the price 20,000 over 400 cells: 50 a cell.
  const g = heatGrid(input([row(0, { 0: [1e6, 0] })], { t1: H, cols: 1 }));
  const perRef = (REF_PCT / 100) * 100_000 / 50;
  assert.ok(Math.abs(sum(g.long) / perRef - 1e6) < 1, 'the mass is kept');
  assert.equal(sum(g.short), 0, 'nothing above the mark');
  // The bucket spans 31.25 of price, within cell 200 (99,950 to 100,000): its density there is the whole bucket over a 50-wide cell.
  assert.ok(Math.abs(g.long[200]! - 1e6 * perRef) < 1);
  // Zoomed in on the bucket, a cell narrower than it reads the bucket's own density: its dollars per reference width.
  const z = heatGrid(input([row(0, { 0: [1e6, 0] })], { t1: H, cols: 1, p0: 99_960, p1: 100_010, cells: 50 }));
  const inside = [...z.long].filter(v => v > 0);
  assert.ok(inside.filter(v => Math.abs(v - 1e6) < 1).length >= 30 && inside.every(v => v < 1e6 + 1), 'the fine bucket is $1M per reference width in every cell wholly inside it, less in the two it ends in');
  // An outer bucket ten times wider with the same dollars reads a tenth as dense.
  const far = heatGrid(input([row(0, { 170: [1e6, 0] })], { t1: H, cols: 1, p0: 90_000, p1: 100_000, cells: 10_000 }));
  const peak = Math.max(...far.long);
  assert.ok(Math.abs(peak - 1e5) < 1, `outer bucket density ${peak}`);
});

test('each row stands from its asOf to the next, at most the cap; a gap is blank; the newest stands to now', () => {
  const rows = [row(0, { 0: [1e6, 0] }), row(H, { 0: [2e6, 0] }), row(3 * H, { 0: [3e6, 0] })];
  const g = heatGrid(input(rows, { t1: 4 * H, cols: 8, now: 4 * H }));
  const at = (c: number): number => g.long[c * g.cells + 200]!;
  // Columns of half an hour: the first row in 0 and 1, the second in 2 and 3 (to 2.5 h: the cap is 90 min), nothing at 2.5 to 3 h.
  assert.ok(at(0) > 0 && at(1) === at(0));
  assert.ok(Math.abs(at(2) / at(0) - 2) < 1e-6 && at(3) === at(2), 'the second row');
  assert.equal(g.cover[5], 0, 'the gap past the cap is blank');
  assert.equal(at(5), 0);
  assert.ok(Math.abs(at(6) / at(0) - 3) < 1e-6 && at(7) === at(6), 'the newest stands to now');
  assert.equal(g.heldFrom, 3 * H);
  assert.equal(g.rows[g.rowAt[2]!]!.asOf, H, 'the pointer reads the row that stood there');
  // Nothing past now, and nothing before a closed stretch's end.
  const early = heatGrid(input(rows, { t1: 4 * H, cols: 8, now: 3.5 * H }));
  assert.equal(early.cover[7], 0, 'nothing after now');
  const closed = heatGrid(input(rows, { t1: 4 * H, cols: 8, now: 4 * H, closedBefore: 2 * H }));
  assert.equal(closed.cover[0], 0, 'nothing where the visitor may not read');
  assert.equal(closed.cover[3], 0);
  assert.ok(closed.cover[6]! > 0);
});

test('a column wider than the rows holds their time-weighted mean', () => {
  const rows = [row(0, { 0: [1e6, 0] }), row(H / 2, { 0: [3e6, 0] }), row(H, {})];
  const g = heatGrid(input(rows, { t1: H, cols: 1, now: H }));
  const one = heatGrid(input([row(0, { 0: [1e6, 0] })], { t1: H, cols: 1, now: H }));
  assert.ok(Math.abs(g.long[200]! / one.long[200]! - 2) < 1e-6, 'half at $1M and half at $3M reads $2M');
});

test('sides are split at each row\'s own mark and never blended', () => {
  // Shorts above $101,000 at one mark, longs below $99,000: each on its side, the stronger one where both fall in a cell.
  const g = heatGrid(input([row(0, { 31: [2e6, 0], 32: [0, 1e6] })], { t1: H, cols: 1 }));
  const { side, alpha } = heatStrengths(g, 'balanced', input([], { t1: H, cols: 1 }));
  const yLong = Math.floor((110_000 - 99_010) / 50), yShort = Math.floor((110_000 - 101_000) / 50);
  assert.equal(side[yLong], 1); assert.equal(side[yShort - 1], 2);
  assert.ok(alpha[yLong]! > alpha[yShort - 1]!, 'the larger side is stronger');
  // Two rows with marks apart: each draws from its own mark.
  const moved = heatGrid(input([row(0, { 0: [1e6, 0] }, 100_000), row(H, { 0: [1e6, 0] }, 105_000)], { t1: 2 * H, cols: 2, now: 2 * H }));
  assert.ok(moved.long[200]! > 0 && moved.long[moved.cells + 100]! > 0 && moved.long[moved.cells + 200]! === 0);
});

test('the median and the top come from the log histogram within a bin', () => {
  const a = new Float32Array([0, 1e3, 1e4, 1e5, 1e6, 1e7]);
  const { med, top } = medianAndTop(a);
  assert.equal(top, 1e7);
  assert.ok(Math.abs(Math.log10(med) - 5) < 0.01, `the upper median of five values is 1e5, read ${med}`);
  assert.deepEqual(medianAndTop(new Float32Array(3)), { med: 0, top: 0 });
});

test('Balanced, Steps and Local: nothing under the floor, the strongest cell strongest, Local against its neighbours', () => {
  // One snapshot: ordinary $100K buckets from 1 % to 3 % below the mark, one $3M wall at 2 %, and a lone $200K bucket at 4 %.
  const at: Record<number, [number, number]> = {};
  for (let i = 32; i < 96; i++) at[i] = [1e5, 0];
  at[64] = [3e6, 0]; at[128] = [2e5, 0];
  const rows = [row(0, at)], inp = input(rows, { t1: H, cols: 1, p0: 95_000, p1: 100_000, cells: 160 });
  const g = heatGrid(inp), cell = (p: number): number => Math.floor((100_000 - p) / (5_000 / 160));
  for (const shading of ['balanced', 'steps', 'local'] as const) {
    const { alpha, med } = heatStrengths(g, shading, inp);
    assert.ok(med > 0);
    const wall = alpha[cell(98_000 - 15)]!, ordinary = alpha[cell(98_500)]!;
    assert.ok(wall > ordinary && wall >= 0.6, `${shading}: the wall stands out (${wall} against ${ordinary})`);
    assert.equal(alpha[cell(99_500)], 0, `${shading}: no dollars, no colour`);
  }
  // Local: the lone $200K bucket, twice an ordinary one but far from the others, is measured against the median in view, not its neighbours.
  const local = heatStrengths(g, 'local', inp).alpha, steps = heatStrengths(g, 'steps', inp).alpha;
  assert.ok(local[cell(96_000 - 15)]! > 0 && steps[cell(96_000 - 15)]! > 0);
});

test('the pointer reads the row standing there, its bucket, the dollars to the mark and the other side as far', () => {
  const rows = [row(0, { 0: [1e6, 5e5], 1: [2e6, 0] })];
  const g = heatGrid(input(rows, { t1: H, cols: 4 }));
  const r = heatReading(g, EDGES, H / 2, 100_000 * (1 - 0.045 / 100))!;
  assert.equal(r.side, 'long');
  assert.equal(r.bucket, 2e6);
  assert.equal(r.toMark, 3e6);
  assert.equal(r.other, 5e5, 'shorts within as far above the mark');
  assert.ok(Math.abs(r.pct + 0.045) < 1e-9);
  assert.equal(heatReading(g, EDGES, 2 * H, 99_990), null, 'outside the window');
  assert.equal(heatReading(g, EDGES, H / 2, 50_000), null, 'past the last bucket');
});

test('the deck\'s key: longs at the left in the falling colour, shorts at the right in the rising one, whatever the kind', () => {
  // What closes a long sells, its take profit too (above the price): take profits alone move the sides, not their colours.
  const p = { candleUp: '#0a0', candleDown: '#a00' };
  assert.equal(liqLegendBackground(p), 'linear-gradient(to right, #a00, transparent 50%, #0a0)');
});

test('a reading names the longs below the mark, and with take profits alone above it', () => {
  assert.equal(ofLongs('long', false), true, 'liquidations and stops: the longs\' below');
  assert.equal(ofLongs('short', false), false);
  assert.equal(ofLongs('long', true), false, 'take profits alone: below the mark stand the shorts\' (buys)');
  assert.equal(ofLongs('short', true), true, 'and above it the longs\' (sells)');
});

test('Contrast bends the layer: the middle draws as it is, right brings small levels up, left leaves the largest, the strongest kept', () => {
  const mid = contrastLut(50), right = contrastLut(100), left = contrastLut(-100), top = Math.round(0.88 * 255);
  for (let k = 0; k < 256; k++) assert.equal(mid[k], k, 'the middle changes nothing');
  assert.ok(right[40]! > 40 && left[40]! < 40, 'a faint cell');
  assert.equal(left[40], 0, 'gone at the far left');
  for (const lut of [mid, right, left]) { assert.equal(lut[0], 0); assert.ok(Math.abs(lut[top]! - top) <= 1, 'the strongest stays'); }
  for (let k = 1; k < 256; k++) assert.ok(right[k]! >= right[k - 1]! && left[k]! >= left[k - 1]!, 'never out of order');
});
