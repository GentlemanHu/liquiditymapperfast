/**
 * The liquidation levels' history as a heat map on the main pane (the Layer menu's Liquidations, 2026-12-18): each snapshot of the history
 * (liq-history.ts) drawn over the time it stood, its buckets placed on the price from the snapshot's own mark, longs below and shorts above,
 * under the same candles, zoom and crosshair as the order book's heatmap. Descriptive only: it shows where the levels stood, never what
 * became of them. Designed with two advisers over two rounds (HyperLiquidMap notes, levels-full-resolution-2026-12-17.md):
 *
 * - Price: a bucket's dollars are spread evenly over its price span (its mass kept), and a cell is shaded by its dollars per `REF_PCT` of
 *   the mark, so the outer buckets, ten times wider, compare with the inner ones and a zoom changes no strength. Coarser cells sum first.
 * - Time: a row stands from its `asOf` to the next row, at most `capMs` (three times the series' cadence); a longer gap stays blank. The
 *   newest row stands to now, hatched faintly. A column holds the time-weighted mean of the rows over it.
 * - Scales (the Levels control's): Balanced and Steps on one scale over the window, both sides pooled, every cell counted (so time-weighted);
 *   Local measures each bucket against its own snapshot's neighbours within ±0.5 % (`localStrengths`), as the lanes do.
 * - Sides are never blended: a cell shows the side with more dollars.
 */
import type { LiqRow } from './liq-rows.ts';
import { CONTRAST } from './heatmap/window.ts';
import { heatOver, localStrengths, stepStrength, type LaneShading, type ShadeRow } from './liq-math.ts';

/** The reference width a cell's dollars are shaded at, in percent of the mark: the history's fine bucket (history.rs `FINE_PCT`). */
export const REF_PCT = 1 / 32;
/** The longest a row stands with no row after it, as a multiple of the series' cadence. */
export const HOLD_CADENCES = 3;

/**
 * The Heatmap deck's colour key while this layer is on: the longs' colour at the left fading to nothing in the middle, the shorts' at the
 * right. Whatever the kind, what closes a long sells (its liquidation and stop below the price, its take profit above) and what closes a
 * short buys, so the longs are always the falling colour; take profits alone change where each side stands, not its colour. The order
 * book's colour bar would say nothing true here.
 */
export function liqLegendBackground(p: { candleUp: string; candleDown: string }): string {
  return `linear-gradient(to right, ${p.candleDown}, transparent 50%, ${p.candleUp})`;
}

/**
 * Whether a reading's side (`HeatReading.side`: 'long' below the mark, 'short' above) is the longs' levels. Liquidations and stops: yes
 * below. Take profits alone are held swapped (liq-levels.ts `takeProfits`): below the mark stand the shorts' (buys), above the longs' (sells).
 */
export const ofLongs = (side: 'long' | 'short', takesAlone: boolean): boolean => (side === 'long') !== takesAlone;

/** The strongest a cell is drawn (`heatStrengths`' top), as an opacity byte. */
const TOP_BYTE = Math.round(0.88 * 255);
/**
 * The Heatmap deck's Contrast slider on this layer (-100 to 100, `CONTRAST.neutral` in the middle; Karl, 2026-12-18: "I can't move the
 * liquidation heatmap scaler"): each cell's opacity byte bent by a power, the strongest cells as they are. Right brings the smaller levels
 * up, left leaves only the largest: the power is 1/2 at 100, 1 in the middle, 2 at 0 and 8 at -100.
 */
export function contrastLut(contrast: number): Uint8Array {
  const g = 2 ** ((CONTRAST.neutral - contrast) / 50), lut = new Uint8Array(256);
  for (let k = 1; k < 256; k++) lut[k] = k >= TOP_BYTE ? k : Math.round(TOP_BYTE * Math.pow(k / TOP_BYTE, g));
  return lut;
}

export interface HeatInput {
  /** The rows in force over the window, any order. */
  rows: readonly LiqRow[];
  /** The buckets' upper edges, percent of the mark. */
  edges: readonly number[];
  /** The longest a row stands before the next. */
  capMs: number;
  t0: number; t1: number; p0: number; p1: number;
  /** The grid: columns across, cells down (the first cell at `p1`). */
  cols: number; cells: number;
  now: number;
  /** Times before this are closed to the visitor: nothing is drawn there. */
  closedBefore?: number | null;
}

