import { BANDS } from '../size-history/model.ts';
import type { Print } from '../prints.ts';
import type { SizeBars } from './sizes.ts';
import type { FlowTrack } from './track.ts';

/**
 * What a row of the flow column draws on the map where its orders cannot be drawn one by one (Karl, 2026-12-17: only the three largest sizes changed
 * anything on the chart; the others left the map's own bubbles standing, which then read as theirs). Three days hold a hundred thousand orders of
 * $100K-500K, an answer carries five thousand, and none under $25K is recorded on its own; but the column holds what every size bought and sold in
 * each few minutes, since its lines are made of it. So those rows are drawn as a band along the price: over each slot of time it is in the colour of the
 * side that traded more, as wide as the difference, the step the row's line takes there. A band and not dots, which were tried first: a dot is an order
 * everywhere else on the map, so 150 sums of $100K-500K beside 500 orders of $5M read as fewer orders of the smaller size, which cannot be.
 * Pure (tests/app-cvd-row-sums.test.mts).
 *
 * One scale for every row of the view (`most`): twice the width is twice the money, in this row and in the next. The few widest of all are cut to one
 * width, or one flush would leave the rest a hairline.
 */
export interface RowSums {
  /** How long each slot is. */
  slotMs: number;
  /** The slots in which one side traded more, in order. */
  steps: readonly RowStep[];
  /** The difference the band's full width stands for. */
  most: number;
  /** What the row traded over the stretch, both sides, where that is known: how much of it its orders read make up. */
  gross: number | null;
}

/** One slot of the band, as the map places an order: the middle of the slot and the price then, `usd` the difference of the two sides; and where it begins and ends. */
export interface RowStep extends Print { from: number; to: number; p0: number; p1: number }

/** The fewest pixels of the map a slot is. */
const SLOT_PX = 4;
/** The lengths a slot may have, in minutes: each is said in a word. */
const SLOTS = [1, 2, 3, 5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 720, 1_440];
/** The share of all the rows' slots that are drawn in proportion, the largest over it cut. */
const PROPORTIONAL = 0.9;

/** The shortest slot made of whole bars of `barMs` that is wide enough on a map of `msPerPx`. */
export function slotOf(barMs: number, msPerPx: number): number {
  const whole = SLOTS.map(m => m * 60_000).filter(ms => ms >= barMs && ms % barMs === 0);
  return whole.find(ms => ms >= SLOT_PX * msPerPx) ?? whole[whole.length - 1] ?? barMs;
}
/** How long a slot is, in the words of the timeframes ("20m", "1h"). */
export const slotName = (ms: number): string => ms % 86_400_000 === 0 ? `${ms / 86_400_000}d` : ms % 3_600_000 === 0 ? `${ms / 3_600_000}h` : `${ms / 60_000}m`;

/** What the rows traded by slot over a stretch: the first slot's start, and for each row what it bought less what it sold in each, and all it traded. */
export interface Nets { t0: number; slotMs: number; rows: { net: Float64Array; gross: number | null }[] }
const empty = (count: number, slotMs: number, from: number, end: number): Nets => {
  const t0 = Math.floor(from / slotMs) * slotMs, n = Math.max(0, Math.ceil((end - t0) / slotMs));
  return { t0, slotMs, rows: Array.from({ length: count }, () => ({ net: new Float64Array(n), gross: 0 })) };
};

/**
 * The size bands' over [`from`, `end`), from the bars their lines are made of (`barMs` long, those that start in it, as the lines count them);
 * `replay`: only the bars that ended by then, or one would show what came after.
 */
export function bandNets(kinds: readonly SizeBars[], barMs: number, slotMs: number, from: number, end: number, replay = false): Nets {
  const out = empty(BANDS.length, slotMs, from, end), first = Math.floor(from / barMs) * barMs;
  for (const { bars } of kinds) for (const [t, bar] of bars) {
    if (t < first || t >= end || !bar.stats || (replay && t + barMs > end)) continue;
    const i = Math.max(0, Math.floor((t - out.t0) / slotMs)), { buy, sell } = bar.stats;
    BANDS.forEach(([lo, hi], band) => {
      const row = out.rows[band]!;
      for (let k = lo; k <= hi; k++) { row.net[i]! += buy[k]! - sell[k]!; row.gross! += buy[k]! + sell[k]!; }
    });
  }
  return out;
}

