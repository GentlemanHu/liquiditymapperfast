/**
 * The +PnL positions' arithmetic, with no page: the bars of a 6-hour block for the chosen traders, the count scale of a view, the leading side
 * in words, which dots a view draws (culled to it and merged where they overlap) and how large, and a block's entry prices as a histogram.
 * `positions-pane.ts` and `layer.ts` draw what this works out; `tests/app-positions.test.mts` holds it.
 */
import { t } from '../i18n.ts';
import { BALANCED_RATIO, ratioWords } from '../mirror.ts';
import { BLOCK_MS, DOT_GROUP, type Anchor, type PositionsDay, type PositionsDots, type SideCells } from './format.ts';

/** Whose positions are shown: HyperTracker's +PnL traders (first seen in a band of 8 to 11), the −PnL ones (12 to 15), or everyone. */
export type PositionsGroup = 'profitable' | 'losing' | 'all';
export const POSITIONS_GROUPS: readonly PositionsGroup[] = ['profitable', 'losing', 'all'];
export const DEFAULT_GROUP: PositionsGroup = 'profitable';

/** One side of a block as the pane draws it: the outline (`seen`), the fill (`open`) and the fill's value at the anchor (`usd`). */
export interface SideBar { seen: number; open: number; usd: number }
export interface BlockBar {
  start: number; end: number; day: string;
  /** Today's: still open at the latest snapshot, which moves (dashed and lighter). */
  provisional: boolean;
  long: SideBar; short: SideBar;
  /** Still open with no first sighting (both sides): counted in Everyone, in neither group. */
  unlabelled: number;
  anchor: Anchor;
}

/**
 * A day's blocks for `group`. The fill is `open`. The outline is `seen`, the first sightings in the block, open or not; under Everyone it adds
 * the positions still open that have no first sighting (`unlabelled`: seen open all the same, only not by the record), since the service
 * guarantees only `seen >= open - unlabelled` there. An outline is never drawn shorter than its fill.
 */
export function blockBars(day: PositionsDay, group: PositionsGroup, provisional: boolean): BlockBar[] {
  const side = (cells: SideCells): SideBar => {
    const c = cells[group];
    const seen = group === 'all' ? c.seen + c.unlabelled : c.seen;
    return { seen: Math.max(seen, c.open), open: c.open, usd: c.usd };
  };
  return day.blocks.map(b => ({
    start: b.start, end: b.start + BLOCK_MS, day: day.day, provisional, long: side(b.long), short: side(b.short),
    unlabelled: b.long.all.unlabelled + b.short.all.unlabelled, anchor: day.anchor,
  }));
}

/** The block of `bars` that `t` falls in, or null. */
export const blockAt = (bars: readonly BlockBar[], t: number): BlockBar | null => bars.find(b => t >= b.start && t < b.end) ?? null;

/** A count rounded up to a figure an axis can print (734 to 800, 1,210 to 1,500), at least 1. */
export function niceCeil(v: number): number {
  if (!(v > 1)) return 1;
  const e = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * e >= v) return m * e;
  return 10 * e;
}

/** One count scale for the view (the brief: the longs' and the shorts' bars of every block in view on one scale): the largest outline among the blocks that touch [t0, t1), rounded up. */
export function countScale(bars: readonly BlockBar[], t0: number, t1: number): number {
  let max = 0;
  for (const b of bars) if (b.end > t0 && b.start < t1) max = Math.max(max, b.long.seen, b.short.seen, b.long.open, b.short.open);
  return niceCeil(max);
}

/** The share of a day's positions still open that have no first sighting (0 to 1): a day the record saw only in part says so. */
export function unlabelledShare(day: PositionsDay): number {
  let open = 0, unlabelled = 0;
  for (const b of day.blocks) { open += b.long.all.open + b.short.all.open; unlabelled += b.long.all.unlabelled + b.short.all.unlabelled; }
  return open > 0 ? unlabelled / open : 0;
}
/** From this share of a day's positions unlabelled, the pane says so beside the day. */
export const UNLABELLED_SAID = 0.2;

