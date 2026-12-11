import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GAP_COLUMNS, HEAT_LIT, SCORE_SENTINEL, WALLS_SAMPLES,
  apartScores, decombColumn, gapGeometry, gapSpan, hasCombBins, mergeScores, pickGapColumns, readHeatLit, readHeatScale, sumPairs, wallsScores,
} from '../src/app/heatmap/scales.ts';
import { colourWindow } from '../src/app/heatmap/window.ts';
import { gridInCoins } from '../src/app/heatmap/coins.ts';
import { buildLut, stopsFor } from '../src/app/heatmap/ramp.ts';
import { cellColours } from '../src/app/heatmap/canvas.ts';
import { depthBandsByStore, pixelMids, type DepthStore } from '../src/app/depth-series.ts';
import { readSettings } from '../src/app/store.ts';
import { bucketWidth } from '../src/shared/merge.ts';

test('decombColumn keeps dollars exactly, leaves near bins untouched, and spreads far bins across their exact bucket', () => {
  const step = 20, mid = 100_000;
  // Near touch (width <= step): 4999 (99,980), 5001 (100,020).
  // 10% away (dist = 10,000 -> target = 40 -> bucketWidth = 40 = 2 * step): 5500 (110,000) -> [5500, 5501].
  // 20% away (dist = 20,060 -> target = 80.24 -> bucketWidth = 160 = 8 * step): 6003 (120,060) -> [6000..6007].
  assert.equal(bucketWidth(20, step) <= step, true);
  assert.equal(bucketWidth(10_000, step), 40);
  assert.equal(bucketWidth(20_060, step), 160);

  const bins = Int32Array.of(4999, 5001, 5500, 6003);
  const bid = Float32Array.of(1_200, 0, 400, 80);
  const ask = Float32Array.of(0, 1_500, 600, 800);
  assert.equal(hasCombBins(bins, step, mid), true);
  assert.equal(hasCombBins(Int32Array.of(4999, 5001), step, mid), false);

  const out = decombColumn(bins, bid, ask, step, mid);
  // Strictly ascending bins.
  for (let i = 1; i < out.bins.length; i++) assert.ok(out.bins[i]! > out.bins[i - 1]!);

  // Exact dollar conservation.
  const sum = (a: ArrayLike<number>): number => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]!; return s; };
  assert.ok(Math.abs(sum(out.bid) - sum(bid)) < 1e-3);
  assert.ok(Math.abs(sum(out.ask) - sum(ask)) < 1e-3);

  const byBin = new Map<number, [number, number]>();
  for (let i = 0; i < out.bins.length; i++) byBin.set(out.bins[i]!, [out.bid[i]!, out.ask[i]!]);

  // Near bins untouched, no extra adjacent bins created.
  assert.deepEqual(byBin.get(4999), [1_200, 0]);
  assert.equal(byBin.has(4998), false);
  assert.deepEqual(byBin.get(5001), [0, 1_500]);
  assert.equal(byBin.has(5002), false);

  // 2-step bucket [5500, 5501].
  assert.deepEqual(byBin.get(5500), [200, 300]);
  assert.deepEqual(byBin.get(5501), [200, 300]);

  // 8-step bucket [6000..6007].
  for (let b = 6000; b <= 6007; b++) {
    assert.deepEqual(byBin.get(b), [10, 100], `bin ${b}`);
  }
  assert.equal(byBin.has(5999), false);
  assert.equal(byBin.has(6008), false);

  // Overlapping input bins in one bucket coalesce cleanly with exact total dollars.
  const overlap = decombColumn(Int32Array.of(5603, 5600), Float32Array.of(100, 300), Float32Array.of(200, 600), step, mid);
  assert.deepEqual([...overlap.bins], [5600, 5601, 5602, 5603]);
  for (let i = 0; i < 4; i++) {
    assert.equal(overlap.bid[i], 100);
    assert.equal(overlap.ask[i], 200);
  }
});

