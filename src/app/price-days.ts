/**
 * The liquidation levels' history at their true prices (2026-12-22): a file a UTC day and family, made from the service's 5-minute record
 * (HyperLiquidMap_Levels `ticks/price_days.rs`). The older day files hold dollars by distance from the snapshot's mark, so on the map a level
 * far from the price moved when the mark did and was as thick as its bucket (some $150). Here a level is the $10 cell it is in, and stays there.
 *
 * Only what changed since the row before is in a file: `n` how many cells of each list, `k` their numbers (each the step from the one before
 * it in its list), `v` what the cell holds now in units (0: gone). Not on the public server yet: read on one's own computer alone, and the map
 * draws the distance files wherever a day has none.
 */
import type { LiqFamily, LiqRow } from './liq-rows.ts';
import { curveOf, type LiqView } from './liq-view.ts';

const DAY_MS = 86_400_000;
/** The page draws nothing farther from the mark than the distance files do. */
const MAX_SHARE = 0.25;
/** An open day is asked for again this often; a day that was not there, as well. */
const AGAIN_MS = 5 * 60_000;

/** Dollars by price cell, ascending: cell `k` is `[k * step, (k + 1) * step)`. */
export interface PriceCells { k: Int32Array; usd: Float32Array }
export interface CellPair { step: number; long: PriceCells; short: PriceCells }
/** A family's row: its lists (levels: long, short; orders: stops long and short, take profits long and short). */
export interface PriceRow { asOf: number; createdAt: number; fetchedAt: number; mark: number; step: number; lists: PriceCells[] }

const whole = (a: unknown): a is number[] => Array.isArray(a) && a.every(Number.isInteger);

/** A day's file as rows, or null where it is not one (never a part of one: the lists are differences, so one wrong number moves the rest). */
export function readPriceDay(raw: unknown, family: LiqFamily): PriceRow[] | null {
  const f = raw as Partial<Record<'format' | 'step' | 'unit' | 'rows' | 'n' | 'k' | 'v', unknown>> | null;
  if (!f || typeof f !== 'object' || f.format !== 1) return null;
  const values = f.v, step = f.step as number, unit = f.unit as number, lists = family === 'orders' || family === 'orderGroups' ? 4 : 2;
  const { rows, n, k } = f;
  if (!(step > 0) || !(unit > 0) || !Array.isArray(rows) || !whole(n) || !whole(k) || !whole(values) || n.length !== rows.length * lists || k.length !== values.length) return null;
  const kept: PriceCells[] = Array.from({ length: lists }, () => ({ k: new Int32Array(0), usd: new Float32Array(0) })), out: PriceRow[] = [];
  let i = 0, before = -Infinity;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] as unknown;
    if (!Array.isArray(row) || row.length < 4 || !row.slice(0, 4).every(x => typeof x === 'number' && Number.isFinite(x)) || !(row[3] > 0) || !(row[0] > before)) return null;
    before = row[0];
    for (let l = 0; l < lists; l++) {
      const count = n[r * lists + l]!, was = kept[l]!;
      if (count < 0 || i + count > k.length) return null;
      // A list nothing changed in is the one before it, not a copy; a changed one is that one with its changes put in their places.
      if (!count) continue;
      const cells = new Int32Array(was.k.length + count), usd = new Float32Array(cells.length);
      let at = 0, from = 0, size = 0;
      for (let c = 0; c < count; c++, i++) {
        at += k[i]!;
        const v = values[i]!;
        if (k[i]! < (c ? 1 : 0) || v < 0) return null;
        while (from < was.k.length && was.k[from]! < at) { cells[size] = was.k[from]!; usd[size++] = was.usd[from++]!; }
        if (was.k[from] === at) from++;
        if (v > 0) { cells[size] = at; usd[size++] = v * unit; }
      }
      while (from < was.k.length) { cells[size] = was.k[from]!; usd[size++] = was.usd[from++]!; }
      kept[l] = { k: cells.slice(0, size), usd: usd.slice(0, size) };
    }
    out.push({ asOf: row[0], createdAt: row[1], fetchedAt: row[2], mark: row[3], step, lists: [...kept] });
  }
  return i === k.length ? out : null;
}

/** Two lists together (`sign` 1) or the first less the second (-1, never under nothing). */
export function joinCells(a: PriceCells, b: PriceCells, sign: 1 | -1): PriceCells {
  const k = new Int32Array(a.k.length + b.k.length), usd = new Float32Array(k.length);
  let i = 0, j = 0, n = 0;
  while (i < a.k.length || j < b.k.length) {
    const ka = i < a.k.length ? a.k[i]! : Infinity, kb = j < b.k.length ? b.k[j]! : Infinity, at = Math.min(ka, kb);
    const v = (ka === at ? a.usd[i++]! : 0) + sign * (kb === at ? b.usd[j++]! : 0);
    if (v > 0) { k[n] = at; usd[n++] = v; }
  }
  return { k: k.slice(0, n), usd: usd.slice(0, n) };
}

/** The cells on one side of the mark and within the page's range of it. */
function near(c: PriceCells, step: number, mark: number, below: boolean): PriceCells {
  const lo = below ? mark * (1 - MAX_SHARE) : mark, hi = below ? mark : mark * (1 + MAX_SHARE);
  let a = 0, b = c.k.length;
  while (a < b && (c.k[a]! + 0.5) * step < lo) a++;
  while (b > a && (c.k[b - 1]! + 0.5) * step > hi) b--;
  return a === 0 && b === c.k.length ? c : { k: c.k.subarray(a, b), usd: c.usd.subarray(a, b) };
}

