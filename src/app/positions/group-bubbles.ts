/**
 * Which of the map's trade bubbles were a trader group's market orders (Plus, BTC on Hyperliquid): while a group is pointed at or chosen, in the
 * Groups pop-up or in a lane of Market orders (its bars, its name, its row in the table), its bubbles stand out on the map and the rest step back
 * (HeatPane `bubblesLit`). One state for all of them (`GroupBubbles.say`): what is pointed at goes before what is held, the pop-up before the lanes.
 * A bar clicked in Market orders lights that group's orders inside that bar alone (`LitAt.only`; Karl, 2026-12-12), and is held before anything else.
 *
 * A bubble is an order's time, side, price and size, with nobody's name on it, and nothing here asks for one. What is known is how much each
 * group bought and sold at market in each minute (live-flows.ts), so an order is held against its own minute and side, by arithmetic alone:
 * - **sure** (theirs): the group traded that much in the minute and no other group did, or everyone else together traded less than half of it.
 * - **could** (possibly theirs): the group traded that much, and so did others.
 * - **not** (not theirs): the group traded less than the order's size.
 * - **unknown**: another exchange's order, or a minute whose figures are not held, not finished, or were not recorded from end to end.
 * The traders in no group (`other`) count as one more group: an order may always have been theirs. +PnL and −PnL are their four groups together.
 * Everyone is every order of Hyperliquid's: they stand out from the other exchanges', and nothing is said of a group.
 *
 * **Account size never points at one order** (Karl, 2026-12-12). A group by account size (its bands and its traders in none) is matched to whole
 * stretches of a quarter of an hour by the clock, whatever the bars or the pointer: where it did more than half of the buying, or of the selling,
 * every order of that side in the stretch lights alike, and nothing is said of any one of them (`judgeStretch`). That is a promise about orders
 * alone. `judge` is the one gate: a pick by size has no answer about its order's minute, wherever it is asked.
 *
 * Where the arithmetic can be wrong: the exchange now and then fills several traders' orders in one transaction (stop orders set off together),
 * and the page draws that as one order, so "no other group traded that much" can name the wrong group. It was rare when held against the
 * exchange's public fills (`Research_Findings.md`), and the words are "theirs", never "for certain".
 *
 * The rows are whole dollars a cell, so sums are compared with `TOLERANCE_USD` to spare. An order and its minute's row are cut from the same
 * trades by the same exchange clock.
 */
import { t, tn } from '../i18n.ts';
import type { InfoLine } from '../infobox.ts';
import { traderName } from '../hl-sides.ts';
import { cellBought, cellOfGroup, cellSold, sameLiveFlowPick, type LiveFlowDataView, type LiveFlowPick, type LiveFlowRow } from '../live-flows.ts';
import type { Print } from '../prints.ts';
import { clock } from '../format.ts';

/** The one market the groups' figures are of. */
export const GROUP_BUBBLES_ID = 'hyperliquid:BTC-PERP';
/** A row's cells are rounded one by one to the dollar (18 of them, the remainder in `other`): how far a sum and an order's size may disagree. */
export const TOLERANCE_USD = 20;
const MIN = 60_000;
/** The live tail applies a trade some two seconds after it happened: a minute is read once the tail is this far past its end. */
const SETTLED_MS = 5_000;

/** Every order of Hyperliquid's, whoever's: no minute is read for it and nothing is said of a group. */
export const isEveryone = (pick: LiveFlowPick | null): boolean => pick?.kind === 'preset' && pick.group === 'all';

export type Standing = 'sure' | 'could' | 'not' | 'unknown';
export interface Verdict {
  is: Standing;
  /**
   * Why, for the bubble's box: `one` no other group traded that much; `most` everyone else together under half of it; `others` (`groups` other
   * groups that large); `less`; `each` where the pick is several groups and none of them alone traded that much; `venue`; `minute`; `all` (Everyone);
   * `side` the other side than the one lit; `bar` outside the bar clicked. By account size: `stretch` the group did most of its stretch's side (the
   * order may be anyone's), `quiet` the stretch is not lit, `open` its figures are not all known.
   */
  why: 'one' | 'most' | 'others' | 'less' | 'each' | 'venue' | 'minute' | 'all' | 'side' | 'bar' | 'stretch' | 'quiet' | 'open';
  groups?: number;
}
const VENUE: Verdict = { is: 'unknown', why: 'venue' }, MINUTE: Verdict = { is: 'unknown', why: 'minute' }, LESS: Verdict = { is: 'not', why: 'less' };
const ONE: Verdict = { is: 'sure', why: 'one' }, MOST: Verdict = { is: 'sure', why: 'most' }, ALL: Verdict = { is: 'sure', why: 'all' };
const SIDE: Verdict = { is: 'not', why: 'side' }, OUTSIDE: Verdict = { is: 'not', why: 'bar' };
// Filled in one piece it is one trader's order, so none of those groups'; in several pieces it may be the orders of a few of them.
const EACH: Verdict = { is: 'not', why: 'each' }, EACH_MAY: Verdict = { is: 'could', why: 'each' };