test('apartScores matches classic log-window position, mergeScores takes the larger, and empty cells stay sentinel', () => {
  const lo = 1_000, hi = 100_000;
  const v = Float32Array.of(0, 500, 1_000, 10_000, 100_000, 400_000);
  const s = apartScores(v, lo, hi);

  assert.equal(s[0], SCORE_SENTINEL);
  assert.ok(s[1]! < 0 && s[1]! > -1e8, 'value below lo keeps negative position for contrast shift');

  const lnLo = Math.log(Math.max(lo, 1)), lnHi = Math.log(Math.max(hi, lo * 1.0001 + 1));
  for (let i = 1; i < v.length; i++) {
    const expected = (Math.log(v[i]!) - lnLo) / Math.max(lnHi - lnLo, 1e-6);
    assert.ok(Math.abs(s[i]! - expected) < 1e-6, `cell ${i}`);
  }

  // Contrast shift matches colourWindow on classic shader.
  for (const contrast of [0, 50, 100, -50]) {
    const shift = 0.75 * (contrast - 50) / 50;
    const win = colourWindow({ lo, hi }, contrast, 1);
    const wLo = Math.log(Math.max(win.lo, 1)), wHi = Math.log(Math.max(win.hi, win.lo * 1.0001 + 1));
    for (const idx of [2, 3, 4, 5]) {
      const classicPos = (Math.log(v[idx]!) - wLo) / Math.max(wHi - wLo, 1e-6);
      assert.ok(Math.abs((s[idx]! + shift) - classicPos) < 1e-5, `contrast ${contrast}, idx ${idx}`);
    }
  }

  // Two groups: each cell takes the larger; empty cells stay sentinel; negative score beats sentinel.
  const sSpot = apartScores(Float32Array.of(0, 200, 5_000, 0, 50), 100, 10_000);
  const sPerp = apartScores(Float32Array.of(0, 1_000, 2_000, 50_000, 0), 5_000, 500_000);
  const merged = mergeScores(sSpot, sPerp);
  assert.equal(merged[0], SCORE_SENTINEL);
  assert.equal(merged[1], sSpot[1]);
  assert.equal(merged[2], sSpot[2]);
  assert.equal(merged[3], sPerp[3]);
  assert.equal(merged[4], sSpot[4]);
  assert.ok(merged[4]! < 0 && merged[4]! > -1e8);
});

test('wallsScores is deterministic, bounded in (0.02, 1), monotone in dollars, lights far share near lit, stays cool on quiet fields, and is invariant to coins conversion', () => {
  const w = 200, h = 200, B = { p0: 85_000, p1: 115_000 }, rowP = (B.p1 - B.p0) / h;
  const mids = new Float64Array(w).fill(100_000);
  const v = new Float32Array(w * h);

  // Build synthetic book: deep near touch (d <= 0.03), calm far background (1,000), and 8 far wall rows (5% of far cells) with distinct wall sizes.
  const wallRows = new Set([10, 20, 30, 40, 160, 170, 180, 190]);
  let wallIdx = 0;
  for (let y = 0; y < h; y++) {
    const price = B.p0 + (y + 0.5) * rowP, d = Math.abs(price - 100_000) / 100_000;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (d <= 0.03) v[i] = 50_000 / (1 + d / 0.005);
      else if (wallRows.has(y)) v[i] = 20_000 + (wallIdx++) * 100;
      else v[i] = 1_000;
    }
  }

  // Determinism.
  const r1 = wallsScores(v, w, h, B, mids, 0.01, null);
  const r2 = wallsScores(v, w, h, B, mids, 0.01, null);
  assert.deepEqual(r1.info, r2.info);
  assert.deepEqual(r1.s, r2.s);
  assert.ok(r1.info !== null && r1.info.m > 0 && r1.info.Hfar > r1.info.m);

  // Every drawn score lies strictly in (0.02, 1).
  let drawn = 0;
  for (let i = 0; i < r1.s.length; i++) {
    const sc = r1.s[i]!;
    if (sc === SCORE_SENTINEL) continue;
    drawn++;
    assert.ok(sc > 0.02 && sc < 1, `score out of bounds at ${i}: ${sc}`);
  }
  assert.ok(drawn > 0);

  // Monotone in cell dollars at fixed distance (along wall row y = 10, v strictly increases with x).
  for (let x = 1; x < w; x++) {
    const prev = r1.s[10 * w + x - 1]!, cur = r1.s[10 * w + x]!;
    assert.ok(cur >= prev, `not monotone at x=${x}: ${prev} -> ${cur}`);
  }

  // Share of far cells at >= 0.9 is close to `lit` (checked for 1% and 2%).
  const farOrangeShare = (res: Float32Array): number => {
    let farTotal = 0, farHot = 0;
    for (let y = 0; y < h; y++) {
      const d = Math.abs(B.p0 + (y + 0.5) * rowP - 100_000) / 100_000;
      if (!(d > 0.03)) continue;
      for (let x = 0; x < w; x++) {
        farTotal++;
        if (res[y * w + x]! >= 0.9 - 1e-6) farHot++;
      }
    }
    return farHot / farTotal;
  };
  const share1 = farOrangeShare(r1.s);
  assert.ok(Math.abs(share1 - 0.01) < 0.003, `expected ~0.01 far orange share, got ${share1}`);
  const rLit2 = wallsScores(v, w, h, B, mids, 0.02, null);
  const share2 = farOrangeShare(rLit2.s);
  assert.ok(Math.abs(share2 - 0.02) < 0.004, `expected ~0.02 far orange share, got ${share2}`);

  // Quiet field (no walls): nothing lights at >= 0.9.
  const quiet = new Float32Array(w * h);
  for (let i = 0; i < quiet.length; i++) quiet[i] = 1_000 + (i % 100);
  const rQuiet = wallsScores(quiet, w, h, B, mids, 0.01, null);
  assert.ok(rQuiet.info !== null);
  for (let i = 0; i < rQuiet.s.length; i++) {
    assert.ok(rQuiet.s[i]! < 0.9, `quiet field lit cell ${i}: ${rQuiet.s[i]}`);
  }

  // Same scores whether the grid is kept in dollars or later converted to coins (scores computed before gridInCoins).
  const interleaved = new Float32Array(w * h * 2);
  for (let i = 0; i < v.length; i++) { interleaved[i * 2] = v[i]! * 0.6; interleaved[i * 2 + 1] = v[i]! * 0.4; }
  const usdScores = wallsScores(sumPairs(interleaved), w, h, B, mids, 0.01, null);
  const coinCopy = interleaved.slice();
  const scoresBeforeCoins = wallsScores(sumPairs(coinCopy), w, h, B, mids, 0.01, null);
  gridInCoins(coinCopy, w, h, B.p0, B.p1);
  assert.notEqual(coinCopy[0], interleaved[0], 'gridInCoins converts the grid');
  assert.deepEqual(scoresBeforeCoins.s, usdScores.s);
  assert.deepEqual(scoresBeforeCoins.info, usdScores.info);
});

