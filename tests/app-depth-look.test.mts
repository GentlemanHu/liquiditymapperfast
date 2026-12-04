import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bandUnder, litWeights, rowBand, type BandsAt, type LitBand } from '../src/app/panes/depth-look.ts';
import { depthHeads, depthTableRows, tableText } from '../src/app/panes/lower-panes.ts';

// One column, three bands, a pixel a unit: the asks' bands reach 10, 20 and 30 px above the price line at 100, the bids' 10, 25 and 40 below.
const at: BandsAt = { k: 3, top: 2, ask: [10, 20, 30], bid: [10, 25, 40], mid: 100, yOf: v => v };
const pick = (y: number, keep: LitBand | null = null, margin = 3) => bandUnder(at, 0, y, keep, margin);

test('the band under the pointer: the innermost band whose edge is past the pointer, on its side of the price line; none past the widest', () => {
  assert.deepEqual([pick(95), pick(85), pick(75), pick(65)], [{ side: 'up', j: 0 }, { side: 'up', j: 1 }, { side: 'up', j: 2 }, null]);
  assert.deepEqual([pick(105), pick(120), pick(139), pick(150)], [{ side: 'down', j: 0 }, { side: 'down', j: 1 }, { side: 'down', j: 2 }, null]);
  assert.equal(bandUnder(at, -1, 95, null, 3), null, 'no column, no band');
});

test('a lit band holds while the pointer stays within the margin of its edges, lets go past it, and never across the price line', () => {
  const one: LitBand = { side: 'up', j: 1 };
  // Its strip is 10..20 px above the price line: held from 7 to 23 (3 px either side), the next band picked past that.
  assert.deepEqual([pick(100 - 21.5, one), pick(100 - 8, one), pick(100 - 24, one)], [one, one, { side: 'up', j: 2 }]);
  // The innermost band on the asks' side: crossing the price line by a pixel lights the bids' instead (it held there before, review 2026-11-22).
  const inner: LitBand = { side: 'up', j: 0 };
  assert.deepEqual([pick(99, inner), pick(101, inner)], [inner, { side: 'down', j: 0 }]);
  // A band of no thickness (two bands at the same height) is never held: the pointer picks afresh.
  const flat: BandsAt = { ...at, ask: [10, 10, 30] };
  assert.deepEqual(bandUnder(flat, 0, 100 - 9, { side: 'up', j: 1 }, 3), { side: 'up', j: 0 });
  // A band beyond the bands shown (the band count fell) is not held.
  assert.deepEqual(pick(95, { side: 'up', j: 5 }), { side: 'up', j: 0 });
});

test('how much each band lights up: the band 1, its neighbours 0.45 and 0.18, the same bands across the price at half, nothing with none lit', () => {
  const close = (a: Float32Array, b: number[]) => assert.deepEqual([...a].map(v => Math.round(v * 1000) / 1000), b);
  const w = litWeights(4, { side: 'up', j: 2 });
  close(w.up, [0.18, 0.45, 1, 0.45, 0.18]);
  close(w.down, [0.09, 0.225, 0.5, 0.225, 0.09]);
  const d = litWeights(2, { side: 'down', j: 0 });
  close(d.down, [1, 0.45, 0.18]);
  close(d.up, [0.5, 0.225, 0.09]);
  const none = litWeights(3, null);
  close(none.up, [0, 0, 0, 0]); close(none.down, [0, 0, 0, 0]);
});

