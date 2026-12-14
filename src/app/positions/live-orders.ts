/**
 * Hyperliquid's large market orders told apart within seconds (Karl, 2026-12-13: a bubble "gets its label on the spot"), as the levels service
 * serves them (hlm-levels `live_orders.rs`), checked at the boundary: what each order did to its trader's position (opened, added to, reduced,
 * closed or turned it round), which of the eight groups by all-time profit the trader is in, and the positions those orders opened, followed from
 * fill to fill until they close.
 *
 * - `positions-live.json`: the last half hour, read every ten seconds while the view reaches the present. `positions-live/<D>.json`: a UTC day's, written
 *   every few minutes, for the view's older part. `{v, coin, at, since, floor, holes, order, orders, position, positions}`, the fields read by name.
 * - An order is a bubble of the map by the moment of its first fill and its side, as both put an order's fills together (`labelOf`); of several at one
 *   moment, the one worth the same. One of several traders in one transaction says how many, and no more. A bubble without an order (smaller than `floor`, a hole in the trades) keeps its box as it was.
 * - A position stands on the chart at once as a circle of its own (`dots`), at its own moment and price. When HyperTracker's next check finds it too, its circle
 *   there gives way to this one (`seenTwice`), so a position is never drawn twice; once it is no longer followed here, the check's takes its place again.
 *
 * Nothing here names a wallet or tells its account's size, leverage or liquidation price.
 */
import { BANDS, DAY_MS, DOT_GROUP, dayStartOf, dayText, lowerTime, type Life, type LifeStep, type PositionsDots } from './format.ts';
import type { LivesReads } from './lives-source.ts';
import { FAILED_WAIT_MS, MISSING_WAIT_MS } from './source.ts';

const FORMAT = 1;
/** What an order did to its trader's position, by the file's number. */
export const DID = ['opened', 'added', 'reduced', 'closed', 'turned', 'several'] as const;
export type Did = (typeof DID)[number];
/**
 * `long`: the side of the position it opened, changed or closed (the new one where it turned). `band`: the trader's group (0 to 7), -1 for none. `position`: the id of that position
 * where it is followed, else 0. `several`: one transaction of more than one trader (`traders`), so it concerns no one position and nothing else is said of it.
 */
export interface LiveOrder { t: number; side: 1 | -1; usd: number; price: number; did: Did; long: boolean; band: number; position: number; traders: number }
/** A position an order opened. `until`: when it was no longer followed (0: it still is); `end`: between which moments it closed. */
export interface LivePosition { id: number; t: number; price: number; long: boolean; band: number; coins0: number; coins: number; most: number; entry: number; steps: readonly LifeStep[]; until: number; end: { from: number; to: number; price: number } | null }
export interface LiveFile { at: number; since: number; floor: number; day: string | null; holes: readonly (readonly [number, number])[]; orders: LiveOrder[]; positions: LivePosition[] }

const MAX_ROWS = 100_000, MAX_STEPS = 64;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const above = (v: unknown): v is number => finite(v) && v > 0;
const time = (v: unknown): v is number => finite(v) && v >= 1_704_067_200_000 && v <= 253_402_300_799_999;
const bandFrom = (v: unknown): number => finite(v) && Number.isInteger(v) && v >= 0 && v < BANDS ? v : -1;