test('wallsScores with a box counts its lit share on screen: a wall in the off-screen margin no longer leaves the screen without orange', () => {
  const w = 280, h = 280, B = { p0: 79_000, p1: 121_000 }, rowP = (B.p1 - B.p0) / h, mids = new Float64Array(w).fill(100_000);
  // The view is the raster's inner 1 / 1.4 (as the pane asks for it); the margin's lowest rows hold one wide, strong wall.
  const box = { x0: 40, x1: 240, y0: 40, y1: 240 };
  const v = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const d = Math.abs(B.p0 + (y + 0.5) * rowP - 100_000) / 100_000;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (d <= 0.03) v[i] = 50_000 / (1 + d / 0.005);
      else if (y < 12) v[i] = 200_000;
      else if (y === 60 || y === 220) v[i] = 20_000 + x * 10;
      else v[i] = 1_000;
    }
  }
  const onScreenOrange = (s: Float32Array): number => {
    let n = 0;
    for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) if (s[y * w + x]! >= 0.9) n++;
    return n;
  };
  const whole = wallsScores(v, w, h, B, mids, 0.01, null), shown = wallsScores(v, w, h, B, mids, 0.01, null, box);
  assert.equal(onScreenOrange(whole.s), 0, 'counted over the whole raster, the margin wall takes the share');
  assert.ok(onScreenOrange(shown.s) > 0, 'counted on screen, the on-screen walls reach orange');
  assert.ok(shown.info!.Hfar < whole.info!.Hfar);
  assert.equal(shown.info!.m, whole.info!.m, 'the floor of the texture is the same sample');
  // The margin wall is stronger than any on-screen wall: it is still orange.
  assert.ok(shown.s[5 * w + 10]! >= 0.9);
  // A box holding the whole raster is the rule without one.
  assert.deepEqual(wallsScores(v, w, h, B, mids, 0.01, null, { x0: 0, x1: w, y0: 0, y1: h }).s, whole.s);
});

