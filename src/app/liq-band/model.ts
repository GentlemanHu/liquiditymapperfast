/**
 * A stretch of prices selected on the level stripes or the columns beside the map (Karl, 2026-12-08: select the stripes or the column and get
 * "a beautiful pop-up tailored to this data type"): what would be set off as price walks through it, column by column. Pure; the pop-up and the
 * chart's highlight are `select.ts`.
 *
 * Everything is a walk from the price's side: a stretch above the price is entered at its foot, one below it at its top, and a stretch the price
 * is inside is two walks, up and down, never added together. The sums are the liquidation column's own (`standingBelow`), so the pop-up and the
 * column's reading at the pointer agree.
 */
import { standingBelow, type LiqLevels, type LiqStanding, type Taken } from '../liq-levels.ts';
import { groupName, kindName, type LiqCurve } from '../liq-view.ts';
import type { LiqGroup } from '../liq-url.ts';
import { levelsOrderSide, type OrderSide } from '../order-side.ts';
import { BALANCED_RATIO, ratioWords } from '../mirror.ts';
import { t } from '../i18n.ts';

/** What a column holds: a kind of level, or the order book's resting orders. */
export type BandKind = LiqCurve | 'book';
/** One column as it is drawn: `group` is null for the order book. */
export interface BandColumn { key: string; kind: BandKind; group: LiqGroup | null }
/** What stands in a column: `usd` lays the picture out, `said` is in the page's units (units.ts). */
export interface BandRead { usd: LiqStanding; said: LiqStanding }

export type Way = 'up' | 'down';
/** One walk of price into the selection: entered at `near`, left at `far`. */
export interface Walk { way: Way; near: number; far: number }

/** The walks a selection is: one, or two where the price is inside it (the one up first). */
export function walksOf(lo: number, hi: number, price: number): Walk[] {
  if (!(hi > lo) || !(price > 0)) return [];
  if (price <= lo) return [{ way: 'up', near: lo, far: hi }];
  if (price >= hi) return [{ way: 'down', near: hi, far: lo }];
  return [{ way: 'up', near: price, far: hi }, { way: 'down', near: price, far: lo }];
}

/** The levels a walk meets: the array above the price going up, the one below it going down (liq-levels.ts). */
const arrayOf = (way: Way): 'long' | 'short' => way === 'up' ? 'short' : 'long';
/** What stands between two prices on a walk's side. */
export function between(s: LiqStanding, way: Way, a: number, b: number): number {
  const side = arrayOf(way);
  return Math.max(0, standingBelow(s, side, Math.max(a, b)) - standingBelow(s, side, Math.min(a, b)));
}
/** What a walk has met once it reached `at` (cut to the walk). */
export const metBy = (s: LiqStanding, w: Walk, at: number): number => between(s, w.way, w.near, within(w, at));
/** A price cut to a walk. */
export const within = (w: Walk, at: number): number => Math.min(Math.max(at, Math.min(w.near, w.far)), Math.max(w.near, w.far));
/** The price a share (0..1) of the walk along. */
export const along = (w: Walk, share: number): number => w.near + (w.far - w.near) * Math.min(1, Math.max(0, share));

/** What the orders a walk sets off do: the buy or the sell colour (order-side.ts; the book's asks sell and its bids buy). */
export const walkSide = (kind: BandKind, way: Way): OrderSide => kind === 'book' ? (way === 'up' ? 'sell' : 'buy') : levelsOrderSide(kind, arrayOf(way));

/** A column's running sum along a walk at `n` + 1 evenly spaced prices, from 0 where it is entered. */
export function curve(s: LiqStanding, w: Walk, n: number): Float64Array {
  const out = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) out[i] = metBy(s, w, along(w, i / n));
  return out;
}

/** One large position (or order) a walk meets: the $10 bin it sits in, its dollars and itself in the page's units. */
export interface BigOne { lo: number; hi: number; usd: number; said: number }
/** The largest of a walk: at most `BIG_ONES` of them, nearest the price first, out of `count` positions or orders, and the least share of the walk's dollars they hold (percent). */
export interface Big { ones: BigOne[]; count: number; share: number }
export const BIG_ONES = 3;

/**
 * The few positions that hold most of a walk's levels (Karl, 2026-12-08: the running sum alone says nothing the hover does not). A file gives
 * each bin's one largest, so these are the largest of the bins' largest: two large ones in one bin count once, hence "at least". Left out
 * are a bin the selection cuts or price has begun to take (its largest may be gone) and one whose largest is not known (`subtractLevels`). Null
 * where there is nothing to say: no more positions than would be named.
 */
