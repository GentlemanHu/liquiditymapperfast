/**
 * Net exposure by PnL (Karl, 2026-12-09 and 12-11): the Long/Short pane's second view of Hyperliquid's BTC sides by HyperTracker's groups
 * (hl-sides.ts). At each reading, the profitable wallets' net (longs less shorts, in dollars) less the unprofitable wallets' net, as a share of
 * both groups' positions (longs plus shorts):
 *
 *     (net₊ − net₋) / (gross₊ + gross₋)
 *
 * \+ being the four profit bands and − the four loss bands. With live labels the bands hold every wallet, so it is the profitable wallets' net
 * over the whole open interest: their share of the longs less their share of the shorts. With the groups fixed it follows the wallets each group
 * held at an anchor, which shrink as they close.
 *
 * A bar is the mean of the readings inside it, on the UTC grid: 12 hours (00:00 and 12:00), or the drawn candle where that is longer (a daily
 * chart, the map's longer candles zoomed out). Never shorter: readings come about every half hour (every 4 hours in the rollup and for a
 * Monday's group), so shorter bars would be mostly empty. A bar that holds no reading is left empty, never carried from the one before, and
 * a stretch between two readings longer than a reading holds is a hole, never bridged. What it says is who held each side: nothing here has
 * been tested against where the price went.
 */
import type { HlCell, HlFixed, HlRow } from './hl-sides.ts';
import { HOLD_PERIODS } from './panes/ls-window.ts';

const HOUR = 3_600_000;
/** The shortest bar: 12 hours, on the UTC grid. */
export const NET_BAR_MS = 12 * HOUR;
/** The bar length for drawn candles of `drawnMs`: 12 hours, or the drawn candle where that is longer. */
export const netBarMs = (drawnMs: number): number => Math.max(NET_BAR_MS, drawnMs);

/** One group's dollars long and short at a reading. */
export interface NetSide { long: number; short: number }
/** One reading: when a page could first have shown it (`fetchedAt`), and the profitable (`pos`) and unprofitable (`neg`) groups' dollars. */
export interface NetReading { t: number; pos: NetSide; neg: NetSide }

const sideOf = (cells: readonly HlCell[]): NetSide => {
  let long = 0, short = 0;
  for (const c of cells) { long += c[2]; short += c[3]; }
  return { long, short };
};

/** The readings of the live labels: +PnL the four profit bands, −PnL the four loss bands, each snapshot as HyperTracker labelled it. */
export const netReadingsLive = (rows: readonly HlRow[]): NetReading[] =>
  rows.map(r => ({ t: r.fetchedAt, pos: sideOf(r.pnl.slice(0, 4)), neg: sideOf(r.pnl.slice(4)) }));

/** The readings of a fixed group's file: the wallets +PnL and −PnL held at the anchor, wherever their PnL has gone since. */
export const netReadingsFixed = (file: Pick<HlFixed, 'rows'>): NetReading[] =>
  file.rows.map(r => ({ t: r.fetchedAt, pos: sideOf([r.pos]), neg: sideOf([r.neg]) }));

/** A reading's difference, (net₊ − net₋) / (gross₊ + gross₋), a fraction from −1 to 1; null where neither group holds a position. */
export function spreadOf(r: NetReading): number | null {
  const gross = r.pos.long + r.pos.short + r.neg.long + r.neg.short;
  return gross > 0 ? ((r.pos.long - r.pos.short) - (r.neg.long - r.neg.short)) / gross : null;
}

/** A group's net as a share of its own positions, (longs − shorts) / (longs + shorts); null where it holds none. */
export const ownNet = (s: NetSide): number | null => s.long + s.short > 0 ? (s.long - s.short) / (s.long + s.short) : null;

/** A group over a bar's readings: the mean of its own net share (the readings where it held a position), of its positions and of its net dollars. */
export interface NetGroup { own: number | null; open: number; net: number }
/** One bar: its span, the mean difference of its readings, how many there were, whether it is the bar under way, and each group over the same readings. */
export interface NetBar { start: number; end: number; value: number; n: number; partial: boolean; pos: NetGroup; neg: NetGroup }

const groupOver = (sides: readonly NetSide[]): NetGroup => {
  let own = 0, owned = 0, open = 0, net = 0;
  for (const s of sides) {
    const o = ownNet(s);
    if (o !== null) { own += o; owned++; }
    open += s.long + s.short; net += s.long - s.short;
  }
  return { own: owned ? own / owned : null, open: open / sides.length, net: net / sides.length };
}

/**
 * The bars of `readings` (oldest first) of `barMs` on the UTC grid, oldest first, only those holding a reading with a difference (a reading
 * where neither group holds a position counts in none). Every figure of a bar is the mean over the same readings, so the table read at a bar
 * says what the bar is made of. `now`: the bar it falls in is the one under way (partial).
 */
export function netBars(readings: readonly NetReading[], barMs: number, now: number): NetBar[] {
  const out: NetBar[] = [];
  let start = NaN, values: number[] = [], pos: NetSide[] = [], neg: NetSide[] = [];
  const close = (): void => {
    if (!values.length) return;
    out.push({ start, end: start + barMs, value: values.reduce((a, b) => a + b, 0) / values.length, n: values.length, partial: start <= now && now < start + barMs, pos: groupOver(pos), neg: groupOver(neg) });
  };
  for (const r of readings) {
    const s = spreadOf(r);
    if (s === null) continue;
    const bar = Math.floor(r.t / barMs) * barMs;
    if (bar !== start) { close(); start = bar; values = []; pos = []; neg = []; }
    values.push(s); pos.push(r.pos); neg.push(r.neg);
  }
  close();
  return out;
}