test('gap geometry: G = 0 on a wide view holding the price, and both the 10 % span floor and an off-raster price widen it', () => {
  // C = 100,000; 10% view span -> ±20% raster span is 14% of C -> [93,000, 107,000].
  const wideSpan = gapSpan(93_000, 107_000, 100_000);
  assert.equal(wideSpan.eLo, 93_000);
  assert.equal(wideSpan.eHi, 107_000);
  const gWide = gapGeometry(93_000, 107_000, 100, 100, new Float64Array(100).fill(100_000));
  assert.equal(gWide.G, 0);
  assert.equal(gWide.share, 0);
  assert.equal(gWide.n, 0);
  assert.equal(pickGapColumns(gWide.gapRows).length, 0);

  // Narrow raster [99,000, 101,000] around mid 100,000 widens to C ± 0.07*C = [93,000, 107,000].
  const narrow = gapSpan(99_000, 101_000, 100_000);
  assert.ok(Math.abs(narrow.eLo - 93_000) < 1e-6);
  assert.ok(Math.abs(narrow.eHi - 107_000) < 1e-6);
  const gNarrow = gapGeometry(99_000, 101_000, 100, 100, new Float64Array(100).fill(100_000));
  // rowP = 20, gap height per column = 12,000 / 20 = 600 rows, G = 60,000.
  assert.ok(Math.abs(gNarrow.G - 60_000) < 1e-6);
  const expectedShare = 60_000 / (10_000 + 60_000);
  assert.ok(Math.abs(gNarrow.share - expectedShare) < 1e-9);
  assert.equal(gNarrow.n, Math.round(WALLS_SAMPLES * expectedShare));

  // Price outside a wide raster widens only the side containing the price.
  const above = gapSpan(93_000, 107_000, 112_000);
  assert.equal(above.eLo, 93_000);
  assert.equal(above.eHi, 112_000);
  const below = gapSpan(93_000, 107_000, 88_000);
  assert.equal(below.eLo, 88_000);
  assert.equal(below.eHi, 107_000);

  // Weighted column picks are deterministic and never pick zero-gap columns.
  const mids = new Float64Array(10);
  mids.fill(100_000);
  mids[3] = 115_000;
  mids[7] = 85_000;
  const gSparse = gapGeometry(93_000, 107_000, 10, 100, mids);
  const pA = pickGapColumns(gSparse.gapRows, GAP_COLUMNS);
  const pB = pickGapColumns(gSparse.gapRows, GAP_COLUMNS);
  assert.equal(pA.length, GAP_COLUMNS);
  assert.deepEqual(pA, pB);
  for (let i = 0; i < pA.length; i++) assert.ok(pA[i] === 3 || pA[i] === 7, `unexpected zero-gap pick ${pA[i]}`);
});

test('pixelMids matches depthBandsByStore mid across multi-store, crossed, empty and zoomed views', () => {
  const MIN = 60_000;
  const make = (minutes: { t: number; bids: [number, number][]; asks: [number, number][] }[]): DepthStore => {
    const times: number[] = [], counts: number[] = [], bins: number[] = [], bid: number[] = [], ask: number[] = [];
    for (const m of minutes) {
      const rows = new Map<number, [number, number]>();
      for (const [p, u] of m.bids) rows.set(p, [u, rows.get(p)?.[1] ?? 0]);
      for (const [p, u] of m.asks) rows.set(p, [rows.get(p)?.[0] ?? 0, u]);
      const sorted = [...rows].sort((a, b) => a[0] - b[0]);
      times.push(m.t); counts.push(sorted.length);
      for (const [b, [bv, av]] of sorted) { bins.push(b); bid.push(bv); ask.push(av); }
    }
    return { step: 1, times, counts, bins, bid, ask };
  };
  const a = make(Array.from({ length: 20 }, (_, i) => ({ t: i * MIN, bids: [[1_000 + i - 1, 200]], asks: [[1_000 + i + 1, 200]] })));
  const b = make([
    { t: 0, bids: [[1_004, 100]], asks: [[998, 100]] }, // crossed
    { t: 5 * MIN, bids: [[1_005, 50]], asks: [] }, // missing ask
    { t: 10 * MIN, bids: [], asks: [] }, // empty column
    { t: 12 * MIN, bids: [[1_011, 150]], asks: [[1_013, 150]] },
  ]);
  const stale = make(Array.from({ length: 20 }, (_, i) => ({ t: i * MIN, bids: [[600, 10]], asks: [[620, 10]] })));

  for (const w of [20, 11, 5, 1]) {
    const got = pixelMids([a, b, stale], MIN, 0, 20 * MIN, w);
    const ref = depthBandsByStore([a, b, stale], MIN, 0, 20 * MIN, w, [0.02], false).mid;
    assert.equal(got.length, ref.length);
    for (let x = 0; x < w; x++) {
      if (Number.isNaN(ref[x])) assert.ok(Number.isNaN(got[x]), `x=${x}`);
      else assert.equal(got[x], ref[x], `x=${x}`);
    }
  }
  // All missing side -> NaN.
  const onlyBid = make([{ t: 0, bids: [[100, 50]], asks: [] }]);
  assert.ok(Number.isNaN(pixelMids([onlyBid], MIN, 0, MIN, 1)[0]));
});