/** A file of live orders, or null for anything that is not one; a row that cannot be read is left out. */
export function parseLiveOrders(body: unknown): LiveFile | null {
  if (!isObject(body) || body.v !== FORMAT || typeof body.coin !== 'string' || !time(body.at) || !time(body.since) || !above(body.floor)) return null;
  if (!Array.isArray(body.order) || !Array.isArray(body.orders) || !Array.isArray(body.position) || !Array.isArray(body.positions) || body.orders.length > MAX_ROWS || body.positions.length > MAX_ROWS) return null;
  const on = (names: readonly unknown[], fields: readonly string[]): number[] | null => { const at = fields.map(f => names.indexOf(f)); return at.some(i => i < 0) ? null : at; };
  const o = on(body.order, ['t', 'side', 'usd', 'price', 'did', 'long', 'band', 'position']), p = on(body.position, ['id', 't', 'price', 'long', 'band', 'coins0', 'coins', 'most', 'entry', 'steps', 'until', 'end', 'endPrice']);
  if (!o || !p) return null;
  const many = body.order.indexOf('traders');
  const orders: LiveOrder[] = [], positions: LivePosition[] = [];
  for (const row of body.orders as unknown[]) {
    if (!Array.isArray(row)) continue;
    const [t, side, usd, price, did, long, band, position] = o.map(i => (row as unknown[])[i]);
    if (!time(t) || (side !== 1 && side !== -1) || !above(usd) || !above(price) || !finite(did) || !DID[did] || (long !== 0 && long !== 1)) continue;
    const count: unknown = many < 0 ? 1 : row[many], traders = finite(count) ? count : 1;
    if (DID[did] === 'several' && !(traders > 1)) continue;
    orders.push({ t, side, usd, price, did: DID[did]!, long: long === 1, band: bandFrom(band), position: finite(position) ? position : 0, traders: traders > 1 ? Math.floor(traders) : 1 });
  }
  for (const row of body.positions as unknown[]) {
    if (!Array.isArray(row)) continue;
    const [id, t, price, long, band, coins0, coins, most, entry, stepped, until, end, endPrice] = p.map(i => (row as unknown[])[i]);
    if (!above(id) || !time(t) || !above(price) || (long !== 0 && long !== 1) || !above(coins0) || !finite(coins) || coins < 0 || !above(most) || !above(entry) || !Array.isArray(stepped) || stepped.length > MAX_STEPS) continue;
    const steps: LifeStep[] = [];
    for (const s of stepped) { const [at, e, c] = Array.isArray(s) ? s as unknown[] : []; if (time(at) && at >= t && above(e) && above(c)) steps.push({ t: at, entry: e, coins: c }); }
    const closed = Array.isArray(end) && time(end[0]) && time(end[1]) && end[1] >= end[0] && above(endPrice) ? { from: Math.max(end[0], t), to: Math.max(end[1], t), price: endPrice } : null;
    // Said to have closed, and neither when nor where can be read: no row, never an open position.
    if (end !== null && !closed) continue;
    positions.push({ id, t, price, long: long === 1, band: bandFrom(band), coins0, coins, most: Math.max(most, coins, coins0), entry, steps, until: finite(until) ? until : 0, end: closed });
  }
  const holes = Array.isArray(body.holes) ? (body.holes as unknown[]).filter((h): h is [number, number] => Array.isArray(h) && time(h[0]) && time(h[1])) : [];
  return { at: body.at, since: body.since, floor: body.floor, day: dayStartOf(body.day) === null ? null : body.day as string, holes, orders, positions };
}

/** Of `orders` at one moment and side, the one worth `usd` (both add up the same fills, so to a thousandth), or null. */
export function nearestWorth(orders: readonly LiveOrder[] | undefined, usd: number): LiveOrder | null {
  let best: LiveOrder | null = null, off = 1e-3 * usd + 1;
  for (const o of orders ?? []) { const apart = Math.abs(o.usd - usd); if (apart <= off) { best = o; off = apart; } }
  return best;
}

/** A live position as followed. */
export function liveLife(p: LivePosition, at: number): Life {
  return { t: p.t, first: p.price, entry: p.entry, side: p.long ? 1 : -1, coins0: p.coins0, coins: p.coins, most: p.most, steps: p.steps, end: p.end, exact: true, asOf: p.until || at };
}

/** A check finds a position up to this long after it opened, and its moment may be told a little before ours. */
const FOUND_WITHIN_MS = 75 * 60_000, FOUND_BEFORE_MS = 5 * 60_000;
/** Two average entries are one position's within this share of the price (both are Hyperliquid's own, rounded apart). */
const SAME_ENTRY = 2.5e-5;
/**
 * The dots of `checks` (the sets the checks found) that are one of `positions`, by set: each of these once, the nearest in time of those whose average entry
 * it has had. `gives`: the dots that give way to the position; `takes`: the positions that give way to their dot, no longer followed here.
 */