/**
 * Which side leads, by count, as the page's two-sided words say it (the leading side named, with how many times the other it is: "Longs
 * 1.42× the shorts"); about even within the Mirror's balance (`BALANCED_RATIO`); only one side where the other has none. `side` is 1 for the
 * longs (the buy colour: new longs buy), -1 for the shorts (the sell colour), 0 for neither.
 */
export interface Lead { side: 1 | -1 | 0; text: string }
export function leadOf(longs: number, shorts: number): Lead {
  const l = longs > 0 ? longs : 0, s = shorts > 0 ? shorts : 0;
  if (!l && !s) return { side: 0, text: t('None still open') };
  if (!s) return { side: 1, text: t('Only longs') };
  if (!l) return { side: -1, text: t('Only shorts') };
  if (Math.max(l, s) / Math.min(l, s) < BALANCED_RATIO) return { side: 0, text: t('Longs and shorts about even') };
  return l > s ? { side: 1, text: t('Longs {ratio} the shorts', { ratio: ratioWords(l, s) }) } : { side: -1, text: t('Shorts {ratio} the longs', { ratio: ratioWords(s, l) }) };
}

/** Whether a dot of group code `code` (`DOT_GROUP`) is one of `group`'s: Everyone takes every dot, the unlabelled and the other bands among them. */
export const dotShown = (code: number, group: PositionsGroup): boolean => group === 'all' ? code > 0 : code === DOT_GROUP[group];

/** The first index of `arr` (its first `n` values, ascending) at or after `value`. */
export function lowerBound(arr: Float64Array, n: number, value: number): number {
  let lo = 0, hi = n;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (arr[mid]! < value) lo = mid + 1; else hi = mid; }
  return lo;
}

/** The plot a set of dots is placed on: its time and price span and its size in CSS pixels. */
export interface PlotMap { t0: number; t1: number; p0: number; p1: number; pw: number; ph: number }
/** Dots as drawn: each a position, or the positions of one side merged in one cell, at their value-weighted place. */
export interface Merged { n: number; x: Float32Array; y: Float32Array; usd: Float64Array; side: Int8Array; count: Uint32Array }
/** HyperTracker's positions come in moments some 24 minutes apart: the columns a day's dots stand in. */
export const MOMENT_MS = 24 * 60_000;

/**
 * The cell dots are merged in, in CSS pixels, from how far apart the columns of moments stand: 1 while they are well apart (only dots on
 * one pixel join), 2 and then 3 as the view widens and the columns close up (a week on a laptop's map puts them some 3 px apart).
 */
export function cellFor(m: PlotMap): number {
  const column = m.pw / Math.max(1, m.t1 - m.t0) * MOMENT_MS;
  return column >= 8 ? 1 : column >= 3 ? 2 : 3;
}

/**
 * The dots of `sets` a plot draws: those of `group` whose time lies inside the plot widened by `margin` pixels each side (found by binary
 * search in each set's time order, so a long history costs only what is in view) and, within `from` to `to` when given (a block), whose price
 * lies inside the plot widened the same way; then merged by side in square cells of `cell` pixels, each merged dot at its positions'
 * value-weighted place with their value summed. The two sides never merge.
 */