export function bigOnes(levels: LiqLevels, taken: { long: Taken; short: Taken } | null, said: LiqLevels, s: LiqStanding, w: Walk): Big | null {
  const side = arrayOf(w.way), tops = side === 'long' ? levels.longTop : levels.shortTop, saidTops = side === 'long' ? said.longTop : said.shortTop, wallets = side === 'long' ? levels.longWallets : levels.shortWallets;
  const a = Math.min(w.near, w.far), b = Math.max(w.near, w.far), all: BigOne[] = [];
  let count = 0;
  for (let i = 0; i < levels.k.length; i++) {
    const lo = levels.k[i]! * levels.step, hi = lo + levels.step;
    if (hi <= a || lo >= b || (taken?.[side].frac[i] ?? 0) >= 1) continue;
    count += wallets[i]!;
    if (lo >= a && hi <= b && !((taken?.[side].frac[i] ?? 0) > 0) && tops[i]! > 0) all.push({ lo, hi, usd: tops[i]!, said: saidTops[i]! });
  }
  const total = between(s, w.way, w.near, w.far), ones = all.sort((x, y) => y.usd - x.usd).slice(0, BIG_ONES);
  if (!ones.length || count <= BIG_ONES || !(total > 0)) return null;
  const share = Math.min(100, Math.floor(100 * ones.reduce((n, x) => n + x.usd, 0) / total));
  return { ones: ones.sort((x, y) => w.way === 'up' ? x.lo - y.lo : y.lo - x.lo), count, share };
}
/** What the large ones come to, in words. */
export function bigWords(kind: BandKind, big: Big): string {
  const v = { share: String(big.share), n: String(big.ones.length), total: big.count.toLocaleString('en-US') };
  return kind === 'liq' ? t('At least {share}% is in {n} of the {total} positions', v)
    : kind === 'both' ? t('At least {share}% is in {n} of the {total} positions and orders', v)
    : t('At least {share}% is in {n} of the {total} orders', v);
}

/** What a column is called beside the others: its group where they differ in it, its kind where they differ in that, both, or its kind alone. */
export function columnName(c: BandColumn, all: readonly BandColumn[]): string {
  if (c.kind === 'book') return t('Order book');
  const groups = new Set(all.map(x => x.group)), kinds = new Set(all.map(x => x.kind)), who = c.group ? groupName(c.group) : '';
  if (groups.size > 1 && kinds.size > 1) return `${who} · ${kindName(c.kind)}`;
  return groups.size > 1 ? who : kindName(c.kind);
}

/** What a walk sets off, in words, around the amount: what happens to it. */
export function metWords(kind: BandKind, way: Way): { before: string; after: string } {
  const up = way === 'up';
  const text = kind === 'book' ? (up ? t('{amount} of asks in the books') : t('{amount} of bids in the books'))
    : kind === 'takes' ? t('{amount} of take profits filled')
    : kind === 'stops' ? t('{amount} of stops triggered')
    : kind === 'both' ? (up ? t('{amount} of shorts liquidated or stopped out') : t('{amount} of longs liquidated or stopped out'))
    : up ? t('{amount} of shorts liquidated') : t('{amount} of longs liquidated');
  const at = text.indexOf('{amount}');
  return at < 0 ? { before: '', after: text } : { before: text.slice(0, at), after: text.slice(at + 8) };
}

/** One column's total on a walk. */
export interface Total { column: BandColumn; name: string; value: number }
/** A group's share of everyone's levels of the same kind, in percent, where both are there; else null. */
export function shareOfEveryone(x: Total, totals: readonly Total[]): number | null {
  const all = x.column.group === 'all' ? undefined : totals.find(o => o.column.group === 'all' && o.column.kind === x.column.kind);
  return all && all.value > 0 ? Math.min(100, Math.round(100 * x.value / all.value)) : null;
}
/**
 * What two columns say of each other, or '' where it would say nothing true: the +PnL and the −PnL traders, who are nobody in common, a ratio with the larger named first; kinds of one group the larger kind's lead.
 */
export function compareWords(totals: readonly Total[]): string {
  const held = totals.filter(x => x.value > 0);
  if (held.length < 2) return '';
  // A group beside everyone is inside it: its share is said on its own line (`shareOfEveryone`).
  if (held.length !== 2 || held.some(x => shareOfEveryone(x, held) !== null)) return '';
  const [a, b] = held[0]!.value >= held[1]!.value ? [held[0]!, held[1]!] : [held[1]!, held[0]!];
  const sameKind = a.column.kind === b.column.kind, sameGroup = a.column.group === b.column.group;
  if (!sameKind && !sameGroup) return '';
  // Liq + stops beside liquidations or stops alone holds the same levels twice.
  if (!sameKind && (a.column.kind === 'both' || b.column.kind === 'both') && a.column.kind !== 'takes' && b.column.kind !== 'takes') return '';
  if (a.value / b.value < BALANCED_RATIO) return t('About even');
  return t('{leader}: {ratio} as much as {other}', { leader: a.name, ratio: ratioWords(a.value, b.value), other: b.name });
}

/** The columns a drag across the chart crossed: every one whose width it touched, the one it began on always, each once. */
export function crossed<T extends { key: string; x0: number; x1: number }>(regions: readonly T[], a: number, b: number): T[] {
  const lo = Math.min(a, b), hi = Math.max(a, b), out: T[] = [];
  for (const r of regions) if (r.x1 > lo && r.x0 <= hi && !out.some(o => o.key === r.key)) out.push(r);
  return out;
}