test('settings reader defaults heat.scale and heat.lit, rejects bad values, and clamps/rounds lit', () => {
  const def = readSettings({});
  assert.equal(def.heat.scale, 'apart');
  assert.equal(def.heat.lit, HEAT_LIT.default);

  assert.equal(readSettings({ heat: { scale: 'classic' } }).heat.scale, 'classic');
  assert.equal(readSettings({ heat: { scale: 'apart', lit: 1.7 } }).heat.scale, 'apart');
  assert.equal(readSettings({ heat: { scale: 'apart', lit: 1.7 } }).heat.lit, 1.7);
  assert.equal(readSettings({ heat: { scale: 'walls', lit: 0.3 } }).heat.scale, 'walls');
  assert.equal(readSettings({ heat: { scale: 'walls', lit: 0.3 } }).heat.lit, 0.3);

  // Unknown scale and invalid lit fall back to defaults.
  for (const bad of ['bogus', '', 123, null, undefined]) {
    assert.equal(readHeatScale(bad), 'apart');
    assert.equal(readSettings({ heat: { scale: bad } }).heat.scale, 'apart');
  }
  for (const bad of ['bad', NaN, Infinity, -Infinity, null, undefined]) {
    assert.equal(readHeatLit(bad), 1);
    assert.equal(readSettings({ heat: { lit: bad } }).heat.lit, 1);
  }

  // Clamping to [0.3, 3] and rounding to steps of 0.1.
  assert.equal(readSettings({ heat: { lit: 0.05 } }).heat.lit, 0.3);
  assert.equal(readSettings({ heat: { lit: 9.9 } }).heat.lit, 3);
  assert.equal(readSettings({ heat: { lit: 1.24 } }).heat.lit, 1.2);
  assert.equal(readSettings({ heat: { lit: 1.26 } }).heat.lit, 1.3);
  assert.equal(readSettings({ heat: { lit: 2.96 } }).heat.lit, 3);
});

test('shifted light ramp aligns warm stops with dark ramp and 2D canvas honours score and shift', () => {
  assert.deepEqual(stopsFor(true, true), stopsFor(true, false));
  const lightWalls = stopsFor(false, true);
  assert.deepEqual(lightWalls, [[0, '#ffffff'], [0.2, '#d6e6f7'], [0.45, '#7db6e6'], [0.7, '#2a78c4'], [0.8, '#f6c244'], [0.9, '#f0701f'], [1, '#b0102a']]);

  const lut = buildLut(true);
  const grid = Float32Array.of(0, 0, 200, 300, 10_000, 0, 100_000, 0);
  const style = { bid: [0, 1, 0] as [number, number, number], bidSoft: [0, 0.5, 0] as [number, number, number], ask: [1, 0, 0] as [number, number, number], askSoft: [0.5, 0, 0] as [number, number, number], min: 1_000, max: 100_000, opacity: 1, mode: 'size' as const, shift: 0 };
  const scores = apartScores(sumPairs(grid), 1_000, 100_000);
  const classicPx = cellColours(grid, 2, 2, style, lut);
  const scoredPx = cellColours(grid, 2, 2, style, lut, new Uint32Array(4), scores);
  assert.equal(scoredPx[2], 0, 'empty cell stays transparent');
  assert.equal(scoredPx[3], 0, 'cell below lo stays transparent at shift 0');
  assert.equal(scoredPx[1], classicPx[1], 'top of window matches classic');
  // Mid-window cell matches classic to within 1/255 per channel (sizeBuckets rounds to double-top-bit buckets).
  const cBytes = new Uint8Array(classicPx.buffer), sBytes = new Uint8Array(scoredPx.buffer);
  for (let b = 0; b < 4; b++) assert.ok(Math.abs(sBytes[b]! - cBytes[b]!) <= 1, `channel ${b}`);
  // Positive contrast shift reveals the below-lo cell while keeping the empty sentinel cell transparent.
  const shiftedPx = cellColours(grid, 2, 2, { ...style, shift: 0.75 }, lut, new Uint32Array(4), scores);
  assert.equal(shiftedPx[2], 0, 'empty sentinel cell stays transparent under positive shift');
  assert.notEqual(shiftedPx[3], 0, 'below-lo cell appears under positive shift');
});
