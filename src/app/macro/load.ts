import { DAY, withNewer, type Days } from './candles.ts';
import { joined, readBitview, readChain, readCost, readLeft, readPrices, type ChainSeries, type CostMap, type LeftTable, type PriceFile } from './data.ts';
import type { MacroCoin } from './state.ts';

/**
 * How the Macro view gets its histories: files of the page's own (public/macro/), each fetched once while the page is open and held, then the
 * days since they were made straight from their sources, a price's from Binance's public market data and an on-chain series' from Bitview
 * (bitview.space, free and open). Neither is waited for: the file is drawn as soon as it is there and grows by its newest days when they come.
 */
const FILES = 'macro/';
const KLINES = 'https://data-api.binance.vision/api/v3/klines', BITVIEW = 'https://bitview.space/api';
/** How long an answer from outside is waited for (ms), and one of the page's own files: those can stand in line behind the live view's requests on a page served from one's own computer. */
const PATIENCE_MS = 12_000, OWN_MS = 60_000;

const get = async (url: string): Promise<Response> => {
  const r = await fetch(url, { signal: AbortSignal.timeout(url.startsWith(FILES) ? OWN_MS : PATIENCE_MS) });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return r;
};
/** A fetch made once: a failure is forgotten, so the next ask tries again. */
function once<K, T>(make: (key: K) => Promise<T | null>): (key: K) => Promise<T | null> {
  const held = new Map<K, Promise<T | null>>();
  return key => {
    let p = held.get(key);
    if (!p) { p = make(key).catch(error => { console.warn('Macro:', error); return null; }).then(v => { if (v === null) held.delete(key); return v; }); held.set(key, p); }
    return p;
  };
}

export const loadPrices = once<MacroCoin, PriceFile>(async coin => readPrices(await (await get(`${FILES}prices/${coin}.json`)).json()));
export const loadChain = once<string, ChainSeries>(async id => readChain(await (await get(`${FILES}chain/${id}.json`)).json()));
export const loadCost = once<'cost', CostMap>(async () => readCost(await (await get(`${FILES}cost.bin`)).arrayBuffer()));
export const loadLeft = once<'left', LeftTable>(async () => readLeft(await (await get(`${FILES}left.bin`)).arrayBuffer()));

/** The days since a coin's file was made, from the exchange, with the one under way. The same days where it cannot be reached. */
export async function newerDays(coin: MacroCoin, days: Days): Promise<Days> {
  if (!days.n) return days;
  try {
    const since = days.from + (days.n - 1) * DAY, rows: number[][] = [];
    for (let from = since; from < Date.now() && rows.length < 4000;) {
      const got = await (await get(`${KLINES}?symbol=${coin}USDT&interval=1d&startTime=${from}&limit=1000`)).json() as unknown;
      if (!Array.isArray(got) || !got.length) break;
      // [open time, open, high, low, close, coins, close time, dollars, ...], the prices as text.
      for (const k of got) if (Array.isArray(k)) rows.push([Number(k[0]), Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4]), Number(k[7])]);
      if (got.length < 1000) break;
      from = rows[rows.length - 1]![0]! + DAY;
    }
    return withNewer(days, rows);
  } catch { return days; }
}

/** On-chain series with their newest days laid over what the file holds; those that cannot be reached stay as the file has them. */
export async function newerChain(series: readonly ChainSeries[]): Promise<ChainSeries[]> {
  const out = [...series];
  if (!out.length) return out;
  const oldest = Math.min(...out.map(s => s.from + s.data.length * DAY)), days = Math.min(400, Math.ceil((Date.now() - oldest) / DAY) + 3);
  // Three daily series an answer is what Bitview gives at once.
  const groups: number[][] = []; for (let i = 0; i < out.length; i += 3) groups.push(out.slice(i, i + 3).map((_, k) => i + k));
  // Four questions under way at a time: a visitor's page asks no more of a free service than it must.
  const ask = async (places: readonly number[]): Promise<void> => {
    try {
      const names = places.map(i => out[i]!.id), got = await (await get(`${BITVIEW}/series/bulk?series=${names.join(',')}&index=day1&start=-${days}`)).json() as unknown;
      const list = Array.isArray(got) ? got : [got];
      places.forEach((i, k) => { const fresh = readBitview(list[k], names[k]!); if (fresh) out[i] = joined(out[i]!, fresh); });
    } catch { /* the file's own days stand */ }
  };
  await Promise.all(Array.from({ length: 4 }, async () => { for (let g = groups.shift(); g; g = groups.shift()) await ask(g); }));
  return out;
}

