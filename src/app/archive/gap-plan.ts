import { MAX_COVERAGE_INSTRUMENTS, minuteState, type CoverageAnswer, type CoverageMetric } from '../../shared/coverage.ts';
import type { FlowFrame, FlowMinutesFrame, FlowMinutesSeries, FlowSeriesFrame } from '../../shared/flow.ts';
import { liquidationKey, type Liquidation } from '../../shared/liquidations.ts';
import type { Print } from '../../shared/prints.ts';
import { CHART_HOUR, eachFlowMinute, type ChartBlock, type NameOf } from './chart-files.ts';

/**
 * Self-healing gap planner and splicers for a local server (`ServerSource`): uses `/api/v2/coverage` (cached per settled hour) to find
 * wholly unrecorded minutes (`minuteState === 'missing'`) and fills them in memory from `hlm-history`'s chart sets without overwriting
 * covered, quiet (`empty`), boundary (`partial`), legacy (`unknown`), or local-only market recordings.
 */

const MINUTE = 60_000, HOUR = CHART_HOUR, WIDE_MS = 15 * MINUTE;
/** Maximum span requested per `/api/v2/coverage` call (strictly under `MAX_COVERAGE_SPAN_MS = 26h`). */
const CHUNK_HOURS = 24;
/** Open or recently closed hours are re-checked after this TTL. */
const OPEN_TTL_MS = 30_000;
/** Margin after hour close before pinning its coverage permanently in memory (covers late venue trades). */
const SETTLE_MARGIN_MS = 15 * MINUTE;
/** Deadline for a single local `/api/v2/coverage` call so a stalled server cannot hang background healing. */
const COVERAGE_TIMEOUT_MS = 10_000;
/** Backoff after a failed or timed-out `/api/v2/coverage` call. */
const COVERAGE_BACKOFF_MS = 60_000;
/** Maximum `(id, hour)` entries held in memory (~240 KB at 4,096 × 60 bytes). */
const MAX_CACHED_HOURS = 4_096;
/** Fuzzy boundary deduplication tolerances for liquidations (ms, relative USD, relative reported price). */
const LIQ_FUZZY_MS = 1_000, LIQ_FUZZY_USD_RATIO = 0.005, LIQ_FUZZY_PX_RATIO = 0.002;

/** Minute state codes stored compactly in `Uint8Array`: 0 = locally held (recorded/partial/unknown), 1 = missing, 2 = covered quiet (`empty`). */
const ST_HELD = 0, ST_MISSING = 1, ST_EMPTY = 2;

/** The eleven BTC markets recorded by `hlm-history`. */
export const ARCHIVED_MARKETS = [
  'binance:BTCUSDT', 'binancespot:BTCUSDT', 'bybit:BTCUSDT', 'bybitspot:BTCUSDT',
  'okx:BTC-USDT-SWAP', 'okxspot:BTC-USDT', 'bitget:BTCUSDT', 'bitgetspot:BTCUSDT',
  'coinbase:BTC-USD', 'deribit:BTC-PERPETUAL', 'hyperliquid:BTC-PERP',
] as const;
export const ARCHIVED_SET: ReadonlySet<string> = new Set(ARCHIVED_MARKETS);

/** Binance's spot market, which a local server's trades may name under either alias. */
export const SPOT = { archived: 'binancespot:BTCUSDT', server: 'binance:BTCUSDT:spot' } as const;

/** The four archived venues that publish liquidations. */
export const LIQ_MARKETS = ['binance:BTCUSDT', 'bybit:BTCUSDT', 'okx:BTC-USDT-SWAP', 'deribit:BTC-PERPETUAL'] as const;

/**
 * Resolves which local instrument ID archived `binancespot:BTCUSDT` maps to when `ids` are asked for.
 * Never maps to both aliases at once (preventing double-counting in footprint / duplicate prints).
 */
export function spotTarget(ids: readonly string[], preferred?: ReadonlySet<string>): string | undefined {
  const hasArch = ids.includes(SPOT.archived), hasSrv = ids.includes(SPOT.server);
  if (hasArch && !hasSrv) return SPOT.archived;
  if (hasSrv && !hasArch) return SPOT.server;
  if (!hasArch && !hasSrv) return undefined;
  if (preferred?.has(SPOT.archived) && !preferred.has(SPOT.server)) return SPOT.archived;
  if (preferred?.has(SPOT.server) && !preferred.has(SPOT.archived)) return SPOT.server;
  return SPOT.server;
}

