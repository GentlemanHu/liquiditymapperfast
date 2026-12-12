import type { ColumnSet, ColumnsFrame } from '../../shared/columns.ts';
import type { DataSource } from '../source.ts';
import { ArchiveClient, type ArchiveWorker } from './archive-client.ts';
import type { ArchiveChange, HeldWindow, TileFetch } from './archive-source.ts';
import { ARCHIVED_SET } from './gap-plan.ts';
import { parseTilesInfo, type TilesInfo } from './tiles.ts';

/**
 * Local-server heatmap depth-tile gap-healing (`ServerSource`, BTC): wraps `source.columns` in fill-only mode (`gapsOnly: true`) so
 * unrecorded downtime windows (and views panned past the server's 7-day SQLite retention) seamlessly inherit the history service's
 * quantized depth tiles in browser memory without ever overwriting a local server column or touching `depth-v2.sqlite`.
 *
 * Key invariants:
 * - Zero network overhead on gap-free servers (`latest.json` is fetched lazily only after a real archived-book gap is seen).
 * - Never emits `onChange(null)` (`expireWhole()`): info arrivals warm only tracked gap windows and deliver narrow `fillOnly` splices.
 * - Tracks explicit unresolved gap intervals (`#openGaps`) so only gap windows are kept/polled (stopping `head.bin` polling once healed),
 *   local-only books never trigger tile fetches, and `archiveRange` reads strictly from cache without triggering cascading pack downloads.
 * - Falls back cleanly if the archive worker fails (re-fetches local columns and disables healing rather than dropping the heatmap).
 */

const MINUTE = 60_000;
/** How often `latest.json` may be re-checked when an unhealed recent gap lies past `info.through`. */
const REFRESH_MS = 20 * MINUTE;
/** Backoff after a failed `latest.json` read (and 5x when `latest.json` carries no `tiles` section). */
const RETRY_MS = 60_000;

export interface TileGapHealerOptions {
  /** Coin folder base URL (e.g. `https://history.liquiditymapper.com/v1/btc`). */
  base: string;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  /** Custom worker factory for tests (null runs `ArchiveColumns` inline). */
  spawn?: () => ArchiveWorker | null;
}

interface GapSpan { from: number; to: number; ids: string[] }

const emptySet = (id: string, step = 0): ColumnSet => ({
  id, step, times: [], counts: [], samples: [], bins: new Int32Array(0), bid: new Float32Array(0), ask: new Float32Array(0),
});

/** Computes merged contiguous missing time intervals across archived books requested in `ids`, inside `[from, Math.min(to, ceiling))`. */
export function findArchivedColumnGaps(
  frame: ColumnsFrame,
  ids: readonly string[],
  from: number,
  to: number,
  stepMs: number,
  ceiling: number,
): GapSpan[] {
  const lo = Math.ceil(from / stepMs) * stepMs, hi = Math.min(to, ceiling);
  if (!(hi > lo)) return [];
  const byId = new Map(frame.instruments.map(s => [s.id, s] as const));
  const raw: { from: number; to: number; id: string }[] = [];
  for (const id of ids) {
    if (!ARCHIVED_SET.has(id)) continue;
    const set = byId.get(id);
    if (!set || !set.times.length) {
      const end = Math.floor(hi / stepMs) * stepMs;
      if (end > lo) raw.push({ from: lo, to: end, id });
      continue;
    }
    const have = new Set(set.times);
    let runStart = -1;
    for (let t = lo; t < hi && t + stepMs <= ceiling; t += stepMs) {
      if (!have.has(t)) {
        if (runStart < 0) runStart = t;
      } else if (runStart >= 0) {
        raw.push({ from: runStart, to: t, id });
        runStart = -1;
      }
    }
    if (runStart >= 0) raw.push({ from: runStart, to: Math.min(hi, Math.floor(ceiling / stepMs) * stepMs), id });
  }
  if (!raw.length) return [];
  raw.sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: GapSpan[] = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last && r.from <= last.to) {
      last.to = Math.max(last.to, r.to);
      if (!last.ids.includes(r.id)) last.ids.push(r.id);
    } else {
      merged.push({ from: r.from, to: r.to, ids: [r.id] });
    }
  }
  return merged;
}