export function seenTwice(positions: readonly LivePosition[], checks: readonly PositionsDots[]): { gives: Map<PositionsDots, Map<number, number>>; takes: Set<number> } {
  const gives = new Map<PositionsDots, Map<number, number>>(), takes = new Set<number>();
  for (const p of positions) {
    const entries = [p.price, ...p.steps.map(s => s.entry), p.entry];
    let best: PositionsDots | null = null, at = -1, off = Infinity;
    for (const d of checks) {
      if (!d.n || d.t[d.n - 1]! < p.t - FOUND_BEFORE_MS || d.t[0]! > p.t + FOUND_WITHIN_MS) continue;
      for (let i = lowerTime(d.t, d.n, p.t - FOUND_BEFORE_MS); i < d.n && d.t[i]! <= p.t + FOUND_WITHIN_MS; i++) {
        const apart = Math.abs(d.t[i]! - p.t);
        if (apart >= off || d.side[i]! > 0 !== p.long || gives.get(d)?.has(i) || !entries.some(e => Math.abs(d.price[i]! - e) <= SAME_ENTRY * e)) continue;
        best = d; at = i; off = apart;
      }
    }
    if (!best) continue;
    const of = gives.get(best) ?? new Map<number, number>();
    of.set(at, p.id); gives.set(best, of);
    if (p.until && !p.end) { takes.add(p.id); of.delete(at); }
  }
  return { gives, takes };
}

/** How often the last half hour is read again, and a day's file (written every few minutes); how long the last half hour reaches. */
export const LIVE_EVERY_MS = 10_000;
const DAY_EVERY_MS = 4 * 60_000, TAIL_MS = 30 * 60_000;
/** The days' files held at most. */
const DAYS_HELD = 10;
/** An order this old without its label will not get one any more. */
export const LABEL_WITHIN_MS = 45_000;

interface HeldDay { file: LiveFile | null; busy: boolean; nextAt: number; used: number }
export class LiveOrders {
  #tail: LiveFile | null = null;
  #tailBusy = false;
  #tailNext = -Infinity;
  /** When (this page's clock) the last half hour's file last said something newer. */
  #movedAt = -Infinity;
  readonly #days = new Map<string, HeldDay>();
  #orders: Map<string, LiveOrder[]> | null = null;
  #positions: LivePosition[] | null = null;
  #byId = new Map<number, LivePosition>();
  #said = '';
  #version = 0;
  readonly #listeners = new Set<() => void>();
  constructor(readonly reads: LivesReads) {}