/** Maps an archived block market name to the requested local ID, or undefined when not asked for. */
export function nameOfFor(ids: readonly string[], preferred?: ReadonlySet<string>): NameOf {
  const asked = new Set(ids), spot = spotTarget(ids, preferred);
  return archived => archived === SPOT.archived ? spot : asked.has(archived) ? archived : undefined;
}

/** Returns the deduplicated subset of `ids` that `hlm-history` records (including Binance's server spot alias). */
export function archivedCoverageIds(ids: readonly string[]): string[] {
  const out: string[] = [], seen = new Set<string>();
  for (const id of ids) {
    if ((ARCHIVED_SET.has(id) || id === SPOT.server) && !seen.has(id)) { seen.add(id); out.push(id); }
  }
  return out;
}

export type CoverageFn = (ids: string[], metric: CoverageMetric, from: number, to: number) => Promise<CoverageAnswer>;

interface CachedHour {
  /** 60 bytes: `ST_HELD` (0), `ST_MISSING` (1), or `ST_EMPTY` (2). */
  states: Uint8Array;
  final: boolean;
  at: number;
}

/**
 * Precomputed flat-array view over trade coverage in `[from, to)` (minute-aligned).
 * Every lookup is an O(1) typed-array index read with zero per-minute string allocations.
 */
export class GapMap {
  readonly #states: ReadonlyMap<string, Uint8Array>;
  readonly #nonMissing: ReadonlySet<string>;
  readonly #activeArchived: readonly string[];
  readonly #allArchived: readonly string[];
  readonly #bothSpot: boolean;
  readonly #spotPresent: boolean;
  readonly #len: number;
  readonly from: number;
  readonly to: number;