export class TileGapHealer {
  readonly #ownColumns: DataSource['columns'];
  readonly #archive: ArchiveClient;
  readonly #fetch: (url: string, init?: RequestInit) => Promise<Response>;
  readonly #now: () => number;
  #info: TilesInfo | null = null;
  #infoAt = 0;
  #retryAt = 0;
  #reading: Promise<void> | null = null;
  #listener: ((change: ArchiveChange) => void) | null = null;
  #disabled = false;
  /** Unresolved gap intervals per requested `stepMs` (only these are polled/retained and forwarded on tile arrivals). */
  #openGaps = new Map<number, GapSpan[]>();
  /** Last step the map reported via `archiveView`. */
  #viewStepMs = 0;

  constructor(source: DataSource, private readonly options: TileGapHealerOptions) {
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#now = options.now ?? Date.now;
    this.#ownColumns = source.columns.bind(source);
    this.#archive = new ArchiveClient(options.base, options.spawn, options.fetch ? (url, init) => options.fetch!(url, init) as ReturnType<TileFetch> : undefined);
    this.#archive.onChange = change => this.#onArchiveChange(change);
    source.columns = (ids, from, to, stepMs, close, early) => this.#columns(ids, from, to, stepMs, close, early);
    source.setArchiveListener = listener => { this.#listener = listener; };
    source.archiveRange = (ids, from, to, stepMs, grids) => this.#archiveRange(ids, from, to, stepMs, grids);
    source.archiveView = (stepMs, windows) => this.#archiveView(stepMs, windows);
  }

  get info(): TilesInfo | null { return this.#info; }

  #syncArchiveView(stepMs: number): void {
    const tileStep = stepMs === MINUTE ? 2 * MINUTE : stepMs;
    const windows: HeldWindow[] = [];
    for (const [s, spans] of this.#openGaps) {
      if ((s === MINUTE ? 2 * MINUTE : s) !== tileStep) continue;
      for (const g of spans) windows.push({ from: g.from, to: g.to });
    }
    this.#archive.view(tileStep, windows);
  }

  #archiveView(stepMs: number, _windows: readonly HeldWindow[]): void {
    this.#viewStepMs = stepMs;
    // Pin and refresh ONLY unresolved gap intervals — never the entire live view (prevents indefinite head.bin polling).
    this.#syncArchiveView(stepMs);
  }

  #onArchiveChange(change: ArchiveChange): void {
    // Never forward whole-view `null` invalidations (`expireWhole()`): healing works strictly through narrow `fillOnly` range arrivals.
    if (!change || !this.#listener || this.#disabled) return;
    const targets = change.level === 2 ? [2 * MINUTE, MINUTE] : [change.level * MINUTE];
    for (const stepMs of targets) {
      const spans = this.#openGaps.get(stepMs);
      if (!spans?.length) continue;
      for (const g of spans) {
        const lo = Math.max(change.from, g.from), hi = Math.min(change.to, g.to);
        if (hi > lo) this.#listener({ level: stepMs / MINUTE, from: lo, to: hi });
      }
    }
  }