  /** Changes when an order or a position does, not with every reading. */
  get version(): number { return this.#version; }
  listen(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  /** Since when orders are told apart, or null before the first answer (or where the service does not). */
  get since(): number | null { return this.#tail?.since ?? null; }
  /** The moment the positions are followed to. */
  get at(): number { return this.#tail?.at ?? 0; }
  get floor(): number { return this.#tail?.floor ?? Infinity; }
  /** Whether orders are being told apart now: the file moved on within the last minute. */
  live(now = this.reads.now()): boolean { return this.#tail !== null && now - this.#movedAt < 60_000; }

  #files(): LiveFile[] { return [...[...this.#days.values()].map(d => d.file).filter(f => f !== null), ...(this.#tail ? [this.#tail] : [])].sort((a, b) => a.at - b.at); }
  #read(): void {
    if (this.#orders) return;
    const orders = new Map<string, Map<number, LiveOrder>>(), positions = new Map<number, LivePosition>();
    // The newest file's word on each goes: a position moves on from one to the next.
    for (const file of this.#files()) {
      for (const o of file.orders) { const key = `${o.t}|${o.side}`, at = orders.get(key) ?? new Map<number, LiveOrder>(); at.set(o.usd, o); orders.set(key, at); }
      for (const p of file.positions) positions.set(p.id, p);
    }
    this.#orders = new Map([...orders].map(([key, at]) => [key, [...at.values()]]));
    this.#byId = positions;
    this.#positions = [...positions.values()].sort((a, b) => a.t - b.t);
  }
  /** The order a trade of Hyperliquid's is, or null. */
  labelOf(print: { t: number; side: 'buy' | 'sell'; usd: number }): LiveOrder | null { this.#read(); return nearestWorth(this.#orders!.get(`${print.t}|${print.side === 'buy' ? 1 : -1}`), print.usd); }
  /** Whether a trade's label is on its way: told apart now, large enough, and only just made. */
  waits(print: { t: number; usd: number }, now = this.reads.now()): boolean { return this.live(now) && print.usd >= this.floor && now - print.t < LABEL_WITHIN_MS; }
  get positions(): readonly LivePosition[] { this.#read(); return this.#positions!; }
  positionOf(id: number): LivePosition | null { this.#read(); return this.#byId.get(id) ?? null; }

  #changed(): void {
    this.#orders = null;
    // Keyed by what they say: a file read again every ten seconds with nothing new draws nothing again.
    const files = this.#files(), said = files.map(f => `${f.day ?? ''}|${f.orders.length}|${f.orders[f.orders.length - 1]?.t ?? 0}|${f.positions.map(p => `${p.id},${p.coins},${p.entry},${p.until},${p.end?.to ?? 0}`).join(';')}`).join('/');
    if (said === this.#said) return;
    this.#said = said; this.#version++;
    for (const listener of this.#listeners) listener();
  }

  /** Ask for what the view [t0, t1) needs, with every drawing of the map: the last half hour while it reaches the present (and once to learn whether there is any), and its days. */
  want(t0: number, t1: number): void {
    const now = this.reads.now(), pass = this.reads.pass(), urls = this.reads.urls();
    if (pass === null || !urls || !this.reads.offered) return;
    if (!this.#tailBusy && now >= this.#tailNext && (!this.#tail || t1 >= now - TAIL_MS)) void this.#readTail(urls.liveTail, pass);
    const since = this.#tail?.since;
    if (since === undefined) return;
    const from = Math.max(t0, since, now - DAYS_HELD * DAY_MS), to = Math.min(t1, now);
    for (let d = Math.floor((to - 1) / DAY_MS) * DAY_MS; d > from - DAY_MS; d -= DAY_MS) {
      const day = dayText(d), h = this.#days.get(day);
      if (h) h.used = now;
      if (h?.busy) return;
      if (h && now < h.nextAt) continue;
      void this.#readDay(urls.liveDay(day), pass, day, d);
      return; // one at a time, the newest first
    }
  }

  async #readTail(url: string, pass: string): Promise<void> {
    this.#tailBusy = true;
    const answer = await this.reads.read(url, pass), file = answer?.status === 200 ? parseLiveOrders(answer.body) : null, now = this.reads.now();
    this.#tailBusy = false;
    if (!file) { this.#tailNext = now + (answer?.status === 404 ? MISSING_WAIT_MS : this.#tail ? LIVE_EVERY_MS : FAILED_WAIT_MS); return; }
    this.#tailNext = now + LIVE_EVERY_MS;
    if (file.at !== this.#tail?.at) this.#movedAt = now;
    this.#tail = file;
    this.#changed();
  }

  async #readDay(url: string, pass: string, day: string, start: number): Promise<void> {
    const h: HeldDay = this.#days.get(day) ?? { file: null, busy: true, nextAt: 0, used: this.reads.now() };
    h.busy = true; this.#days.set(day, h);
    const answer = await this.reads.read(url, pass), file = answer?.status === 200 ? parseLiveOrders(answer.body) : null, now = this.reads.now();
    h.busy = false;
    // A past day's positions go on being followed: its file is written again as they change.
    h.nextAt = now + (file ? DAY_EVERY_MS : answer?.status === 404 ? (now < start + DAY_MS ? DAY_EVERY_MS : MISSING_WAIT_MS) : FAILED_WAIT_MS);
    if (!file) return;
    h.file = file;
    const old = [...this.#days.entries()].filter(([, x]) => !x.busy).sort((a, b) => a[1].used - b[1].used);
    for (const [name] of old) { if (this.#days.size <= DAYS_HELD) break; if (name !== day) this.#days.delete(name); }
    this.#changed();
  }
}

/** Live positions as dots, those `takes` names left out: each at its own moment and price, worth what it holds at its entry, or once closed the most it held. */
export function liveDots(positions: readonly LivePosition[], at: number, takes: ReadonlySet<number>, counted: ReadonlyMap<number, number>): PositionsDots | null {
  const list = positions.filter(p => !takes.has(p.id)), n = list.length;
  if (!n) return null;
  const of = (f: (p: LivePosition) => number): Float64Array => Float64Array.from(list, f);
  return {
    day: dayText(list[0]!.t), dayStart: Math.floor(list[0]!.t / DAY_MS) * DAY_MS, anchor: { asOf: at, createdAt: at, fetchedAt: at }, n, skipped: 0, banded: true, live: true,
    t: of(p => p.t), price: of(p => p.price), usd: of(p => p.end ? p.most * p.price : p.coins * p.entry), side: Int8Array.from(list, p => p.long ? 1 : -1),
    group: Uint8Array.from(list, p => p.band < 0 ? DOT_GROUP.unlabelled : p.band < BANDS / 2 ? DOT_GROUP.profitable : DOT_GROUP.losing), band: Int8Array.from(list, p => p.band),
    gone: Uint8Array.from(list, p => p.end ? 1 : 0), dayUsd: of(p => counted.get(p.id) ?? NaN), life: i => { const p = list[i]; return p ? liveLife(p, at) : null; },
  };
}