/** One day of the holder map as Bitview has it now, by the map's own rows (coins that last moved in each price step): all of them, and those still for five months. */
export async function costOf(day: string, map: CostMap): Promise<{ all: Float64Array; old: Float64Array | null; close: number; free: { all: number; old: number | null } } | null> {
  const column = async (cohort: string): Promise<{ rows: Float64Array; close: number; free: number } | null> => readProfile(await (await get(`${BITVIEW}/urpd/${cohort}/${day}?agg=log100`)).json(), map);
  try {
    const [all, old] = await Promise.all([column('all'), column('lth').catch(() => null)]);
    return all ? { all: all.rows, old: old?.rows ?? null, close: all.close, free: { all: all.free, old: old?.free ?? null } } : null;
  } catch { return null; }
}
/** That answer checked and laid on the map's rows: each of its steps is named by its lower edge. Coins mined before Bitcoin had a price stand at nothing and are counted apart (`free`), as in the file. */
export function readProfile(raw: unknown, map: Pick<CostMap, 'rows' | 'rowFrom'>): { rows: Float64Array; close: number; free: number } | null {
  const j = raw as { close?: unknown; buckets?: { price?: unknown; supply?: unknown } } | null, price = j?.buckets?.price, supply = j?.buckets?.supply;
  if (typeof j?.close !== 'number' || !Array.isArray(price) || !Array.isArray(supply) || price.length !== supply.length) return null;
  const rows = new Float64Array(map.rows); let free = 0;
  price.forEach((p: unknown, k: number) => { const n = Number(supply[k]); if (typeof p !== 'number' || !(n > 0)) return; if (p > 0) rows[Math.max(0, Math.min(map.rows - 1, map.rowFrom(p)))]! += n; else if (p === 0) free += n; });
  return { rows, close: j.close, free };
}

/** The first block of every day since 1 January 2009, to tell a block's day. */
const loadHeights = once<'heights', number[]>(async () => {
  const raw = await (await get(`${BITVIEW}/series/first_height/day1`)).json() as { data?: unknown };
  return Array.isArray(raw.data) && raw.data.every(x => typeof x === 'number') ? raw.data as number[] : null;
});
/** Where the coins that moved on one day had lain: the days they last moved before, and how many of each. Asked for a day at a time. */
export const originsOf = once<string, { from: number; coins: number }[]>(async day => {
  const [first, raw] = await Promise.all([loadHeights('heights'), get(`${BITVIEW}/utxo-set/${day}/diff`).then(r => r.json() as Promise<unknown>)]);
  return first ? readOrigins(raw, first) : null;
});
/** The answer's coins spent, by the day of the block each last moved in; those that moved twice within the day itself are left out. */
export function readOrigins(raw: unknown, first: readonly number[]): { from: number; coins: number }[] | null {
  const j = raw as { first?: unknown; spent?: { height?: unknown; supply?: unknown } } | null, height = j?.spent?.height, supply = j?.spent?.supply;
  if (typeof j?.first !== 'number' || !Array.isArray(height) || !Array.isArray(supply) || height.length !== supply.length) return null;
  const by = new Map<number, number>(); let d = 0;
  for (let k = 0; k < height.length; k++) {
    const h = Number(height[k]), n = Number(supply[k]); if (!(h >= 0) || !(n > 0) || h >= j.first) continue;
    if (h < first[d]!) d = 0;
    while (d + 1 < first.length && h >= first[d + 1]!) d++;
    by.set(d, (by.get(d) ?? 0) + n);
  }
  return [...by].map(([day, coins]) => ({ from: Date.UTC(2009, 0, 1) + day * DAY, coins })).sort((a, b) => a.from - b.from);
}