/** A view's rows from its families' rows of a day, joined by time; a time one of them has no row for is left out. */
export function priceRowsOf(view: LiqView, by: Partial<Record<LiqFamily, readonly PriceRow[]>>): LiqRow[] {
  const curve = curveOf(view), empty = new Float32Array(0), out: LiqRow[] = [];
  const at = (rows: readonly PriceRow[] | undefined): Map<number, PriceRow> => new Map((rows ?? []).map(r => [r.createdAt, r]));
  // One group's lists at a time, everyone's less the profitable traders' for the others.
  const lists = (all: Map<number, PriceRow>, some: Map<number, PriceRow>, time: number): PriceRow | null => {
    const a = all.get(time), s = some.get(time);
    if (view.group === 'all') return a ?? null;
    if (view.group === 'profitable') return s ?? null;
    return a && s ? { ...a, lists: a.lists.map((c, i) => joinCells(c, s.lists[i]!, -1)) } : null;
  };
  const free = at(by.free), groups = at(by.groups), orders = at(by.orders), orderGroups = at(by.orderGroups);
  const times = [...new Set([...free.keys(), ...groups.keys(), ...orders.keys(), ...orderGroups.keys()])].sort((a, b) => a - b);
  for (const time of times) {
    const liq = curve === 'stops' || curve === 'takes' ? null : lists(free, groups, time), ord = curve === 'liq' ? null : lists(orders, orderGroups, time);
    const row = liq ?? ord;
    if (!row || (curve === 'both' && !(liq && ord && liq.step === ord.step))) continue;
    // Take profits are held with their sides swapped, as the distance rows are: below the mark stand the shorts'.
    const [below, above] = curve === 'takes' ? [ord!.lists[3]!, ord!.lists[2]!] : curve === 'stops' ? [ord!.lists[0]!, ord!.lists[1]!] : curve === 'liq' ? [liq!.lists[0]!, liq!.lists[1]!]
      : [joinCells(liq!.lists[0]!, ord!.lists[0]!, 1), joinCells(liq!.lists[1]!, ord!.lists[1]!, 1)];
    out.push({ asOf: row.asOf, createdAt: row.createdAt, fetchedAt: row.fetchedAt, mark: row.mark, long: empty, short: empty, longCoin: empty, shortCoin: empty,
      cells: { step: row.step, long: near(below, row.step, row.mark, true), short: near(above, row.step, row.mark, false) } });
  }
  return out;
}

/** The distance rows with those of the true-price rows' own time taken out, and the true-price rows in their place, by time. */
export function withPriceRows(rows: readonly LiqRow[], days: readonly (readonly LiqRow[])[]): LiqRow[] {
  const spans = days.filter(d => d.length).map(d => [d[0]!.asOf, d[d.length - 1]!.asOf] as const);
  return [...rows.filter(r => !spans.some(([a, b]) => r.asOf >= a && r.asOf <= b)), ...days.flat()].sort((a, b) => a.asOf - b.asOf);
}

const FILE: Record<LiqFamily, string> = { free: 'levels', groups: 'groups', orders: 'orders', orderGroups: 'order-groups' };
interface Held { rows: PriceRow[] | null; at: number; busy: boolean }

/** The days the map has asked for, each family's read once (a day still being written again every few minutes). */
export class PriceDays {
  #days = new Map<string, Held>();
  #views = new Map<string, { deps: readonly unknown[]; rows: LiqRow[] }>();
  version = 0;
  constructor(private base: string | null, private get: (url: string) => Promise<unknown>) {}

  /** The view's true-price rows over the days of [t0, t1], a list a day; what is not held is asked for, and `changed` called when it lands. */
  days(view: LiqView, families: readonly LiqFamily[], t0: number, t1: number, now: number, changed: () => void): LiqRow[][] {
    if (!this.base) return [];
    const out: LiqRow[][] = [], first = Math.floor(t0 / DAY_MS) * DAY_MS, last = Math.min(t1, now);
    if (last - first > 31 * DAY_MS) return [];
    for (let day = first; day <= last; day += DAY_MS) {
      const held = families.map(f => this.#day(f, day, now, changed));
      if (held.some(h => !h)) continue;
      const key = `${day}|${view.group}|${curveOf(view)}`, kept = this.#views.get(key);
      if (kept && kept.deps.every((d, i) => d === held[i])) { out.push(kept.rows); continue; }
      const rows = priceRowsOf(view, Object.fromEntries(families.map((f, i) => [f, held[i]!])));
      if (this.#views.size > 80) this.#views.clear();
      this.#views.set(key, { deps: held, rows }); out.push(rows);
    }
    return out;
  }

  #day(family: LiqFamily, day: number, now: number, changed: () => void): PriceRow[] | null {
    const key = `${family}|${day}`, entry = this.#days.get(key) ?? { rows: null, at: -Infinity, busy: false };
    const settled = entry.rows !== null && entry.at > day + DAY_MS + 3_600_000;
    if (!entry.busy && !settled && Math.abs(now - entry.at) > AGAIN_MS) {
      entry.busy = true; entry.at = now; this.#days.set(key, entry);
      this.get(`${this.base}${FILE[family]}/${new Date(day).toISOString().slice(0, 10)}.json`).then(raw => {
        const rows = readPriceDay(raw, family);
        if (rows) { entry.rows = rows; this.version++; changed(); }
      }, () => { /* No file for that day: the distance rows are drawn, and it is asked for again later. */ }).finally(() => { entry.busy = false; });
    }
    return entry.rows;
  }
}

/** Only on one's own computer: the public service has no such files yet. */
export const priceDaysBase = (host: string): string | null => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host) ? '/price-days/' : null;