/** The minutes an order can be held against, by their start: recorded from end to end and finished. A finished minute of the tail replaces a day file's. */
export function wholeMinutes(data: Pick<LiveFlowDataView, 'dayRows' | 'tailRows' | 'tailAt'>): Map<number, LiveFlowRow> {
  const out = new Map<number, LiveFlowRow>();
  for (const r of data.dayRows) if (r.coverMs >= MIN) out.set(r.t, r);
  if (data.tailAt !== null) for (const r of data.tailRows) if (r.t + MIN + SETTLED_MS <= data.tailAt) { if (r.coverMs >= MIN) out.set(r.t, r); else out.delete(r.t); }
  return out;
}

/** The stretch a group by account size is matched in, by the clock: one that followed the bars or the pointer could be narrowed to an order. */
export const STRETCH_MS = 15 * MIN;
/** Whether `pick` is matched to whole stretches, never to an order: the groups by account size. */
export const byStretch = (pick: LiveFlowPick | null): boolean => pick !== null && pick.kind !== 'preset' && pick.split === 'size';
const stretchOf = (t: number): number => Math.floor(t / STRETCH_MS) * STRETCH_MS;
const STRETCH: Verdict = { is: 'could', why: 'stretch' }, QUIET: Verdict = { is: 'not', why: 'quiet' }, OPEN: Verdict = { is: 'unknown', why: 'open' };

/**
 * What is said of every order of one side in the stretch from `from`: lit where the group did more than half of it. Not where its largest minute is
 * more than everyone else did in the whole stretch: only there can one order be so large that nobody else can have placed it, and "they did most
 * of it" would name its trader. Such a stretch reads as any other that is not lit (`quiet`); said apart, the reason would name the order.
 */
export function judgeStretch(minutes: ReadonlyMap<number, LiveFlowRow>, from: number, buy: boolean, pick: LiveFlowPick): Verdict {
  const side = buy ? cellBought : cellSold;
  let own = 0, all = 0, largest = 0;
  for (let t = from; t < from + STRETCH_MS; t += MIN) {
    const row = minutes.get(t);
    // A stretch short of a minute, or still under way, is a finer one in disguise.
    if (!row) return OPEN;
    const usd = side(cellOfGroup(row, pick));
    own += usd; largest = Math.max(largest, usd); all += side(cellOfGroup(row, { kind: 'other', split: 'size' }));
    for (const band of row.size) all += side(band);
  }
  return own * 2 > all && largest <= all - own ? STRETCH : QUIET;
}

/** How `print` stands to the group `pick`, held against its minute's row in `minutes` (not there: that minute is not held whole), or its stretch's. */
export function judge(print: Print, minutes: ReadonlyMap<number, LiveFlowRow>, pick: LiveFlowPick): Verdict {
  if (print.id !== GROUP_BUBBLES_ID) return VENUE;
  if (isEveryone(pick)) return ALL;
  if (byStretch(pick)) return judgeStretch(minutes, stretchOf(print.t), print.side === 'buy', pick);
  const row = minutes.get(Math.floor(print.t / MIN) * MIN);
  if (!row) return MINUTE;
  const side = print.side === 'buy' ? cellBought : cellSold, size = print.usd - TOLERANCE_USD;
  // The pick's own groups among the nine of its split (the eight bands, then the traders in none); a preset is four bands together.
  const bands = row.pnl, split = 'pnl';
  const mine = (i: number): boolean => pick.kind === 'preset' ? i < 8 && (pick.group === 'profitable') === i < 4 : pick.kind === 'band' ? i === pick.index : i === 8;
  let own = 0, others = 0, largeOwn = 0, largeOthers = 0;
  for (let i = 0; i < 9; i++) {
    const usd = side(i < 8 ? bands[i]! : cellOfGroup(row, { kind: 'other', split })), large = usd >= size;
    if (mine(i)) { own += usd; if (large) largeOwn++; } else { others += usd; if (large) largeOthers++; }
  }
  // More than everyone traded: the row is not of the same trades after all, and says nothing.
  if (own + others < size) return MINUTE;
  if (others + TOLERANCE_USD < print.usd / 2) return MOST;
  if (own < size) return LESS;
  if (largeOwn === 0) return print.n === undefined ? EACH : EACH_MAY;
  return largeOthers > 0 ? { is: 'could', why: 'others', groups: largeOthers } : ONE;
}