/** The bar a time falls in, of `bars` (oldest first), or null where that bar holds no reading. */
export function netBarAt(bars: readonly NetBar[], time: number): NetBar | null {
  let lo = 0, hi = bars.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (bars[mid]!.start <= time) lo = mid + 1; else hi = mid; }
  const bar = bars[lo - 1];
  return bar && time < bar.end ? bar : null;
}

/**
 * The holes in `readings` (oldest first): each stretch between two readings further apart than a reading holds (`HOLD_PERIODS` periods, as a
 * line breaks), from the first to the second. Only between two readings: before the first and after the last is not a hole.
 */
export function netGaps(readings: readonly Pick<NetReading, 't'>[], periodMs: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [], hold = HOLD_PERIODS * periodMs;
  for (let i = 1; i < readings.length; i++) {
    const a = readings[i - 1]!.t, b = readings[i]!.t;
    if (b - a > hold) out.push({ from: a, to: b });
  }
  return out;
}

/** A stretch with no reading, and who left it out: the provider sent no snapshot there (`provider`), or it did and the groups were not recorded. */
export interface NetGap { from: number; to: number; provider: boolean }

/**
 * Who left each hole of `holes` (`netGaps`) out, read the way the Depth pane reads its liquidations' gaps (depth-gaps.ts; Karl, 2026-12-11: "if
 * it's a data provider issue, we should add the labels, just like we did for the depth chart"). A hole begins once the reading before it has
 * stood its hold. `snapshots`: the times of every HyperTracker snapshot on record (the live labels' readings, oldest first: the levels service
 * keeps every snapshot's sides, its outages filled since); null where the holes are those snapshots' own (the live labels), so every hole is the
 * provider's. Otherwise, inside a hole, where a snapshot on record stands (its hold) the snapshots came and the groups were not recorded; between
 * them none came. `held(from, to)`: whether every file the snapshots come from was read over that stretch: where not, a hole of the live labels
 * is not drawn (a day still loading is no gap) and one of fixed groups is theirs (nothing on record says the provider sent none). `range`: the
 * stretch the snapshots were read for; what falls outside it is cut off. `snapHoldMs`: how long a snapshot stands (its own series' hold, `holdMs`
 * where it is not given).
 */
export function netGapsBy(holes: readonly { from: number; to: number }[], holdMs: number, o: { snapshots: readonly number[] | null; held: (from: number, to: number) => boolean; range?: { lo: number; hi: number }; snapHoldMs?: number }): NetGap[] {
  const out: NetGap[] = [], lo = o.range?.lo ?? -Infinity, hi = o.range?.hi ?? Infinity, stands = o.snapHoldMs ?? holdMs;
  const add = (from: number, to: number, provider: boolean): void => {
    from = Math.max(from, lo); to = Math.min(to, hi);
    if (!(to > from)) return;
    const last = out[out.length - 1];
    if (last && last.to === from && last.provider === provider) last.to = to; else out.push({ from, to, provider });
  };
  for (const hole of holes) {
    const from = hole.from + holdMs, to = hole.to;
    if (!(to > from) || to <= lo || from >= hi) continue;
    if (!o.held(Math.max(hole.from, lo), Math.min(hole.to, hi))) { if (o.snapshots) add(from, to, false); continue; }
    if (!o.snapshots) { add(from, to, true); continue; }
    const times = o.snapshots;
    let i = 0, top = times.length;
    while (i < top) { const mid = (i + top) >>> 1; if (times[mid]! + stands <= from) i = mid + 1; else top = mid; }
    let at = from;
    for (; i < times.length && times[i]! < to; i++) {
      const a = Math.max(at, times[i]!), b = Math.min(to, times[i]! + stands);
      if (!(b > a)) continue;
      if (a > at) add(at, a, true);
      add(a, b, false);
      at = b;
    }
    if (to > at) add(at, to, true);
  }
  return out;
}

/** Within this many percentage points the two sides are about even: a sentence says so instead of naming one. */
export const NET_EVEN = 0.01;

/**
 * Which way the bar leans, in a sentence's terms (pure): with live labels the bar's own sign (the profitable wallets' share of the longs against
 * their share of the shorts); with fixed groups each group's own net side, and where both lean one way, which leans further by its own
 * positions. The words are the pane's (`netSentence`).
 */
export type NetLean =
  | { live: true; lead: 1 | -1 | 0 }
  | { live: false; pos: 1 | -1; neg: 1 | -1; further: 'pos' | 'neg' | 'even' };

export function netLean(bar: Pick<NetBar, 'value' | 'pos' | 'neg'>, live: boolean): NetLean | null {
  if (live) return { live: true, lead: Math.abs(bar.value) < NET_EVEN ? 0 : bar.value > 0 ? 1 : -1 };
  const a = bar.pos.own, b = bar.neg.own;
  if (a === null || b === null) return null;
  const pos = a >= 0 ? 1 : -1, neg = b >= 0 ? 1 : -1;
  return { live: false, pos, neg, further: pos !== neg || Math.abs(a - b) < NET_EVEN ? 'even' : Math.abs(a) > Math.abs(b) ? 'pos' : 'neg' };
}