export interface HeatGrid {
  cols: number; cells: number; t0: number; t1: number; p0: number; p1: number;
  /** Dollars per `REF_PCT` of the mark, by column then cell (`c * cells + j`). */
  long: Float32Array; short: Float32Array;
  /** The rows by `asOf`, and for each column the one that stood longest there (-1: none). */
  rows: LiqRow[]; rowAt: Int32Array;
  /** Per column, its share of time in force (0: a gap). */
  cover: Float32Array;
  /** Where the newest row stands to now: from its `asOf` (null: not in the window). */
  heldFrom: number | null;
}

/** A row's buckets: their price spans and dollars, each side apart. */
interface Bucket { lo: number; hi: number; usd: number; mid: number }
function bucketsOf(row: LiqRow, edges: readonly number[], side: 'long' | 'short'): Bucket[] {
  const cum = row[side], out: Bucket[] = [], mark = row.mark;
  let before = 0;
  for (let i = 0; i < edges.length; i++) {
    const total = cum[i] ?? before, usd = Math.max(0, total - before);
    before = total;
    const a = i ? edges[i - 1]! / 100 : 0, b = edges[i]! / 100;
    const lo = side === 'long' ? mark * (1 - b) : mark * (1 + a), hi = side === 'long' ? mark * (1 - a) : mark * (1 + b);
    out.push({ lo, hi, usd, mid: (lo + hi) / 2 });
  }
  return out;
}

/**
 * Adds `weight` × each bucket's density into `into` (cells from `p1` down), the dollars spread evenly over its span; `value` turns a bucket
 * into what is added (its dollars, or for Local its strength, which is then not spread but held over the cells it covers).
 */
function spread(into: Float32Array, at: number, buckets: readonly Bucket[], g: { p0: number; p1: number; cells: number }, mark: number, weight: number, strengths?: Float64Array): void {
  const dp = (g.p1 - g.p0) / g.cells;
  if (!(dp > 0) || !(mark > 0)) return;
  // Dollars per reference width: a cell's mass over its span in reference widths of this row's mark.
  const perRef = (REF_PCT / 100) * mark / dp;
  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i]!, span = b.hi - b.lo;
    if (!(span > 0) || b.hi <= g.p0 || b.lo >= g.p1) continue;
    const s = strengths ? strengths[i]! : 0;
    if (strengths ? !(s > 0) : !(b.usd > 0)) continue;
    const jTop = Math.max(0, Math.floor((g.p1 - b.hi) / dp)), jBottom = Math.min(g.cells - 1, Math.floor((g.p1 - b.lo) / dp));
    for (let j = jTop; j <= jBottom; j++) {
      const cHi = g.p1 - j * dp, cLo = cHi - dp, overlap = Math.min(cHi, b.hi) - Math.max(cLo, b.lo);
      if (overlap <= 0) continue;
      // Local: the strongest bucket over the cell holds it (strengths are not dollars and are not added up).
      if (strengths) { const k = at + j; into[k] = Math.max(into[k]!, s * weight); }
      else into[at + j] += weight * b.usd * (overlap / span) * perRef;
    }
  }
}

/** Each row's stretch: from its `asOf` to the next row, at most `capMs`; the newest to now. */
function stretches(rows: readonly LiqRow[], capMs: number, now: number): { from: number; to: number; held: boolean }[] {
  return rows.map((r, k) => {
    const next = rows[k + 1];
    if (next) return { from: r.asOf, to: Math.min(next.asOf, r.asOf + capMs), held: false };
    return { from: r.asOf, to: Math.max(r.asOf, now), held: true };
  });
}