const NO_MINUTES: ReadonlyMap<number, LiveFlowRow> = new Map();
/** What the rest of the page reads of live-flows.ts's reader. */
export interface MinuteSource { readonly historyVersion: number; readonly tailAt: number | null; dataView(): LiveFlowDataView }

/** The bubbles drawn while a group is lit: Hyperliquid's, and how they stand to the group. */
export interface LitCounts { orders: number; sure: number; could: number; unknown: number }
/** The order they are drawn in, the certain over all; one under the pointer answers before any of a lower rank. */
export const LIT_RANK: Readonly<Record<Standing, number>> = { not: 0, unknown: 0, could: 1, sure: 2 };
export function litCounts(lit: Pick<GroupBubbles, 'of'>, drawn: readonly { print: Print }[]): LitCounts {
  const n: LitCounts = { orders: 0, sure: 0, could: 0, unknown: 0 };
  // Of the bar clicked its own orders alone: "none" there is none of them.
  for (const { print } of drawn) if (print.id === GROUP_BUBBLES_ID) { const { is, why } = lit.of(print); if (why === 'bar') continue; n.orders++; if (is !== 'not') n[is]++; }
  return n;
}

/** What the pop-up says of them, before any count: `off` the bubbles are switched off; `reading`, `failed` the minutes are not here (yet). */
export type LitState = 'off' | 'reading' | 'failed' | 'ready';

/** Who says which group is lit: the Groups pop-up, Market orders (its lanes and its table). */
export type LitBy = 'panel' | 'lanes';
const LIT_BY: readonly LitBy[] = ['panel', 'lanes'];
/**
 * What is pointed at, or held lit: a group, one side of it (1 its buys, -1 its sells; a cell of the table), and the bar read there, whose orders
 * are ringed again. `only`: that bar was clicked, and its orders alone are lit, the group's others stepping back with the rest.
 */
export interface LitAt { pick: LiveFlowPick; side?: 1 | -1 | 0; bar?: { from: number; to: number } | null; only?: boolean }

/**
 * The group lit and the standing of every order the map asks about, worked out once an order: kept while the group and the rows stay the same,
 * so neither a frame nor the pointer works anything out again.
 */
export class GroupBubbles {
  #pick: LiveFlowPick | null = null;
  #side: 1 | -1 | 0 = 0;
  #rows: { key: string; minutes: Map<number, LiveFlowRow> } | null = null;
  #held = new Map<Print, Verdict>();
  /** By account size: what is said of each stretch's buys (its start) and sells (its start + 1). */
  #stretches = new Map<number, Verdict>();
  #generation = 0;
  #counts: LitCounts | null = null;
  /** Told when what is drawn of the lit group changed: the pop-up's line says it. */
  onCounts: (() => void) | null = null;

  constructor(private readonly flows: MinuteSource) {}