export function mergeDots(sets: readonly PositionsDots[], m: PlotMap, o: { cell: number; margin: number; group: PositionsGroup; from?: number; to?: number }): Merged {
  const spanT = m.t1 - m.t0, spanP = m.p1 - m.p0;
  if (!(spanT > 0) || !(spanP > 0) || !(m.pw > 0) || !(m.ph > 0)) return emptyMerged();
  const cell = Math.max(0.5, o.cell), margin = Math.max(0, o.margin);
  const tFrom = Math.max(m.t0 - margin / m.pw * spanT, o.from ?? -Infinity), tTo = Math.min(m.t1 + margin / m.pw * spanT, o.to ?? Infinity);
  const cols = Math.ceil((m.pw + 2 * margin) / cell) + 2;
  const index = new Map<number, number>();
  const sx: number[] = [], sy: number[] = [], su: number[] = [], sw: number[] = [], ss: number[] = [], sc: number[] = [];
  for (const d of sets) {
    for (let i = lowerBound(d.t, d.n, tFrom); i < d.n && d.t[i]! < tTo; i++) {
      if (!dotShown(d.group[i]!, o.group)) continue;
      const x = (d.t[i]! - m.t0) / spanT * m.pw, y = (1 - (d.price[i]! - m.p0) / spanP) * m.ph;
      if (y < -margin || y > m.ph + margin) continue;
      const cx = Math.floor((x + margin) / cell), cy = Math.floor((y + margin) / cell), long = d.side[i]! > 0;
      const key = (cy * cols + cx) * 2 + (long ? 0 : 1);
      // A position of no value still has a place: it weighs as a dollar.
      const usd = d.usd[i]!, w = Math.max(usd, 1);
      let k = index.get(key);
      if (k === undefined) { k = su.length; index.set(key, k); sx.push(0); sy.push(0); su.push(0); sw.push(0); ss.push(long ? 1 : -1); sc.push(0); }
      sx[k]! += w * x; sy[k]! += w * y; sw[k]! += w; su[k]! += usd; sc[k]!++;
    }
  }
  const n = su.length, out: Merged = { n, x: new Float32Array(n), y: new Float32Array(n), usd: new Float64Array(n), side: new Int8Array(n), count: new Uint32Array(n) };
  for (let k = 0; k < n; k++) { out.x[k] = sx[k]! / sw[k]!; out.y[k] = sy[k]! / sw[k]!; out.usd[k] = su[k]!; out.side[k] = ss[k]!; out.count[k] = sc[k]!; }
  return out;
}
const emptyMerged = (): Merged => ({ n: 0, x: new Float32Array(0), y: new Float32Array(0), usd: new Float64Array(0), side: new Int8Array(0), count: new Uint32Array(0) });

/** The largest value among the merged dots inside the plot itself (the margin's left out): the size scale's full size, rescaled to each view. */
export function largestInPlot(d: Merged, pw: number, ph: number): number {
  let max = 0;
  for (let k = 0; k < d.n; k++) { const x = d.x[k]!, y = d.y[k]!; if (x >= 0 && x <= pw && y >= 0 && y <= ph && d.usd[k]! > max) max = d.usd[k]!; }
  return max;
}

/** A dot's radius on a square-root scale of its value (area in proportion to dollars), `max` drawn at `rMax`, never under `rMin`. */
export function radiusOf(usd: number, max: number, rMin: number, rMax: number): number {
  if (!(max > 0) || !(usd > 0)) return rMin;
  return Math.max(rMin, Math.min(rMax, rMax * Math.sqrt(usd / max)));
}

/** The dots of one block as a histogram of entry prices: `bins` rows from `lo` to `hi`, the longs' and the shorts' counts in each. */
export interface Histogram { lo: number; hi: number; longs: number[]; shorts: number[]; max: number; n: number }
/**
 * The entry prices of `group`'s dots opened within [from, to): the range from the 2nd to the 98th percentile (a stray entry far off does not
 * squeeze the rest into one row), padded a little, in `bins` rows; null without a dot.
 */
export function entryHistogram(sets: readonly PositionsDots[], group: PositionsGroup, from: number, to: number, bins = 13): Histogram | null {
  const prices: number[] = [], sides: number[] = [];
  for (const d of sets) for (let i = lowerBound(d.t, d.n, from); i < d.n && d.t[i]! < to; i++) if (dotShown(d.group[i]!, group)) { prices.push(d.price[i]!); sides.push(d.side[i]!); }
  if (!prices.length) return null;
  const sorted = [...prices].sort((a, b) => a - b);
  const q = (f: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(f * (sorted.length - 1))))]!;
  let lo = q(0.02), hi = q(0.98);
  const pad = Math.max((hi - lo) * 0.06, (lo + hi) / 2 * 0.0003);
  lo -= pad; hi += pad;
  const longs = new Array<number>(bins).fill(0), shorts = new Array<number>(bins).fill(0), step = (hi - lo) / bins;
  prices.forEach((p, i) => {
    const b = Math.floor((p - lo) / step);
    if (b < 0 || b >= bins) return;
    (sides[i]! > 0 ? longs : shorts)[b]!++;
  });
  return { lo, hi, longs, shorts, max: Math.max(1, ...longs, ...shorts), n: prices.length };
}