/** The grid of dollars per reference width over the window (see the module's note). */
export function heatGrid(input: HeatInput): HeatGrid {
  const { cols, cells, t0, t1, now } = input;
  const rows = [...input.rows].filter(r => Number.isFinite(r.asOf) && r.mark > 0).sort((a, b) => a.asOf - b.asOf);
  const long = new Float32Array(cols * cells), short = new Float32Array(cols * cells), cover = new Float32Array(cols), rowAt = new Int32Array(cols).fill(-1);
  const best = new Float32Array(cols);
  const grid: HeatGrid = { cols, cells, t0, t1, p0: input.p0, p1: input.p1, long, short, rows, rowAt, cover, heldFrom: null };
  if (!(t1 > t0) || cols <= 0 || cells <= 0) return grid;
  const dt = (t1 - t0) / cols, closed = input.closedBefore ?? -Infinity, spans = stretches(rows, input.capMs, now);
  const scratchL = new Float32Array(cells), scratchS = new Float32Array(cells);
  rows.forEach((row, k) => {
    const s = spans[k]!, from = Math.max(s.from, closed, t0), to = Math.min(s.to, now, t1);
    if (!(to > from)) return;
    if (s.held) grid.heldFrom = Math.max(s.from, closed);
    scratchL.fill(0); scratchS.fill(0);
    spread(scratchL, 0, bucketsOf(row, input.edges, 'long'), input, row.mark, 1);
    spread(scratchS, 0, bucketsOf(row, input.edges, 'short'), input, row.mark, 1);
    const c0 = Math.max(0, Math.floor((from - t0) / dt)), c1 = Math.min(cols - 1, Math.ceil((to - t0) / dt) - 1);
    for (let c = c0; c <= c1; c++) {
      const a = t0 + c * dt, w = (Math.min(to, a + dt) - Math.max(from, a)) / dt;
      if (!(w > 0)) continue;
      cover[c] += w;
      if (w > best[c]!) { best[c] = w; rowAt[c] = k; }
      const at = c * cells;
      for (let j = 0; j < cells; j++) { long[at + j] += w * scratchL[j]!; short[at + j] += w * scratchS[j]!; }
    }
  });
  // The mean over the time in force: a column half in a gap shows what stood in its other half.
  for (let c = 0; c < cols; c++) {
    const w = cover[c]!;
    if (!(w > 0) || w === 1) continue;
    const at = c * cells;
    for (let j = 0; j < cells; j++) { long[at + j] /= w; short[at + j] /= w; }
  }
  return grid;
}

/** The log histogram's bins: 2,048 over 1e-2 to 1e14, each 1.8 % of a value wide. */
const BINS = 2048, LO = -2, HI = 14;
const binOf = (v: number): number => { const b = Math.floor((Math.log10(v) - LO) / (HI - LO) * BINS); return b < 0 ? 0 : b >= BINS ? BINS - 1 : b; };
const binMiddle = (b: number): number => 10 ** (LO + (b + 0.5) / BINS * (HI - LO));

/** The median and the largest of the positive values (both sides pooled), from a histogram of their logs: no sort on a pan. */
export function medianAndTop(...arrays: Float32Array[]): { med: number; top: number } {
  const counts = new Uint32Array(BINS);
  let n = 0, top = 0;
  for (const a of arrays) for (let i = 0; i < a.length; i++) { const v = a[i]!; if (!(v > 0)) continue; n++; if (v > top) top = v; counts[binOf(v)]++; }
  return fromCounts(counts, n, top);
}
function fromCounts(counts: Uint32Array, n: number, top: number): { med: number; top: number } {
  if (!n) return { med: 0, top: 0 };
  // The upper median, as `laneHeat` takes it: the bin holding the (n >> 1)th value, read at its middle.
  let seen = 0, b = 0;
  for (; b < BINS; b++) { seen += counts[b]!; if (seen > n >> 1) break; }
  return { med: Math.min(top, binMiddle(b)), top };
}

/**
 * Local's strengths of one row's buckets (each side against its own neighbours within ±0.5 %, at reference widths so the wide outer
 * buckets compare), kept by row while the median they were measured against stays within the same 12 % step: a pan reuses them.
 */
const localKept = new WeakMap<LiqRow, { medStep: number; long: Float64Array; short: Float64Array }>();
function localOf(row: LiqRow, edges: readonly number[], bl: readonly Bucket[], bs: readonly Bucket[], med: number): { long: Float64Array; short: Float64Array } {
  const medStep = Math.round(Math.log10(med) * 20), kept = localKept.get(row);
  if (kept && kept.medStep === medStep && kept.long.length === edges.length) return kept;
  const width = (b: Bucket): number => (b.hi - b.lo) / row.mark * 100 / REF_PCT;
  const shade: ShadeRow[] = bl.map(b => ({ p: b.mid, long: b.usd / width(b), short: 0 })).concat(bs.map(b => ({ p: b.mid, long: 0, short: b.usd / width(b) })));
  const st = localStrengths(shade, 10 ** (medStep / 20));
  const made = { medStep, long: st.long.slice(0, bl.length), short: st.short.slice(bl.length) };
  localKept.set(row, made);
  return made;
}

/**
 * Each cell's strength (0 to 0.88) and side (1 longs, 2 shorts, 0 none) under `shading`. Local needs the rows themselves (`input`): each
 * bucket against its own snapshot's neighbours, then held over the time it stood. Balanced and Steps read their rule from a table by the
 * cell's log bin (the rule depends on the dollars alone), so a redraw takes one logarithm a cell.
 */