  async #columns(ids: string[], from: number, to: number, stepMs: number, close = false, early = false): Promise<ColumnsFrame> {
    const frame = await this.#ownColumns(ids, from, to, stepMs, close, early);
    if (close || this.#disabled) return frame;
    const archIds = ids.filter(id => ARCHIVED_SET.has(id));
    if (!archIds.length) return frame;
    const now = this.#now(), safeCeiling = Math.floor((now - 2 * MINUTE) / stepMs) * stepMs;
    const gaps = findArchivedColumnGaps(frame, archIds, from, to, stepMs, safeCeiling);
    if (!gaps.length) {
      if (this.#openGaps.delete(stepMs)) this.#syncArchiveView(this.#viewStepMs || stepMs);
      return frame;
    }

    this.#openGaps.set(stepMs, gaps);
    this.#syncArchiveView(stepMs);

    // Lazy `latest.json` load: only fetched once a real column gap is seen (or refreshed when an unhealed gap lies past `through`).
    if (!this.#info) {
      void this.#refreshInfo();
      return frame;
    }
    const tileStepMs = stepMs === MINUTE && this.#info.levels.includes(2) ? 2 * MINUTE : stepMs;
    const closedEnd = Math.floor(this.#info.through / tileStepMs) * tileStepMs;
    if (gaps.some(g => g.to > closedEnd) && now - this.#infoAt >= REFRESH_MS) {
      void this.#refreshInfo();
    }

    // Pass ONLY archived books into the archive worker so empty local-only books (MEXC, Aster, ...) can never fan out tile fetches!
    const localOnly: ColumnSet[] = [];
    const archSets: ColumnSet[] = [];
    const presentArch = new Set<string>();
    for (const s of frame.instruments) {
      if (ARCHIVED_SET.has(s.id)) { archSets.push(s); presentArch.add(s.id); }
      else localOnly.push(s);
    }
    const addedPlaceholders = archIds.filter(id => !presentArch.has(id));
    const archInput: ColumnsFrame = {
      from: frame.from, to: frame.to, stepMs: frame.stepMs,
      instruments: [...archSets, ...addedPlaceholders.map(id => emptySet(id))],
    };

    let extended: ColumnsFrame;
    try {
      extended = await this.#archive.extend(archInput, from, to, stepMs, undefined, true, false);
    } catch {
      // Worker failed after buffers were transferred: disable tile healing and re-read local server columns cleanly.
      this.#disabled = true;
      this.#openGaps.clear();
      return this.#ownColumns(ids, from, to, stepMs, close, early);
    }

    const finalArch = extended.instruments.filter(s => presentArch.has(s.id) || s.times.length > 0);
    const combined: ColumnsFrame = { ...frame, instruments: [...finalArch, ...localOnly] };
    // Keep only still-unresolved gaps so healed gaps stop pinning/polling packs.
    const remaining = findArchivedColumnGaps(combined, archIds, from, to, stepMs, safeCeiling);
    if (remaining.length) this.#openGaps.set(stepMs, remaining);
    else this.#openGaps.delete(stepMs);
    this.#syncArchiveView(stepMs);
    return combined;
  }

  /**
   * Called by `Hub.#archiveArrived` when background tiles land: reads strictly from the archive worker's cache (`cacheOnly = true`)
   * over ONLY the unresolved gap intervals overlapping `[from, to)`, with ZERO `/api/v2/columns` queries and `fillOnly: true`.
   */
  async #archiveRange(ids: string[], from: number, to: number, stepMs: number, grids?: Readonly<Record<string, number>>): Promise<ColumnsFrame> {
    const empty: ColumnsFrame = { from, to, stepMs, instruments: [], fillOnly: true };
    if (this.#disabled || !this.#info) return empty;
    const spans = this.#openGaps.get(stepMs);
    if (!spans?.length) return empty;
    const archSet = new Set(ids.filter(id => ARCHIVED_SET.has(id)));
    if (!archSet.size) return empty;

    const pieces: { from: number; to: number; ids: string[] }[] = [];
    for (const g of spans) {
      const lo = Math.max(from, g.from), hi = Math.min(to, g.to);
      if (!(hi > lo)) continue;
      const gIds = g.ids.filter(id => archSet.has(id));
      if (gIds.length) pieces.push({ from: lo, to: hi, ids: gIds });
    }
    if (!pieces.length) return empty;

    const byId = new Map<string, ColumnSet[]>();
    for (const p of pieces) {
      const skeleton: ColumnsFrame = { from: p.from, to: p.to, stepMs, instruments: p.ids.map(id => emptySet(id, grids?.[id] ?? 0)) };
      let filled: ColumnsFrame;
      try {
        filled = await this.#archive.extend(skeleton, p.from, p.to, stepMs, grids, true, true);
      } catch {
        this.#disabled = true; this.#openGaps.clear(); return empty;
      }
      for (const s of filled.instruments) {
        if (!s.times.length) continue;
        let list = byId.get(s.id);
        if (!list) { list = []; byId.set(s.id, list); }
        list.push(s);
      }
    }
    const instruments: ColumnSet[] = [];
    for (const list of byId.values()) instruments.push(list.length === 1 ? list[0]! : joinDisjointSets(list));

    // Trim any resolved portion of `#openGaps` covered by the returned tiles so head polling stops once healed.
    if (instruments.length) {
      const coveredEnd = Math.min(to, Math.floor(this.#info.through / (stepMs === MINUTE ? 2 * MINUTE : stepMs)) * (stepMs === MINUTE ? 2 * MINUTE : stepMs));
      const nextSpans: GapSpan[] = [];
      for (const g of spans) {
        if (g.to <= from || g.from >= coveredEnd) { nextSpans.push(g); continue; }
        if (g.from < from) nextSpans.push({ from: g.from, to: from, ids: g.ids });
        if (g.to > coveredEnd) nextSpans.push({ from: coveredEnd, to: g.to, ids: g.ids });
      }
      if (nextSpans.length) this.#openGaps.set(stepMs, nextSpans);
      else this.#openGaps.delete(stepMs);
      this.#syncArchiveView(this.#viewStepMs || stepMs);
    }

    return { from, to, stepMs, instruments, fillOnly: true };
  }

  /** Kicks off tile fetches for currently remembered `#openGaps` after `latest.json` arrives or advances (no `onChange(null)`). */
  #warmOpenGaps(): void {
    if (!this.#info || this.#disabled) return;
    for (const [stepMs, spans] of this.#openGaps) {
      this.#syncArchiveView(stepMs);
      for (const g of spans) {
        const skeleton: ColumnsFrame = { from: g.from, to: g.to, stepMs, instruments: g.ids.map(id => emptySet(id)) };
        void this.#archive.extend(skeleton, g.from, g.to, stepMs, undefined, true, false).catch(() => { this.#disabled = true; this.#openGaps.clear(); });
      }
    }
  }

  #refreshInfo(): Promise<void> {
    const now = this.#now();
    if (this.#reading || now < this.#retryAt) return this.#reading ?? Promise.resolve();
    const job = this.#readInfo().catch(() => { this.#retryAt = this.#now() + RETRY_MS; }).finally(() => { if (this.#reading === job) this.#reading = null; });
    return this.#reading = job;
  }

  async #readInfo(): Promise<void> {
    const answer = await this.#fetch(`${this.options.base}/latest.json`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
    if (!answer.ok) throw new Error(`tiles latest.json answered ${answer.status}`);
    const body = await answer.json() as { tiles?: unknown };
    const next = parseTilesInfo(body.tiles);
    if (!next) { this.#retryAt = this.#now() + 5 * RETRY_MS; return; }
    const prev = this.#info;
    this.#info = next;
    this.#infoAt = this.#now();
    if (!prev || next.through > prev.through) {
      // Silent setInfo: never triggers Hub `expireWhole()`, instead warms only `#openGaps` packs directly.
      this.#archive.setInfo(next, true);
      this.#warmOpenGaps();
    }
  }
}

/** Concatenates disjoint time-ordered `ColumnSet` fragments for the same instrument and grid step. */
function joinDisjointSets(sets: readonly ColumnSet[]): ColumnSet {
  const step = sets[0]!.step, id = sets[0]!.id;
  const times: number[] = [], counts: number[] = [], samples: number[] = [];
  let totalBins = 0, totalCols = 0, anyLt = false;
  for (const s of sets) { totalBins += s.bins.length; totalCols += s.times.length; if (s.lt) anyLt = true; }
  const bins = new Int32Array(totalBins), bid = new Float32Array(totalBins), ask = new Float32Array(totalBins);
  const ltStride = anyLt ? sets.find(s => s.lt)!.lt!.length / sets.find(s => s.lt)!.times.length : 0;
  const lt = anyLt ? new Float32Array(totalCols * ltStride).fill(NaN) : undefined;
  let binOff = 0, colOff = 0;
  for (const s of sets) {
    for (let i = 0; i < s.times.length; i++) { times.push(s.times[i]!); counts.push(s.counts[i]!); samples.push(s.samples[i]!); }
    bins.set(s.bins, binOff); bid.set(s.bid, binOff); ask.set(s.ask, binOff);
    if (lt && s.lt) lt.set(s.lt, colOff * ltStride);
    binOff += s.bins.length; colOff += s.times.length;
  }
  return { id, step, times, counts, samples, bins, bid, ask, ...(lt ? { lt } : {}) };
}
