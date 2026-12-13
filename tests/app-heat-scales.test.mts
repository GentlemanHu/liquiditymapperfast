import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GAP_COLUMNS, HEAT_LIT, SCORE_SENTINEL, WALLS_SAMPLES,
  apartScores, decombColumn, gapGeometry, gapSpan, hasCombBins, mergeScores, pickGapColumns, readHeatLit, readHeatScale, sumPairs, wallsBox, wallsScores,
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

test('wallsScores is deterministic, bounded in (0.02, 1), monotone in dollars, lights between lit and twice lit of the far book, stays cool on quiet fields, and is invariant to coins conversion', () => {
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

  // The share of far cells at >= 0.9 is `lit` to twice `lit`: more than `lit` where a few walls hold most of it (checked for 1% and 2%).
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
  assert.ok(share1 > 0.007 && share1 < 0.023, `expected 0.01 to 0.02 far orange share, got ${share1}`);
  const rLit2 = wallsScores(v, w, h, B, mids, 0.02, null);
  const share2 = farOrangeShare(rLit2.s);
  assert.ok(share2 > 0.016 && share2 < 0.044 && share2 > share1, `expected 0.02 to 0.04 far orange share, got ${share2}`);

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

/** A blurred book: calm background, the deep book near the price, and walls as [row, times the background, from, to] (the part of the width). */
function blurred(w: number, h: number, B: { p0: number; p1: number }, mid: number, sigma: number, walls: [number, number, number?, number?][]): Float32Array {
  const v = new Float32Array(w * h), rowP = (B.p1 - B.p0) / h;
  for (let y = 0; y < h; y++) {
    const d = Math.abs(B.p0 + (y + 0.5) * rowP - mid) / mid;
    for (let x = 0; x < w; x++) {
      let q = 1 + 40 * Math.exp(-d / 0.004);
      for (const [row, size, from = 0, to = 1] of walls) if (x >= from * w && x < to * w) q += size * Math.exp(-((y - row) ** 2) / (2 * sigma * sigma));
      v[y * w + x] = 1_000 * q;
    }
  }
  return v;
}

test('wallsScores: no one price level is the whole share, so a huge wall coming or going leaves the other walls orange', () => {
  // 14 % of the price in 2,000 rows, as a view of 6 to 7 % draws it; walls at 12 to 20 times the book, and one at 100 times.
  const w = 200, h = 2_000, B = { p0: 93_000, p1: 107_000 }, mids = new Float64Array(w).fill(100_000), sigma = 5;
  const others: [number, number][] = [[500, 20], [1_550, 16], [1_750, 12]], huge: [number, number] = [150, 100];
  const without = wallsScores(blurred(w, h, B, 100_000, sigma, others), w, h, B, mids, 0.01, null, null, sigma);
  const beside = wallsScores(blurred(w, h, B, 100_000, sigma, [huge, ...others]), w, h, B, mids, 0.01, null, null, sigma);
  for (const r of [without, beside]) assert.ok(r.s[500 * w + 100]! >= 0.9, `the wall at row 500 scores ${r.s[500 * w + 100]}`);
  assert.ok(beside.s[150 * w + 100]! > beside.s[500 * w + 100]!, 'the huge wall still reads as the larger');
  const jump = beside.info!.Hfar / without.info!.Hfar;
  assert.ok(jump < 2, `the orange level moved ${jump} times with one wall`);
  // The limit is a part of the default share, not of the slider's: at its low end the largest wall alone may be the share, so less lights there.
  const least = wallsScores(blurred(w, h, B, 100_000, sigma, [huge, ...others]), w, h, B, mids, HEAT_LIT.min / 100, null, null, sigma);
  let hot = 0;
  for (const s of least.s) if (s >= 0.9) hot++;
  // The far book is four of the view's seven parts here: beyond 3 % of the price, of 7 % each way.
  assert.ok(hot > 0 && hot <= 1.3 * HEAT_LIT.min / 100 * w * h * 4 / 7, `${hot} cells are orange at the slider's low end`);
});

test('wallsScores: a book with one or two walls lights at most twice the share, never down to their blurred edges', () => {
  const w = 300, h = 800, B = { p0: 93_000, p1: 107_000 }, mids = new Float64Array(w).fill(100_000), sigma = 5;
  const farShare = (s: Float32Array): number => {
    let far = 0, hot = 0;
    for (let y = 0; y < h; y++) {
      if (!(Math.abs(B.p0 + (y + 0.5) * (B.p1 - B.p0) / h - 100_000) > 3_000)) continue;
      for (let x = 0; x < w; x++) { far++; if (s[y * w + x]! >= 0.9) hot++; }
    }
    return hot / far;
  };
  for (const walls of [[[120, 40]], [[120, 40], [700, 10]], [[120, 40], [126, 38], [700, 10]]] as [number, number][][]) for (const lit of [0.003, 0.01, 0.03]) {
    const share = farShare(wallsScores(blurred(w, h, B, 100_000, sigma, walls), w, h, B, mids, lit, null, null, sigma).s);
    assert.ok(share > 0 && share <= 2 * lit + 0.004, `${walls.length} walls at ${lit}: ${share} of the far book is orange`);
  }
  // A wall standing for a tenth of the time is lit while it stands, and nothing beside it is.
  const short = wallsScores(blurred(w, h, B, 100_000, sigma, [[120, 40, 0.6, 0.7]]), w, h, B, mids, 0.01, null, null, sigma);
  assert.ok(short.s[120 * w + 190]! >= 0.9 && short.s[120 * w + 100]! < 0.9);
});

test('wallsScores: the level does not hang on which of a few neighbouring rows is a hair the larger', () => {
  const w = 300, h = 800, B = { p0: 93_000, p1: 107_000 }, mids = new Float64Array(w).fill(100_000);
  // Three rows ten apart share one level when the middle one leads and are two when an outer one does (a level reaches 2 blurs of 5 rows).
  const level = (a: number, b: number, c: number): number => wallsScores(blurred(w, h, B, 100_000, 1, [[100, a], [110, b], [120, c], [700, 8]]), w, h, B, mids, 0.01, null, null, 5).info!.Hfar;
  const middle = level(99, 99.001, 99), edge = level(99.001, 99, 99), tied = level(99, 99, 99);
  for (const q of [middle, edge]) assert.ok(Math.max(q, tied) / Math.min(q, tied) < 1.6, `${middle} ${edge} ${tied}`);
  assert.equal(tied, level(99, 99, 99), 'ties are broken the same way every time');
  // Two rows closer than the blur spreads them are one level as drawn: they stand for one part of the share, not two.
  const pair = blurred(w, h, B, 100_000, 1, [[100, 99], [108, 99], [700, 40], [750, 30]]), at = (blur: number): number => wallsScores(pair, w, h, B, mids, 0.01, null, null, blur).info!.Hfar;
  assert.ok(at(5) < 0.9 * at(1), `${at(5)} ${at(1)}`);
});

test('wallsScores: raising Walls lit never takes orange away', () => {
  const w = 300, h = 800, B = { p0: 93_000, p1: 107_000 }, mids = new Float64Array(w).fill(100_000);
  const v = blurred(w, h, B, 100_000, 5, [[60, 300], [140, 9], [200, 20], [260, 5, 0.2, 0.5], [620, 16], [700, 12]]);
  let before: Float32Array | null = null;
  for (let lit = HEAT_LIT.min; lit <= HEAT_LIT.max + 1e-9; lit += HEAT_LIT.step) {
    const s = wallsScores(v, w, h, B, mids, lit / 100, null, null, 5).s;
    if (before) for (let i = 0; i < s.length; i++) assert.ok(!(before[i]! >= 0.9 && s[i]! < 0.9), `cell ${i} went out at ${lit}`);
    before = s;
  }
});

/** The part of the cells within 3 % of the price that are orange. */
function nearShare(s: Float32Array, w: number, h: number, B: { p0: number; p1: number }, mid: number): number {
  let near = 0, hot = 0;
  for (let y = 0; y < h; y++) {
    if (Math.abs(B.p0 + (y + 0.5) * (B.p1 - B.p0) / h - mid) > 0.03 * mid) continue;
    for (let x = 0; x < w; x++) { near++; if (s[y * w + x]! >= 0.9) hot++; }
  }
  return hot / near;
}

test('wallsScores: a book crowded near the price lights about five times the share there, its largest walls first, and a calm one is left alone', () => {
  const w = 200, h = 2_000, B = { p0: 93_000, p1: 107_000 }, mids = new Float64Array(w).fill(100_000), sigma = 5;
  // Twenty four walls 1 to 3 % from the price, each a little larger than the one before; the far book holds two small ones.
  const far: [number, number][] = [[200, 12], [1_800, 14]], crowd: [number, number][] = Array.from({ length: 24 }, (_, i) => [i % 2 ? 1_140 + i * 12 : 860 - i * 12, 20 + 2 * i]);
  const score = (walls: [number, number][], lit = 0.01): Float32Array => wallsScores(blurred(w, h, B, 100_000, sigma, [...far, ...walls]), w, h, B, mids, lit, null, null, sigma).s;
  for (const lit of [0.003, 0.01, 0.02]) {
    const share = nearShare(score(crowd, lit), w, h, B, 100_000);
    assert.ok(share > 2 * lit && share <= 7.5 * lit, `at ${lit}: ${share} of the near book is orange`);
  }
  const s = score(crowd), at = (k: number): number => s[crowd[k]![0] * w + 100]!;
  assert.ok(at(23) >= 0.9 && at(22) >= 0.9, `the two largest score ${at(23)} and ${at(22)}`);
  assert.ok(at(0) < 0.9 && at(1) < 0.9, `the two smallest score ${at(0)} and ${at(1)}`);
  // Three walls among the same far book are under the share: every one of them is orange, the smallest of the crowd's too.
  const few = [crowd[0]!, crowd[1]!, crowd[2]!], calm = score(few);
  for (const [row] of few) assert.ok(calm[row * w + 100]! >= 0.9, `the wall at row ${row} scores ${calm[row * w + 100]}`);
  // Nor does one wall ten times another pale it there: the shares that nothing fills count for no raise at all.
  const two = blurred(w, h, B, 100_000, sigma, far);
  two.fill(200_000, 1_190 * w, 1_216 * w);
  two.fill(20_000, 760 * w, 765 * w);
  const uneven = wallsScores(two, w, h, B, mids, 0.01, null, null, sigma).s[762 * w + 100]!;
  assert.ok(uneven >= 0.9, `beside one ten times its size it scores ${uneven}`);
  // Walls beyond 4.5 % from the price keep their colour whatever the near book does: the near ruler does not judge them.
  for (const [row] of far) assert.equal(s[row * w + 100], calm[row * w + 100]);
});

test('wallsScores: raising Walls lit never takes orange away near the price either, with a handful of near samples or none to judge them by', () => {
  const w = 60, h = 400, B = { p0: 93_000, p1: 107_000 }, mids = new Float64Array(w).fill(100_000), v = new Float32Array(w * h);
  const book = blurred(w, h, B, 100_000, 2, [[60, 12], [150, 30], [165, 22], [235, 40], [250, 18], [262, 26]]);
  const lits = Array.from({ length: 28 }, (_, i) => (HEAT_LIT.min + i * HEAT_LIT.step) / 100);
  // All of the book, then a thin one whose near cells are drawn in one column, then one with nothing beyond 2 % from the price.
  const thin = book.slice(), shallow = book.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.abs(B.p0 + (y + 0.5) * 35 - 100_000) / 100_000;
    if (d <= 0.03 && x !== 30) thin[y * w + x] = 0;
    if (d > 0.02) shallow[y * w + x] = 0;
  }
  for (const [name, grid] of [['full', book], ['thin', thin], ['shallow', shallow]] as const) {
    let before: Float32Array | null = null;
    for (const lit of lits) {
      v.set(grid);
      const s = wallsScores(v, w, h, B, mids, lit, null, null, 2).s;
      for (let i = 0; i < s.length; i++) {
        assert.ok(s[i] === SCORE_SENTINEL || (s[i]! > 0.02 && s[i]! < 1), `${name}: cell ${i} scores ${s[i]} at ${lit}`);
        if (before) assert.ok(!(before[i]! >= 0.9 && s[i]! < 0.9), `${name}: cell ${i} went out at ${lit}`);
      }
      before = s;
    }
  }
});

test('wallsScores: each near wall is judged by the usual depth where it stands, so larger ones beside the price do not pale one further out', () => {
  const w = 200, h = 2_000, B = { p0: 93_000, p1: 107_000 }, mids = new Float64Array(w).fill(100_000), sigma = 5;
  // A wall at 1.7 % from the price and up to three twice its size closer in, where the book is deeper. One dollar level for them all paled it.
  const score = (closer: number): number => {
    const walls: [number, number][] = [[200, 12], [1_800, 14], [760, 30], ...Array.from({ length: closer }, (_, i): [number, number] => [940 + 20 * i, 60])];
    return wallsScores(blurred(w, h, B, 100_000, sigma, walls), w, h, B, mids, 0.01, null, null, sigma).s[760 * w + 100]!;
  };
  for (const closer of [0, 1, 2, 3]) assert.ok(score(closer) >= 0.9, `with ${closer} larger walls close in it scores ${score(closer)}`);
});

test('wallsScores: the near ruler counts the stretch on screen alone, has no step at 3 % of the price or beside it, and copes with a book a few cells deep', () => {
  const w = 200, h = 2_000, B = { p0: 93_000, p1: 107_000 }, mids = new Float64Array(w).fill(100_000), sigma = 5;
  const crowd = (from: number, to: number): [number, number, number, number][] => Array.from({ length: 12 }, (_, i) => [i % 2 ? 1_150 + i * 24 : 850 - i * 24, 60 + 2 * i, from, to]);
  const walls: [number, number][] = [[200, 12], [838, 20], [1_800, 14]], box = { x0: 0, x1: 150, y0: 0, y1: h };
  const of = (v: Float32Array): Float32Array => wallsScores(v, w, h, B, mids, 0.01, null, box, sigma).s;
  // A crowd in the part of the raster that is off screen does not pale a wall on screen; the same crowd on screen does.
  assert.ok(of(blurred(w, h, B, 100_000, sigma, [...walls, ...crowd(0.76, 1)]))[838 * w + 20]! >= 0.9);
  const crowded = blurred(w, h, B, 100_000, sigma, [...walls, ...crowd(0.3, 0.75)]);
  assert.ok(of(crowded)[838 * w + 20]! < 0.9);

  // One size from 2 % to 4 % from the price in a few columns, and one at the price: neighbouring rows read alike.
  for (let y = 0; y < h; y++) {
    const d = Math.abs(B.p0 + (y + 0.5) * 7 - 100_000) / 100_000;
    for (let x = 0; x < 4; x++) if (d > 0.02 && d < 0.04) crowded[y * w + x] = 12_000; else if (d < 0.001) crowded[y * w + x] = 60_000;
  }
  const s = of(crowded);
  let widest = 0;
  for (let y = 1; y < h; y++) {
    const d = Math.abs(B.p0 + (y + 0.5) * 7 - 100_000) / 100_000, before = Math.abs(B.p0 + (y - 0.5) * 7 - 100_000) / 100_000;
    if ((d > 0.021 && d < 0.039 && before > 0.021 && before < 0.039) || (d < 0.0009 && before < 0.0009)) widest = Math.max(widest, Math.abs(s[y * w + 1]! - s[(y - 1) * w + 1]!));
  }
  assert.ok(widest > 0 && widest < 0.02, `neighbouring rows of one size score up to ${widest} apart`);

  // Ninety near cells in all, some thirty of them drawn: the allowance rounds to none at the slider's low end, which is the strictest ruler, not none.
  const orange = 0.9 - 1e-6, few = new Float32Array(w * 1_000);
  for (let y = 0; y < 1_000; y++) for (let x = 0; x < w; x++) if (Math.abs(B.p0 + (y + 0.5) * 14 - 100_000) > 3_000) few[y * w + x] = 1_000 + (x + y) % 7;
  const cells = Array.from({ length: 90 }, (_, i) => (320 + 4 * i) * w + 2 * i);
  cells.forEach((c, i) => { few[c] = 5_000 * 1.04 ** i; });
  const counts: number[] = [];
  let lit: Set<number> | null = null;
  for (let k = 0; k < 28; k++) {
    const r = wallsScores(few, w, 1_000, B, mids, (HEAT_LIT.min + k * HEAT_LIT.step) / 100, null, null, 1).s, hot = new Set(cells.filter(c => r[c]! >= orange));
    if (lit) for (const c of lit) assert.ok(hot.has(c), `a cell went out at step ${k}`);
    counts.push(hot.size);
    lit = hot;
  }
  assert.ok(counts[0]! > 0 && counts[0]! < 30 && counts[27]! > counts[0]!, `${counts[0]} to ${counts[27]} of the ninety are orange`);

  // Nothing beyond 2 % from the price but three cells, too few to say what is usual there: they do not stand in for the wall the book does hold.
  const sw = 60, sh = 400, sm = new Float64Array(sw).fill(100_000), edge = new Float32Array(sw * sh), row = (d: number): number => Math.floor((100_000 * (1 + d) - B.p0) / 35);
  for (let y = row(-0.01); y <= row(0.01); y++) edge[y * sw + 30] = 1_000 + y % 5;
  edge[row(0.005) * sw + 30] = 40_000;
  for (const x of [10, 20, 40]) edge[row(0.025) * sw + x] = 900;
  const r = wallsScores(edge, sw, sh, B, sm, 0.003, null, null, 1);
  assert.ok(r.s[row(0.005) * sw + 30]! >= orange, `the one wall scores ${r.s[row(0.005) * sw + 30]}`);
});

test('wallsScores: a pan of one row moves a wall less than one share alone would, where the near walls come in two sizes', () => {
  // One pair of centres, not every one: others still move it by a fifth (the known limit in scales.ts).
  // Walls at about sixty times the usual depth, their count about what may light, then nothing down to the book itself; one wall of its own at 1.6 %.
  const w = 140, h = 2_000, mids = new Float64Array(w).fill(100_000), score = (walls: number, centre: number): number => {
    const B = { p0: centre - 8_000, p1: centre + 8_000 }, v = new Float32Array(w * h), large = new Set(Array.from({ length: walls }, (_, i) => 875 + 5 * i));
    for (let y = 0; y < h; y++) {
      const price = B.p0 + (y + 0.5) * 8, k = Math.round((price - 92_000) / 8), far = Math.abs(price - 100_000) > 3_000;
      v.fill(Math.abs(price - 98_396) < 4 ? 1_600 : !far && large.has(k) ? 6_200 + k % 7 : far && k % 97 === 0 ? 900 : 100 + k % 3, y * w, (y + 1) * w);
    }
    return wallsScores(v, w, h, B, mids, 0.01, null, { x0: 20, x1: 120, y0: 100, y1: 1_900 }, 1).s[Math.floor((98_396 - B.p0) / 8) * w + 70]!;
  };
  for (let walls = 32; walls <= 46; walls++) {
    const before = score(walls, 100_056), after = score(walls, 100_064);
    assert.ok(Math.abs(before - after) < 0.1, `with ${walls} walls it scores ${before}, then ${after}`);
  }
});

test('wallsBox: one unbroken stretch, the view or 7 % of the price each way where that is wider, and the widened band stops counting at its edges', () => {
  const raster = { t0: 0, t1: 1_400, p0: 99_300, p1: 100_700, w: 140, h: 140 };
  const near = wallsBox({ t0: 200, t1: 1_200, p0: 99_500, p1: 100_500 }, raster)!;
  // Rows of 10: the rows between 93,000 and 107,000, far past the raster's own 0 to 140, with nothing left out at the raster's edge.
  assert.deepEqual([near.x0, near.x1], [20, 120]);
  assert.ok(Math.abs(near.y0 + 630) <= 1 && Math.abs(near.y1 - 770) <= 1, `${near.y0} ${near.y1}`);
  // Every view inside the 7 % gives the same rows: zooming brings nothing in or out of the count.
  const wide = { t0: 0, t1: 1_400, p0: 90_000, p1: 110_000, w: 140, h: 200 };
  const boxes = [94_000, 96_000, 99_000].map(p0 => wallsBox({ t0: 200, t1: 1_200, p0, p1: 200_000 - p0 }, wide)!);
  for (const b of boxes) assert.deepEqual(b, boxes[0]);
  // A view wider than that is the view.
  assert.deepEqual(wallsBox({ t0: 200, t1: 1_200, p0: 92_000, p1: 108_000 }, wide), { x0: 20, x1: 120, y0: 20, y1: 180 });
  assert.equal(wallsBox(undefined, raster), null);
  assert.equal(wallsBox({ t0: 1, t1: 1, p0: 1, p1: 2 }, raster), null);

  // The band's samples vote on the level by the same box as the raster's, in time and in price.
  const w = 140, h = 140, B = { p0: 99_300, p1: 100_700 }, mids = new Float64Array(w).fill(100_000), v = new Float32Array(w * h).fill(1_000);
  const level = (x: number, y: number): number => {
    const sv: number[] = [], sd: number[] = [], sx: number[] = [], sy: number[] = [];
    const add = (val: number, gx: number, gy: number): void => { sv.push(val); sd.push(Math.abs(B.p0 + (gy + 0.5) * 10 - 100_000) / 100_000); sx.push(gx); sy.push(gy); };
    for (let k = 0; k < 4_000; k++) add(1_000 + (k % 50), 20 + (k % 100), -(250 + (k * 7) % 370));
    for (let k = 0; k < 200; k++) add(500_000, x, y);
    return wallsScores(v, w, h, B, mids, 0.01, { sv, sd, sx, sy, n: sv.length }, near).info!.Hfar;
  };
  const none = level(19, -400);
  assert.ok(none < 10_000, `${none}`);
  for (const [x, y] of [[120, -400], [60, near.y0 - 1], [60, near.y1]] as const) assert.equal(level(x, y), none, `a wall at ${x}, ${y} is outside and does not count`);
  for (const [x, y] of [[20, -400], [119, -400], [60, near.y0], [60, near.y1 - 1]] as const) assert.ok(level(x, y) > 100_000, `a wall at ${x}, ${y} counts`);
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