  constructor(ids: readonly string[], from: number, to: number, states: ReadonlyMap<string, Uint8Array>) {
    this.from = from; this.to = to; this.#states = states;
    this.#len = Math.max(0, Math.round((to - from) / MINUTE));
    const nonMissing = new Set<string>();
    for (const [id, arr] of states) {
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] !== ST_MISSING) { nonMissing.add(id); break; }
      }
    }
    this.#nonMissing = nonMissing;
    const arch = ids.filter(id => ARCHIVED_SET.has(id) || id === SPOT.server);
    this.#bothSpot = states.has(SPOT.archived) && states.has(SPOT.server);
    this.#spotPresent = nonMissing.has(SPOT.archived) || nonMissing.has(SPOT.server);
    // Collapse Binance spot aliases into one logical market for corroborated-outage checks so an unused alias never skews quorum.
    const logical: string[] = [];
    let spotAdded = false;
    for (const id of arch) {
      if (id === SPOT.archived || id === SPOT.server) {
        if (!spotAdded) {
          spotAdded = true;
          logical.push(nonMissing.has(SPOT.archived) ? SPOT.archived : nonMissing.has(SPOT.server) ? SPOT.server : id);
        }
      } else {
        logical.push(id);
      }
    }
    this.#allArchived = logical;
    this.#activeArchived = logical.filter(id => id === SPOT.archived || id === SPOT.server ? this.#spotPresent : nonMissing.has(id));
  }

  #idx(minuteMs: number): number {
    const i = Math.floor((minuteMs - this.from) / MINUTE);
    return i >= 0 && i < this.#len ? i : -1;
  }

  /** True iff `minuteMs` is in `[from, to)` and `id`'s trade coverage recorded `minuteState === 'missing'`. */
  isMissing(id: string, minuteMs: number): boolean {
    const i = this.#idx(minuteMs);
    if (i < 0) return false;
    return this.#states.get(id)?.[i] === ST_MISSING;
  }

  /** True iff `id` had at least one non-missing minute anywhere in `[from, to)`. */
  hasNonMissing(id: string): boolean { return this.#nonMissing.has(id); }

  /** True iff Binance spot is missing at `minuteMs` across whichever alias(es) were queried. */
  isSpotMissing(target: string, minuteMs: number): boolean {
    const i = this.#idx(minuteMs);
    if (i < 0) return false;
    if (!this.#bothSpot) return this.#states.get(target)?.[i] === ST_MISSING;
    return this.#states.get(SPOT.archived)?.[i] === ST_MISSING && this.#states.get(SPOT.server)?.[i] === ST_MISSING;
  }

  /**
   * True iff `minuteMs` is a corroborated outage across locally-active archived markets
   * (or across all queried archived markets when none had any local minutes in `[from, to)`, e.g. >24h shutdown).
   */
  corroboratedMissing(minuteMs: number): boolean {
    const i = this.#idx(minuteMs);
    if (i < 0) return false;
    const check = this.#activeArchived.length ? this.#activeArchived : this.#allArchived;
    if (!check.length) return false;
    for (const id of check) {
      const miss = (id === SPOT.archived || id === SPOT.server) && this.#bothSpot
        ? this.#states.get(SPOT.archived)?.[i] === ST_MISSING && this.#states.get(SPOT.server)?.[i] === ST_MISSING
        : this.#states.get(id)?.[i] === ST_MISSING;
      if (!miss) return false;
    }
    return true;
  }

  /**
   * Unified per-instrument healability rule used across flow, footprint, prints, and liquidations:
   * - Collapses dual Binance spot aliases so an unused alias never triggers healing on covered minutes.
   * - Excludes permanently disabled venues (no local minutes in the window) on covered minutes, while still healing them
   *   during a corroborated outage (e.g. PC shut down across the entire window).
   */
  isHealable(id: string, minuteMs: number): boolean {
    if (id === SPOT.archived || id === SPOT.server) {
      return this.isSpotMissing(id, minuteMs) && (this.#spotPresent || this.corroboratedMissing(minuteMs));
    }
    return this.isMissing(id, minuteMs) && (this.#nonMissing.has(id) || this.corroboratedMissing(minuteMs));
  }

  /** True iff ANY requested market (archived or local-only) locally held trades (`ST_HELD`) at `minuteMs`. */
  anyLocalHeld(ids: readonly string[], minuteMs: number): boolean {
    const i = this.#idx(minuteMs);
    if (i < 0) return false;
    for (const id of ids) {
      if (this.#states.get(id)?.[i] === ST_HELD) return true;
    }
    return false;
  }

  /** Earliest and latest healable minute bounds across `ids` inside `[subFrom, subTo)`, or null when nothing is healable. */
  healableBounds(ids: readonly string[], subFrom = this.from, subTo = this.to): { from: number; to: number } | null {
    const a = Math.max(this.from, Math.floor(subFrom / MINUTE) * MINUTE);
    const b = Math.min(this.to, Math.ceil(subTo / MINUTE) * MINUTE);
    if (!(b > a) || !ids.length) return null;
    // Deduplicate Binance spot aliases so we don't scan both.
    const check: string[] = [];
    let spotAdded = false;
    for (const id of ids) {
      if (id === SPOT.archived || id === SPOT.server) {
        if (!spotAdded) { spotAdded = true; check.push(id); }
      } else {
        check.push(id);
      }
    }
    let lo = Infinity, hi = -Infinity;
    for (let t = a; t < b; t += MINUTE) {
      for (const id of check) {
        if (!this.isHealable(id, t)) continue;
        if (t < lo) lo = t;
        if (t + MINUTE > hi) hi = t + MINUTE;
        break;
      }
    }
    return hi > lo ? { from: lo, to: hi } : null;
  }
}

/**
 * Queries and caches `/api/v2/coverage` (`metric = 'trades'`) per `(id, hour)` in chunks of at most 24 hours and 48 instruments.
 * Coalesces concurrent requests, enforces a per-call timeout and negative failure backoff, and supports synchronous cache peeks.
 */
export class TradeGapCache {
  readonly #hours = new Map<string, CachedHour>();
  readonly #flying = new Map<string, Promise<void>>();
  readonly #coverage: CoverageFn;
  readonly #now: () => number;
  #failUntil = 0;
  /** Monotonic invalidation counter so in-flight `/api/v2/coverage` calls started before a heal never re-pin stale missing hours. */
  #gen = 0;

  constructor(coverage: CoverageFn, now: () => number = Date.now) {
    this.#coverage = coverage; this.#now = now;
  }

  clear(): void { this.#gen++; this.#hours.clear(); this.#failUntil = 0; }

  /** Drops a cached `(id, hour)` entry when a late local trade contradicts a cached negative minute. */
  invalidateHour(id: string, minuteMs: number): void {
    const hour = Math.floor(minuteMs / HOUR) * HOUR;
    this.#hours.delete(`${id}|${hour}`);
  }

  /**
   * Drops cached coverage hours overlapping `[from, to)` (for `ids` and Binance spot aliases, or all instruments when `ids` is empty)
   * and bumps `#gen` so any in-flight pre-heal coverage read cannot re-pin stale `missing` states over newly healed server rows.
   */
  invalidateRange(from: number, to: number, ids: readonly string[] = []): void {
    this.#gen++;
    this.#failUntil = 0;
    if (!ids.length && from <= 0 && !Number.isFinite(to)) { this.#hours.clear(); return; }
    const filter = ids.length ? new Set(ids) : null;
    if (filter && (filter.has(SPOT.archived) || filter.has(SPOT.server))) {
      filter.add(SPOT.archived); filter.add(SPOT.server);
    }
    for (const key of [...this.#hours.keys()]) {
      const sep = key.lastIndexOf('|');
      const id = key.slice(0, sep), h = Number(key.slice(sep + 1));
      if (filter && !filter.has(id)) continue;
      if (h + HOUR > from && h < to) this.#hours.delete(key);
    }
  }

  /** Synchronously returns a `GapMap` iff every required `(id, hour)` entry is already fresh in cache; otherwise null. */
  peekMissing(ids: readonly string[], from: number, to: number): GapMap | null {
    const a = Math.floor(from / MINUTE) * MINUTE, b = Math.ceil(to / MINUTE) * MINUTE;
    const unique = [...new Set(ids)];
    if (!unique.length || !(b > a)) return new GapMap(unique, a, b, new Map());
    const h0 = Math.floor(a / HOUR) * HOUR, h1 = Math.ceil(b / HOUR) * HOUR;
    const now = this.#now();
    for (const id of unique) {
      for (let h = h0; h < h1; h += HOUR) {
        if (!this.#fresh(`${id}|${h}`, now)) return null;
      }
    }
    return this.#buildMap(unique, a, b, h0, h1);
  }

  /** Returns a `GapMap` for `ids` over `[from, to)`, or null if `/api/v2/coverage` fails, times out, or is backing off. */
  async missing(ids: readonly string[], from: number, to: number): Promise<GapMap | null> {
    const a = Math.floor(from / MINUTE) * MINUTE, b = Math.ceil(to / MINUTE) * MINUTE;
    const unique = [...new Set(ids)];
    if (!unique.length || !(b > a)) return new GapMap(unique, a, b, new Map());
    const h0 = Math.floor(a / HOUR) * HOUR, h1 = Math.ceil(b / HOUR) * HOUR;
    const hours: number[] = [];
    for (let h = h0; h < h1; h += HOUR) hours.push(h);

    const peeked = this.peekMissing(unique, a, b);
    if (peeked) return peeked;
    if (this.#now() < this.#failUntil) return null;

    try {
      await this.#ensure(unique, hours);
    } catch {
      this.#failUntil = this.#now() + COVERAGE_BACKOFF_MS;
      return null;
    }
    return this.#buildMap(unique, a, b, h0, h1);
  }

  #buildMap(ids: readonly string[], a: number, b: number, h0: number, h1: number): GapMap {
    const len = Math.max(0, Math.round((b - a) / MINUTE));
    const states = new Map<string, Uint8Array>();
    for (const id of ids) {
      const flat = new Uint8Array(len); // defaults to ST_HELD (0) for any absent entry
      for (let h = h0; h < h1; h += HOUR) {
        const entry = this.#hours.get(`${id}|${h}`);
        if (!entry) continue;
        const mStart = Math.max(0, Math.floor((a - h) / MINUTE));
        const mEnd = Math.min(60, Math.ceil((b - h) / MINUTE));
        const dstBase = Math.round((h + mStart * MINUTE - a) / MINUTE);
        for (let m = mStart; m < mEnd; m++) flat[dstBase + (m - mStart)] = entry.states[m]!;
      }
      states.set(id, flat);
    }
    return new GapMap(ids, a, b, states);
  }

  #fresh(key: string, now: number): boolean {
    const entry = this.#hours.get(key);
    return !!entry && (entry.final || now - entry.at < OPEN_TTL_MS);
  }

  async #ensure(ids: readonly string[], hours: readonly number[]): Promise<void> {
    const waits = new Set<Promise<void>>();
    for (const id of ids) for (const h of hours) { const p = this.#flying.get(`${id}|${h}`); if (p) waits.add(p); }
    if (waits.size) await Promise.all([...waits].map(p => p.catch(() => undefined)));

    const now = this.#now();
    if (now < this.#failUntil) throw new Error('coverage backing off');
    const neededHours = hours.filter(h => ids.some(id => !this.#fresh(`${id}|${h}`, now)));
    if (!neededHours.length) return;

    const runs: { from: number; to: number; hours: number[] }[] = [];
    for (const h of neededHours) {
      const last = runs[runs.length - 1];
      if (last && h === last.to && last.hours.length < CHUNK_HOURS) { last.to = h + HOUR; last.hours.push(h); }
      else runs.push({ from: h, to: h + HOUR, hours: [h] });
    }

    const jobs: Promise<void>[] = [];
    for (const run of runs) {
      const runIds = ids.filter(id => run.hours.some(h => !this.#fresh(`${id}|${h}`, now)));
      for (let i = 0; i < runIds.length; i += MAX_COVERAGE_INSTRUMENTS) {
        const batch = runIds.slice(i, i + MAX_COVERAGE_INSTRUMENTS);
        const keys: string[] = [];
        for (const id of batch) for (const h of run.hours) keys.push(`${id}|${h}`);
        const job = this.#fetchChunk(batch, run.from, run.to, run.hours).finally(() => {
          for (const k of keys) if (this.#flying.get(k) === job) this.#flying.delete(k);
        });
        for (const k of keys) this.#flying.set(k, job);
        jobs.push(job);
      }
    }
    await Promise.all(jobs);
  }

  async #fetchChunk(ids: string[], from: number, to: number, hours: readonly number[]): Promise<void> {
    const gen = this.#gen;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('coverage timeout')), COVERAGE_TIMEOUT_MS);
      (timer as { unref?: () => void }).unref?.();
    });
    let answer: CoverageAnswer;
    try {
      answer = await Promise.race([this.#coverage(ids, 'trades', from, to), deadline]);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
    // An invalidation landed while this request was in flight: do not pin pre-heal coverage into the cache.
    if (gen !== this.#gen) return;
    const now = this.#now(), settledAt = Math.min(now, answer.asOf) - SETTLE_MARGIN_MS;
    const byId = new Map(answer.instruments.map(inst => [inst.id, inst] as const));
    for (const id of ids) {
      const inst = byId.get(id);
      for (const h of hours) {
        const arr = new Uint8Array(60); // ST_HELD (0) default for omitted/unknown instruments
        if (inst) {
          const offset = Math.round((h - answer.from) / MINUTE);
          for (let m = 0; m < 60; m++) {
            const idx = offset + m;
            if (idx < 0 || idx >= inst.seconds.length) continue;
            const st = minuteState(inst.seconds[idx]!, inst.held[idx]!);
            arr[m] = st === 'missing' ? ST_MISSING : st === 'empty' ? ST_EMPTY : ST_HELD;
          }
        }
        const key = `${id}|${h}`;
        this.#hours.delete(key);
        this.#hours.set(key, { states: arr, final: h + HOUR <= settledAt, at: now });
      }
    }
    while (this.#hours.size > MAX_CACHED_HOURS) {
      const oldest = this.#hours.keys().next().value;
      if (oldest === undefined) break;
      this.#hours.delete(oldest);
    }
  }
}

// ---- Flow frame (24h seconds) splicing ------------------------------------------------------------------------------------------------

/** Returns true iff `cur` already holds any non-zero trade volume inside the 60-second minute starting at `minuteMs`. */
function hasLocalFlowMinute(cur: FlowSeriesFrame, minuteMs: number): boolean {
  const base = Math.round((minuteMs - cur.t0) / 1_000);
  if (base + 60 <= 0 || base >= cur.buy.length) return false;
  const lo = Math.max(0, base), hi = Math.min(cur.buy.length, base + 60);
  for (let i = lo; i < hi; i++) if (cur.buy[i]! > 0 || cur.sell[i]! > 0) return true;
  return false;
}

/**
 * Splices archived 1-minute `cflow` blocks into a server's `FlowFrame` strictly for healable missing completed minutes
 * (`gap.isHealable(id, t)`). Vetoes any minute where `own` already contains local volume (protecting against late trades
 * landing after coverage was cached), spreads `buy/60`, `sell/60`, `px`, and never zero-pads archive-only series past `maxT + MINUTE`.
 */
export function spliceFlowFrame(
  own: FlowFrame,
  ids: readonly string[],
  from: number,
  to: number,
  blocks: readonly ChartBlock[],
  gap: GapMap,
  onVeto?: (id: string, minuteMs: number) => void,
): FlowFrame {
  const start = Math.floor(from / MINUTE) * MINUTE, end = Math.ceil(to / MINUTE) * MINUTE;
  const preferred = new Set<string>();
  for (const s of own.instruments) preferred.add(s.id);
  for (const id of ids) if (gap.hasNonMissing(id)) preferred.add(id);
  const nameOf = nameOfFor(ids, preferred);
  const mine = new Map(own.instruments.map(s => [s.id, s] as const));

  const byId = new Map<string, { t: number; buy: number; sell: number; px: number }[]>();
  for (const b of blocks) {
    eachFlowMinute(b, nameOf, start, end, (id, t, buy, sell, px) => {
      if (!gap.isHealable(id, t)) return;
      const cur = mine.get(id);
      if (cur && hasLocalFlowMinute(cur, t)) { onVeto?.(id, t); return; }
      let list = byId.get(id);
      if (!list) { list = []; byId.set(id, list); }
      list.push({ t, buy, sell, px });
    });
  }
  if (!byId.size) return own;

  const out: FlowSeriesFrame[] = [];
  for (const cur of own.instruments) {
    const fills = byId.get(cur.id);
    if (!fills?.length) { out.push(cur); continue; }
    out.push(mergeSeriesSeconds(cur, fills));
    byId.delete(cur.id);
  }
  // Archived instruments with no local series yet inside [from, to): end at maxT + MINUTE (never zero-pad up to now).
  for (const [id, fills] of byId) {
    if (mine.has(id) || !fills.length) continue;
    let minT = Infinity, maxT = -Infinity;
    for (const f of fills) { if (f.t < minT) minT = f.t; if (f.t > maxT) maxT = f.t; }
    const n = Math.round((maxT + MINUTE - minT) / 1_000);
    if (!(n > 0)) continue;
    const buy = new Float32Array(n), sell = new Float32Array(n), px = new Float32Array(n);
    writeMinuteSeconds(buy, sell, px, minT, fills);
    out.push({ id, t0: minT, buy, sell, px });
  }
  return { from: own.from, to: own.to, instruments: out };
}

function mergeSeriesSeconds(cur: FlowSeriesFrame, fills: readonly { t: number; buy: number; sell: number; px: number }[]): FlowSeriesFrame {
  let minT = cur.t0, maxEnd = cur.t0 + cur.buy.length * 1_000;
  for (const f of fills) { if (f.t < minT) minT = f.t; if (f.t + MINUTE > maxEnd) maxEnd = f.t + MINUTE; }
  const n = Math.round((maxEnd - minT) / 1_000);
  const buy = new Float32Array(n), sell = new Float32Array(n), px = new Float32Array(n);
  const offset = Math.round((cur.t0 - minT) / 1_000);
  buy.set(cur.buy, offset);
  sell.set(cur.sell, offset);
  if (cur.px) px.set(cur.px, offset);
  writeMinuteSeconds(buy, sell, px, minT, fills);
  return { id: cur.id, t0: minT, buy, sell, px };
}

function writeMinuteSeconds(buy: Float32Array, sell: Float32Array, px: Float32Array, t0: number, fills: readonly { t: number; buy: number; sell: number; px: number }[]): void {
  for (const f of fills) {
    const base = Math.round((f.t - t0) / 1_000);
    if (base < 0 || base + 60 > buy.length) continue;
    const bSec = f.buy / 60, sSec = f.sell / 60;
    for (let k = 0; k < 60; k++) { buy[base + k] = bSec; sell[base + k] = sSec; px[base + k] = f.px; }
  }
}

// ---- Flow minutes splicing -----------------------------------------------------------------------------------------------------------

/**
 * Splices archived 1-minute `cflow` blocks into a server's `FlowMinutesFrame`:
 * - Before `covFrom` (older than server retention): fills unconditionally from `cflow`.
 * - At or after `covFrom` (within server retention, including before a quiet market's first trade): fills ONLY `gap.isHealable(id, t)`
 *   and vetoes any minute where `own` already contains non-zero local volume.
 */
export function spliceFlowMinutes(
  own: FlowMinutesFrame,
  ids: readonly string[],
  a: number,
  end: number,
  blocks: readonly ChartBlock[],
  gap: GapMap | null,
  covFrom: number,
  onVeto?: (id: string, minuteMs: number) => void,
): FlowMinutesFrame {
  const n = Math.round((end - a) / MINUTE);
  if (!(n > 0)) return own;
  const preferred = new Set<string>();
  for (const s of own.instruments) preferred.add(s.id);
  if (gap) for (const id of ids) if (gap.hasNonMissing(id)) preferred.add(id);
  const nameOf = nameOfFor(ids, preferred);

  const mine = new Map(own.instruments.map(s => [s.id, s] as const));
  const held = new Map<string, FlowMinutesSeries>();
  const firsts = new Map<string, number>();

  const ensureSeries = (id: string): FlowMinutesSeries => {
    let s = held.get(id);
    if (!s) {
      s = { id, t0: a, buy: new Float32Array(n), sell: new Float32Array(n), px: new Float32Array(n), lo: new Float32Array(n), hi: new Float32Array(n) };
      const after = mine.get(id);
      if (after) {
        const cols = ['buy', 'sell', 'px', 'lo', 'hi'] as const;
        const startIdx = Math.round((after.t0 - a) / MINUTE);
        if (startIdx >= 0 && startIdx < n) {
          const take = Math.min(after.buy.length, n - startIdx);
          for (const k of cols) s[k].set(after[k].subarray(0, take), startIdx);
          firsts.set(id, startIdx);
        } else if (startIdx < 0) {
          const skip = -startIdx, take = Math.min(after.buy.length - skip, n);
          if (take > 0) {
            for (const k of cols) s[k].set(after[k].subarray(skip, skip + take), 0);
            firsts.set(id, 0);
          }
        }
      }
      held.set(id, s);
    }
    return s;
  };

  for (const b of blocks) {
    eachFlowMinute(b, nameOf, a, end, (id, t, buy, sell, px) => {
      const after = mine.get(id);
      if (gap && t >= covFrom) {
        if (!gap.isHealable(id, t)) return;
        if (after && t >= after.t0) {
          const idx = Math.round((t - after.t0) / MINUTE);
          if (idx >= 0 && idx < after.buy.length && (after.buy[idx]! > 0 || after.sell[idx]! > 0)) { onVeto?.(id, t); return; }
        }
      } else {
        if (after && t >= after.t0) return;
      }
      const i = Math.round((t - a) / MINUTE);
      if (i < 0 || i >= n) return;
      const s = ensureSeries(id), delta = buy - sell;
      if (!firsts.has(id) || i < firsts.get(id)!) firsts.set(id, i);
      s.buy[i] = buy; s.sell[i] = sell; s.px[i] = px;
      s.lo[i] = Math.min(0, delta); s.hi[i] = Math.max(0, delta);
    });
  }

  if (!held.size) return own;
  const out: FlowMinutesSeries[] = own.instruments.filter(s => !held.has(s.id));
  for (const [id, s] of held) {
    const first = firsts.get(id);
    if (first === undefined) continue;
    out.push({
      id, t0: a + first * MINUTE,
      buy: s.buy.subarray(first), sell: s.sell.subarray(first), px: s.px.subarray(first), lo: s.lo.subarray(first), hi: s.hi.subarray(first),
    });
  }
  return { from: own.from, to: end, instruments: out };
}

// ---- Footprint gap partitioning (15m wide vs 1m fine boundary slots) ----------------------------------------------------------------

export interface FootprintGapPlan {
  /** Healable 15-minute slots eligible for `cwide` / `crowswide` (`id|slotMs` keys). */
  wideSlots: Set<string>;
  /** Earliest/latest bounds covering `wideSlots`, or null when empty. */
  wideBounds: { from: number; to: number } | null;
  /** Healable 1-minute slots requiring `cbars` / `crows` (`id|minuteMs` keys). */
  fineMinutes: Set<string>;
  /** Earliest/latest bounds covering `fineMinutes`, or null when empty. */
  fineBounds: { from: number; to: number } | null;
}

/**
 * Splits healable missing minutes inside `[from, to)` into whole 15-minute slots (`cwide`/`crowswide`, tiny 8-day files) when
 * `tfMs` is a multiple of 15 minutes and all 15 minutes of the slot are healable for that instrument, and 1-minute slots (`cbars`/`crows`)
 * for boundary/mixed 15-minute slots or sub-15m timeframes. Uses `gap.isHealable` consistently with flow, prints, and liquidations.
 */
export function planFootprintGaps(
  ids: readonly string[],
  from: number,
  to: number,
  tfMs: number,
  gap: GapMap,
): FootprintGapPlan {
  const wideSlots = new Set<string>(), fineMinutes = new Set<string>();
  let wLo = Infinity, wHi = -Infinity, fLo = Infinity, fHi = -Infinity;
  const allowWide = tfMs % WIDE_MS === 0;

  // Deduplicate Binance spot aliases to the resolved target so a slot is planned once.
  const preferred = new Set<string>();
  for (const id of ids) if (gap.hasNonMissing(id)) preferred.add(id);
  const spot = spotTarget(ids, preferred);
  const targets: string[] = [];
  let spotAdded = false;
  for (const id of ids) {
    if (id === SPOT.archived || id === SPOT.server) {
      if (spot && !spotAdded) { spotAdded = true; targets.push(spot); }
    } else {
      targets.push(id);
    }
  }

  for (const id of targets) {
    const slotStart = Math.floor(from / WIDE_MS) * WIDE_MS;
    for (let s = slotStart; s < to; s += WIDE_MS) {
      const slotEnd = s + WIDE_MS;
      const inLo = Math.max(from, s), inHi = Math.min(to, slotEnd);
      let missCount = 0;
      for (let m = inLo; m < inHi; m += MINUTE) if (gap.isHealable(id, m)) missCount++;
      if (missCount === 0) continue;
      if (allowWide && s >= from && slotEnd <= to && missCount === 15) {
        wideSlots.add(`${id}|${s}`);
        if (s < wLo) wLo = s;
        if (slotEnd > wHi) wHi = slotEnd;
      } else {
        for (let m = inLo; m < inHi; m += MINUTE) {
          if (!gap.isHealable(id, m)) continue;
          fineMinutes.add(`${id}|${m}`);
          if (m < fLo) fLo = m;
          if (m + MINUTE > fHi) fHi = m + MINUTE;
        }
      }
    }
  }
  return {
    wideSlots,
    wideBounds: wHi > wLo ? { from: wLo, to: wHi } : null,
    fineMinutes,
    fineBounds: fHi > fLo ? { from: fLo, to: fHi } : null,
  };
}

// ---- Prints and liquidations deduplication -------------------------------------------------------------------------------------------

/** Keeps local prints intact and appends archived prints that do not duplicate an existing local print. */
export function mergePrints(own: readonly Print[], archived: readonly Print[]): Print[] {
  if (!archived.length) return [...own];
  if (!own.length) return [...archived];
  const seen = new Set<string>();
  for (const p of own) seen.add(`${p.id}|${p.t}|${p.side}|${Math.round(p.usd)}`);
  const out = [...own];
  for (const p of archived) {
    const key = `${p.id}|${p.t}|${p.side}|${Math.round(p.usd)}`;
    if (!seen.has(key)) { seen.add(key); out.push(p); }
  }
  return out;
}

/**
 * Keeps local liquidations intact and appends archived liquidations that match neither an exact `liquidationKey`
 * nor a strict one-to-one boundary match (same `id`, `side`, `kind`, `|dt| <= 1000 ms`, USD within 0.5%, reported price within 0.2%).
 * One-to-one matching ensures distinct liquidations in a cascade are never collapsed by a single local event.
 */
export function mergeLiquidations(own: readonly Liquidation[], archived: readonly Liquidation[]): Liquidation[] {
  if (!archived.length) return [...own];
  if (!own.length) return [...archived];
  const exact = new Set<string>();
  const byBucket = new Map<string, { item: Liquidation; matched: boolean }[]>();
  for (const l of own) {
    exact.add(liquidationKey(l));
    const sec = Math.floor(l.t / LIQ_FUZZY_MS), bk = `${l.id}|${l.side}|${l.kind}|${sec}`;
    let list = byBucket.get(bk);
    if (!list) { list = []; byBucket.set(bk, list); }
    list.push({ item: l, matched: false });
  }
  const consumeFuzzy = (l: Liquidation): boolean => {
    const sec = Math.floor(l.t / LIQ_FUZZY_MS);
    let best: { item: Liquidation; matched: boolean } | null = null;
    let bestDt = Infinity;
    for (let ds = -1; ds <= 1; ds++) {
      const list = byBucket.get(`${l.id}|${l.side}|${l.kind}|${sec + ds}`);
      if (!list) continue;
      for (const entry of list) {
        if (entry.matched) continue;
        const cur = entry.item, dt = Math.abs(cur.t - l.t);
        if (dt > LIQ_FUZZY_MS) continue;
        if (Math.abs(cur.usd - l.usd) > Math.max(1, LIQ_FUZZY_USD_RATIO * Math.max(cur.usd, l.usd))) continue;
        if (Math.abs(cur.reported - l.reported) > Math.max(1e-6, LIQ_FUZZY_PX_RATIO * Math.max(cur.reported, l.reported))) continue;
        if (dt < bestDt) { bestDt = dt; best = entry; }
      }
    }
    if (!best) return false;
    best.matched = true;
    return true;
  };
  const out = [...own];
  for (const l of archived) {
    const key = liquidationKey(l);
    if (exact.has(key) || consumeFuzzy(l)) continue;
    exact.add(key);
    out.push(l);
  }
  return out;
}