/** The same of rows that are markets added up (an exchange's, or all of them), from their running deltas. */
export function trackNets(rows: readonly (readonly FlowTrack[])[], slotMs: number, from: number, end: number): Nets {
  const out = empty(rows.length, slotMs, from, end), at = (ms: number): number => Math.floor(ms / 1000) - 1;
  rows.forEach((tracks, r) => {
    const row = out.rows[r]!;
    row.gross = null; // of every size, where the orders read are those of $25K and more
    for (const track of tracks) for (let i = 0; i < row.net.length; i++) {
      const a = track.settled(at(Math.max(from, out.t0 + i * slotMs))), b = track.settled(at(Math.min(end, out.t0 + (i + 1) * slotMs)));
      if (b > a) row.net[i]! += track.cumDelta(b) - track.cumDelta(a);
    }
  });
  return out;
}

/** The band of row `index`, each slot cut to the stretch and at the prices there; a gap where neither side traded more or no price is known. */
export function rowSums(nets: Nets, index: number, from: number, end: number, priceAt: (t: number) => number, id: string): RowSums {
  const { t0, slotMs, rows } = nets, row = rows[index]!, steps: RowStep[] = [], or = (price: number, other: number): number => price > 0 ? price : other;
  row.net.forEach((usd, i) => {
    const a = Math.max(from, t0 + i * slotMs), b = Math.min(end, t0 + (i + 1) * slotMs), t = (a + b) / 2, price = usd ? priceAt(t) : NaN;
    if (price > 0 && b > a) steps.push({ t, id, side: usd > 0 ? 'buy' : 'sell', price, usd: Math.abs(usd), from: a, to: b, p0: or(priceAt(a), price), p1: or(priceAt(b), price) });
  });
  const sizes = rows.flatMap(r => [...r.net]).map(Math.abs).filter(v => v > 0).sort((a, b) => a - b);
  return { slotMs, steps, most: sizes[Math.min(sizes.length - 1, Math.floor(PROPORTIONAL * sizes.length))] ?? 0, gross: row.gross };
}

/** The same band as before: what the map has placed stands. */
export const sameSums = (a: RowSums | null, b: RowSums): boolean => a !== null && a.slotMs === b.slotMs && a.most === b.most && a.gross === b.gross && a.steps.length === b.steps.length
  && a.steps.every((d, i) => { const e = b.steps[i]!; return d.usd === e.usd && d.side === e.side && d.from === e.from && d.to === e.to && d.price === e.price && d.p0 === e.p0 && d.p1 === e.p1; });

/** The band's full width, and its narrowest: a line, where the two sides traded about the same. */
const BAND_W = 11, BAND_MIN_W = 1.6;
/** How wide the band is for a difference of `usd`. */
export const bandWidth = (usd: number, most: number): number => Math.max(BAND_MIN_W, BAND_W * Math.min(1, most > 0 ? usd / most : 1));

/**
 * Whether the orders read of a size row stand for it: they make up a third of what it traded over the stretch, or more. Fewer would light its largest
 * few and say nothing of the rest. A row drawn as its orders stays so down to `KEPT_SHARE`, so a map that moves does not change it back and forth.
 * `reach`: the most an answer's worth of its orders can come to, which spares a question that cannot bring enough. `drawn`: it is drawn as its orders now.
 */
const ORDERS_SHARE = 1 / 3, KEPT_SHARE = 0.27;
const enough = (gross: number | null, usd: number, drawn: boolean): boolean => gross === null || usd >= (drawn ? KEPT_SHARE : ORDERS_SHARE) * gross;
export const couldStand = (gross: number | null, reach: number, drawn = false): boolean => enough(gross, reach, drawn);
export const ordersStand = (gross: number | null, held: number, count: number, drawn = false): boolean => count > 0 && enough(gross, held, drawn);