  readonly #said: Record<LitBy, { at: LitAt | null; held: LitAt | null }> = { panel: { at: null, held: null }, lanes: { at: null, held: null } };
  #bar: { from: number; to: number } | null = null;
  #only = false;
  /** Told when the bar ringed again is another one while the group stays: the map's pointer layer alone draws it. */
  onBar: (() => void) | null = null;
  /**
   * What `by` points at and what it holds lit meanwhile (pressed, shown alone, locked, a bar clicked); null: nothing. True when other orders are
   * lit than before (another group, a side of it, a bar clicked): pointing along one lane changes nothing but the bar ringed. A bar clicked goes
   * before whatever else is held: the pop-up's group is lit for as long as the pop-up is open, and the click would have shown nothing beside it.
   * By account size a bar is the whole stretches it is in: a bar of a minute would otherwise point at that minute's orders.
   */
  say(by: LitBy, at: LitAt | null, held: LitAt | null = null): boolean {
    this.#said[by] = { at, held };
    const kept = LIT_BY.map(b => this.#said[b].held);
    const first = LIT_BY.map(b => this.#said[b].at).find(p => p !== null) ?? kept.find(p => p?.only) ?? kept.find(p => p !== null) ?? null;
    const pick = first?.pick ?? null, side = first?.side ?? 0, read = first?.bar ?? null;
    const bar = read && byStretch(pick) ? { from: stretchOf(read.from), to: stretchOf(read.to + STRETCH_MS - 1) } : read, only = bar !== null && first?.only === true;
    const moved = bar?.from !== this.#bar?.from || bar?.to !== this.#bar?.to;
    this.#bar = bar;
    if (side === this.#side && only === this.#only && !(only && moved) && sameLiveFlowPick(pick, this.#pick)) { if (moved) this.onBar?.(); return false; }
    this.#pick = pick; this.#side = side; this.#only = only; this.#counts = null;
    this.#forget();
    return true;
  }
  get pick(): LiveFlowPick | null { return this.#pick; }
  /** The bar pointed at or clicked, whose orders are ringed again; null: none. */
  get bar(): { from: number; to: number } | null { return this.#bar; }
  /** Whether that bar was clicked: its orders alone are lit. */
  get only(): boolean { return this.#only; }
  #forget(): void { this.#held = new Map(); this.#stretches = new Map(); this.#generation++; }

  /** What the standings rest on: the day files, and the last minute the live tail has finished (not its every reading, ten seconds apart). */
  #rowsKey(): string { const { historyVersion, tailAt } = this.flows; return `${historyVersion}|${tailAt === null ? '' : Math.floor((tailAt - SETTLED_MS) / MIN)}`; }
  /** Whether the lit group's standings may be others now than the map drew: a minute ended, or a day file came. */
  get stale(): boolean { return this.#pick !== null && !isEveryone(this.#pick) && this.#rows?.key !== this.#rowsKey(); }

  /** Read the rows again if they changed; a number that changes with every standing (the map's caches are keyed on it). */
  refresh(): number {
    if (this.stale) { this.#rows = { key: this.#rowsKey(), minutes: wholeMinutes(this.flows.dataView()) }; this.#forget(); }
    return this.#generation;
  }

  of(print: Print): Verdict {
    if (this.#pick && this.#only && print.id === GROUP_BUBBLES_ID && (print.t < this.#bar!.from || print.t >= this.#bar!.to)) return OUTSIDE;
    return this.said(print);
  }
  /** How the order stands to the group wherever it is, for its box: outside the bar clicked too. */
  said(print: Print): Verdict {
    if (!this.#pick) return MINUTE;
    if (this.#side && print.id === GROUP_BUBBLES_ID && (print.side === 'buy') !== this.#side > 0) return SIDE;
    let held = this.#held.get(print);
    if (!held) {
      const minutes = this.#rows?.minutes ?? NO_MINUTES;
      if (byStretch(this.#pick) && print.id === GROUP_BUBBLES_ID) {
        const key = stretchOf(print.t) + (print.side === 'buy' ? 0 : 1);
        held = this.#stretches.get(key);
        if (!held) this.#stretches.set(key, held = judge(print, minutes, this.#pick));
      } else held = judge(print, minutes, this.#pick);
      this.#held.set(print, held);
    }
    return held;
  }

  /** What the map drew of the lit group; tells the pop-up when it is other than before. */
  drew(counts: LitCounts): void {
    const was = this.#counts;
    if (was && was.orders === counts.orders && was.sure === counts.sure && was.could === counts.could && was.unknown === counts.unknown) return;
    this.#counts = counts;
    this.onCounts?.();
  }
  get counts(): LitCounts | null { return this.#counts; }
}

/* ----------------------------------------------------------------- words -- */

/** The name of a lit group as the pop-up has it. */
export const litName = (pick: LiveFlowPick): string => pick.kind === 'band' ? traderName(pick.key) : pick.kind === 'other' ? t('Unlabelled') : pick.group === 'all' ? t('Everyone') : pick.group === 'profitable' ? t('+PnL') : t('−PnL');

const stretchRule = (): string => t('By account size only whole 15-minute stretches light, where the group did more than half of the buying or of the selling.');
const stretchOpen = (): string => t('What each group traded in those 15 minutes is not known, or they have not ended yet.');

/** The pop-up's line: what is lit on the map, never more than is drawn; null until the map has drawn this group's. */
export function litText(pick: LiveFlowPick, state: LitState, counts: LitCounts | null): string | null {
  if (state === 'off') return t('Trades is off, so no market orders are drawn on the chart. Switch it on and this group\'s stand out.');
  // A day's file that could not be read says nothing of the minutes that were: what they light is said as ever, the rest as not known.
  if (state === 'failed' && (!counts || counts.unknown === counts.orders)) return t('This group\'s market orders could not be read, so none stand out on the chart.');
  if (!counts) return null;
  if (!counts.orders) return t('None of Hyperliquid\'s market orders are drawn here, and only those can be matched to a group.');
  const { orders, sure, could, unknown } = counts;
  if (isEveryone(pick)) return t('Everyone · Hyperliquid\'s market orders stand out on the chart: {n}.', { n: sure });
  if (unknown === orders) return state === 'reading' ? t('Reading this group\'s market orders…') : byStretch(pick) ? stretchOpen() : t('It is not recorded which group placed the market orders drawn here.');
  const group = litName(pick), only = t('Only Hyperliquid\'s can be matched to a group.');
  if (byStretch(pick)) return could ? t('{group} · market orders lit on the chart: {n}. They are everyone\'s in the 15-minute stretches where this group did more than half of the buying or of the selling.', { group, n: could })
    : `${t('{group} · nothing lit on the chart.', { group })} ${stretchRule()}`;
  if (!sure && !could && !unknown) return `${t('{group} · none of the market orders on the chart.', { group })} ${only}`;
  return `${unknown ? t('{group} · market orders lit on the chart: {sure} theirs, {could} possibly theirs, {unknown} not known.', { group, sure, could, unknown })
    : t('{group} · market orders lit on the chart: {sure} theirs, {could} possibly theirs.', { group, sure, could })} ${only}`;
}

/** The lines a bubble's box adds while a group is lit: the group with the answer, and why (none for Everyone: nothing is said of a group). */
export function litLines(print: Print, pick: LiveFlowPick, verdict: Verdict): InfoLine[] {
  if (isEveryone(pick) || verdict.why === 'side') return [];
  const buy = print.side === 'buy', { why, groups = 1 } = verdict;
  if (why === 'stretch' || why === 'quiet' || why === 'open') {
    const from = stretchOf(print.t), at = { from: clock(from), to: clock(from + STRETCH_MS) };
    const said = why === 'open' ? t('Not known') : why === 'quiet' ? t('Not lit') : buy ? t('Most of the buying') : t('Most of the selling');
    const reason = why === 'open' ? stretchOpen() : why === 'quiet' ? stretchRule()
      : buy ? t('This group did more than half of the buying from {from} to {to}. Which orders were its own is not said.', at) : t('This group did more than half of the selling from {from} to {to}. Which orders were its own is not said.', at);
    return [{ label: litName(pick), text: said, rule: true }, { text: reason, color: 'muted', wrap: true }];
  }
  const answer = verdict.is === 'sure' ? t('Theirs') : verdict.is === 'could' ? t('Possibly theirs') : verdict.is === 'not' ? t('Not theirs') : t('Not known');
  const reason = why === 'venue' ? t('Only Hyperliquid\'s orders can be matched to a group.')
    : why === 'minute' ? t('What each group traded in that minute is not known.')
    : why === 'less' ? (buy ? t('The group bought less than this in that minute.') : t('The group sold less than this in that minute.'))
    : why === 'each' ? (buy ? t('None of its groups alone bought this much in that minute.') : t('None of its groups alone sold this much in that minute.'))
    : why === 'most' ? (buy ? t('Everyone else together bought less than half this much in that minute.') : t('Everyone else together sold less than half this much in that minute.'))
    : why === 'one' ? (buy ? t('No other group bought this much in that minute.') : t('No other group sold this much in that minute.'))
    : buy ? tn(groups, '{n} other group bought at least this much in that minute.', '{n} other groups bought at least this much in that minute.') : tn(groups, '{n} other group sold at least this much in that minute.', '{n} other groups sold at least this much in that minute.');
  return [{ label: litName(pick), text: answer, bold: verdict.is === 'sure', rule: true }, { text: reason, color: 'muted', wrap: true }];
}