export function heatStrengths(grid: HeatGrid, shading: LaneShading, input: HeatInput): { alpha: Float32Array; side: Uint8Array; med: number } {
  const n = grid.cols * grid.cells, alpha = new Float32Array(n), side = new Uint8Array(n), bins = new Uint16Array(n), counts = new Uint32Array(BINS);
  let count = 0, top = 0;
  for (let i = 0; i < n; i++) {
    const l = grid.long[i]!, s = grid.short[i]!;
    if (l > 0) { count++; counts[binOf(l)]++; if (l > top) top = l; }
    if (s > 0) { count++; counts[binOf(s)]++; if (s > top) top = s; }
    if (l <= 0 && s <= 0) continue;
    side[i] = l >= s ? 1 : 2;
    bins[i] = binOf(l >= s ? l : s);
  }
  const { med } = fromCounts(counts, count, top);
  if (!(med > 0)) return { alpha, side, med };
  if (shading !== 'local') {
    const rule = shading === 'steps' ? (u: number) => stepStrength(u, med) : heatOver(med, top), table = new Float32Array(BINS);
    for (let b = 0; b < BINS; b++) table[b] = rule(Math.min(top, binMiddle(b)));
    for (let i = 0; i < n; i++) if (side[i]) alpha[i] = table[bins[i]!]!;
    return { alpha, side, med };
  }
  // Local: the strongest bucket over a cell holds it, and a column holds the time-weighted mean of its rows'.
  const sL = new Float32Array(n), sS = new Float32Array(n), dt = (grid.t1 - grid.t0) / grid.cols, spans = stretches(grid.rows, input.capMs, input.now);
  const closed = input.closedBefore ?? -Infinity, scratchL = new Float32Array(grid.cells), scratchS = new Float32Array(grid.cells);
  grid.rows.forEach((row, k) => {
    const s = spans[k]!, from = Math.max(s.from, closed, grid.t0), to = Math.min(s.to, input.now, grid.t1);
    if (!(to > from)) return;
    const bl = bucketsOf(row, input.edges, 'long'), bs = bucketsOf(row, input.edges, 'short'), st = localOf(row, input.edges, bl, bs, med);
    scratchL.fill(0); scratchS.fill(0);
    spread(scratchL, 0, bl, grid, row.mark, 1, st.long);
    spread(scratchS, 0, bs, grid, row.mark, 1, st.short);
    const c0 = Math.max(0, Math.floor((from - grid.t0) / dt)), c1 = Math.min(grid.cols - 1, Math.ceil((to - grid.t0) / dt) - 1);
    for (let c = c0; c <= c1; c++) {
      const a = grid.t0 + c * dt, w = (Math.min(to, a + dt) - Math.max(from, a)) / dt, cw = grid.cover[c]!;
      if (!(w > 0) || !(cw > 0)) continue;
      const at = c * grid.cells;
      for (let j = 0; j < grid.cells; j++) { sL[at + j] += w / cw * scratchL[j]!; sS[at + j] += w / cw * scratchS[j]!; }
    }
  });
  for (let i = 0; i < n; i++) alpha[i] = side[i] === 1 ? sL[i]! : side[i] === 2 ? sS[i]! : 0;
  return { alpha, side, med };
}

/** What the pointer reads at (`t`, `price`): the row standing there and its bucket at that price, or null. */
export interface HeatReading {
  row: LiqRow; side: 'long' | 'short'; pct: number;
  /** The bucket's dollars, and every dollar between it and the mark (itself included). */
  bucket: number; toMark: number;
  /** The other side's dollars as far from the mark. */
  other: number;
}
export function heatReading(grid: HeatGrid, edges: readonly number[], t: number, price: number): HeatReading | null {
  if (!(grid.t1 > grid.t0) || t < grid.t0 || t >= grid.t1) return null;
  const c = Math.floor((t - grid.t0) / (grid.t1 - grid.t0) * grid.cols), k = grid.rowAt[c] ?? -1, row = grid.rows[k];
  if (!row || !(row.mark > 0)) return null;
  const side = price < row.mark ? 'long' : 'short', pct = Math.abs(price / row.mark - 1) * 100;
  let i = 0;
  while (i < edges.length && edges[i]! < pct) i++;
  if (i >= edges.length) return null;
  const cum = row[side], before = i ? cum[i - 1]! : 0, other = row[side === 'long' ? 'short' : 'long'][i]!;
  return { row, side, pct: price / row.mark * 100 - 100, bucket: Math.max(0, cum[i]! - before), toMark: cum[i]!, other };
}