test('a row of the table lights its band as the pointer over that band would: a side\'s cell its own side, the name, Δ and × the side with more in it; none past the bands drawn', () => {
  const cell = (row: number, col: number) => ({ row, col });
  // The table's columns: the band, the side below the price (the book's bids, the levels' longs), the side above (asks, shorts), Δ and ×.
  const p = { bid: '#00aa00', ask: '#aa0000', text: '#111111', muted: '#777777' };
  const [cells] = depthTableRows([{ r: 0.05, bid: 5, ask: 9 }], p);
  assert.deepEqual(cells!.slice(0, 3).map(c => c.text), ['±5%', tableText(5), tableText(9)]);
  assert.deepEqual([depthHeads(null), depthHeads('liq')], [['Bid', 'Ask'], ['Longs', 'Shorts']]);
  assert.deepEqual(rowBand(cell(1, 1), { bid: 5, ask: 9 }, 2), { side: 'down', j: 1 }, 'the cell of the side below the price lights that side');
  assert.deepEqual(rowBand(cell(1, 2), { bid: 9, ask: 5 }, 2), { side: 'up', j: 1 }, 'the cell of the side above lights that side');
  for (const col of [0, 3, 4]) {
    assert.deepEqual(rowBand(cell(2, col), { bid: 5, ask: 9 }, 2), { side: 'up', j: 2 }, `column ${col}: the side with more in it`);
    assert.deepEqual(rowBand(cell(2, col), { bid: 9, ask: 5 }, 2), { side: 'down', j: 2 });
  }
  assert.deepEqual(rowBand(cell(0, 0), { bid: 4, ask: 4 }, 2), { side: 'down', j: 0 }, 'even: below');
  assert.deepEqual(rowBand(cell(0, 3), { bid: NaN, ask: NaN }, 2), { side: 'down', j: 0 }, 'not read: below');
  assert.deepEqual(rowBand(cell(0, 4), undefined, 2), { side: 'down', j: 0 });
  assert.equal(rowBand(null, { bid: 1, ask: 2 }, 2), null, 'no row under the pointer');
  assert.equal(rowBand(cell(3, 1), { bid: 1, ask: 2 }, 2), null, 'a band past the one brought forward is not drawn');
  assert.equal(rowBand(cell(-1, 1), undefined, 2), null);
});

test('a row lights its band by the chart\'s own path: the one lit band, painted by the same painter and shaded on the map by the same zone, from the column the table reads', () => {
  const src = fs.readFileSync('src/app/panes/lower-panes.ts', 'utf8').replace(/\r\n/g, '\n');
  // The row under the pointer or tapped (the table's cell, where the table is on), else the pointer over the plot: the same `lit`, which the painter
  // and the zone read. A mouse over the plot lights no row (`PaneTable.owns`), so the row goes first only ahead of a finger's pinned reading.
  assert.match(src, /const cell = settings\.table \? this\.#table\.pointed : null, fromRow = cell \? rowBand\(cell, rows\[cell\.row\], top\) : null;\n\s+const lit = this\.#lit = fromRow \?\? \(overPlot \? bandUnder\([^\n]*\) : null\);\n\s+const litCol = !fromRow \? under : liq \? \(pointed && hv!\.t < until \? under : lastX\) : live \? nowX : readX;\n\s+if \(lit\) this\.#litPainter\.paint\(/);
  assert.equal(src.match(/bandUnder\(/g)?.length, 1, 'one place picks the band');
  // The zone's moment is the column read: the pointer's, or for a row the column holding what the table reads, the pin's (the levels: short of
  // now) or, with no pin or one past the newest (a tap in the empty strip the table stands in), the levels' newest snapshot's, the books now
  // (`live`) or the newest column the book reads (`readX`, none in a gap).
  assert.match(src, /m0 = colT\(litCol\), m1 = colT\(litCol \+ 1\);/);
  assert.match(src, /liqHeld\.rowAt\[litCol\]/);
  assert.match(src, /mids\?\.\[litCol\] \?\? NaN/);
  assert.ok(!/colT\(under\)|rowAt\[under\]|mids\?\.\[under\]/.test(src), 'nothing of the zone reads the pointer\'s column alone');
  // The table's figures are read before the band is chosen (the row's two sides pick the side for its name, Δ and ×).
  assert.ok(src.indexOf('let rows: { r: number; bid: number; ask: number }[]') < src.indexOf('const lit = this.#lit = '));
  // A finger's tap holds the row lit and leaves a pinned reading (and the pointer it set) as it was; the row goes when a pin is set, scrubbed or let
  // go of, and when the pane is no longer drawn.
  assert.match(src, /defer: fn => this\.deferOverlay\(fn\), holdTap: true \}, row => this\.#clickRow\(row\)\);/);
  assert.match(src, /protected override claimTap\(p: Pt\): boolean \{ return this\.#table\.tap\(p\); \}\n[^\n]*\n\s+protected override pinChanged\(\): void \{ this\.#table\.release\(\); \}/);
  assert.match(src, /this\.#pinned = p; this\.pinChanged\(\);/);
  assert.match(src, /this\.#pinned = null; this\.pointer = null; this\.pinChanged\(\);/);
  assert.ok(!/unpinPoint\(\);\n\s+return true;/.test(src), 'a row tap unpins nothing');
  assert.match(src, /this\.#table\.clear\(\); this\.#table\.release\(\);/);
});
