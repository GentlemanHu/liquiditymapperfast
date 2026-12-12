import { COLUMN_MS } from '../../shared/recorder.ts';
import {
  HOUR_MS, clipCoverage, decodeHour, footprintVolume, fullerFootprint, heldOf, hourWork, hoursToRead, joinParts, noRows,
  openHourParts, ownsMinute, ownsTime, planAbsorption, planCoverage, planFootprint, planImport, tradeImport, tradesCut, within,
  type Held, type HistoryColumn, type HistoryLatest, type HistoryRows, type TradeImport,
} from '../../shared/history-hour.ts';
import { parseTilesInfo, type TilesInfo } from '../archive/tiles.ts';

export {
  HOUR_MS, clipCoverage, decodeHour, footprintVolume, fullerFootprint, heldOf, hourWork, hoursToRead, joinParts, noRows,
  openHourParts, ownsMinute, ownsTime, planAbsorption, planCoverage, planFootprint, planImport, tradeImport, tradesCut, within,
  type Held, type HistoryColumn, type HistoryLatest, type HistoryRows, type TradeImport,
};

/**
 * The recorded history (hlm-history): minute columns of the default books, and their taker flow, liquidations, open interest, large trades,
 * footprint minutes, absorption candidates and the stretches their trades were recorded over, recorded on a server by the same rules as this
 * page records them, one compressed file per hour. Read once when the page opens, into the recordings, while the engine already runs on the
 * live feeds; the engine is given them when they are in (shared/engine.ts `attach`), so the panes show the day before the visit. A
 * minute the page already holds with at least as many samples stays as it is, and a book whose minutes here lie on another grid step than
 * the page's own keeps its own (the engine holds one step per book).
 */

/**
 * Hour files read at once. The service is behind Cloudflare (HTTP/2 and 3: one connection, many streams), and a fresh visit's day is some
 * 25 files of 0.5-1 MB: four at a time left the line idle between round trips (3.4 s for 17 MB on a fast line, Research_Findings.md). A
 * slow or data-saving line keeps four: the import gives up at its budget, and eight files half read then would be none whole.
 */
const PARALLEL = 8, PARALLEL_SLOW = 4;
const parallelFiles = (): number => {
  const link = (globalThis.navigator as { connection?: { saveData?: boolean; effectiveType?: string } } | undefined)?.connection;
  return link && (link.saveData === true || /(^|-)(2g|3g)$/.test(link.effectiveType ?? '')) ? PARALLEL_SLOW : PARALLEL;
};

type Fetch = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number; headers?: { get(name: string): string | null }; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>;

export interface ImportOptions {
  /** The service's folder for the coin (`historyUrl`). */
  url: string;
  /** What the page holds, read from its recordings. */
  held: Held;
  /** Adds columns to the recordings (memory and storage); returns how many it took. */
  add: (columns: HistoryColumn[]) => number;
  /** Adds the other recordings (flow, liquidations, open interest, large trades, trade coverage) the same way; returns how many it took. */
  addRows?: (rows: HistoryRows) => number;
  since: number; now: number;
  /**
   * The whole import gives up after this, and the service's `latest.json` after `latestMs`: the page's map waits for it, so a service that
   * is slow or gone costs a visit a few seconds at most (the engine starts with what has arrived).
   */
  budgetMs?: number; latestMs?: number;
  /**
   * The device's share of the history (`HISTORY_WORK`, app/history-window.ts: footprint rows and large trades, `hourWork`), what it holds of
   * its own recordings already spent (`Recordings.work`). Bounded, the hours are read one at a time, newest first: the hour that would pass it
   * keeps the newest minutes of its footprint and large trades that fit (`tradesCut`), and every older hour is taken light (`decodeHour`):
   * their books, flow, open interest, liquidations and absorption, which cost little, without their footprint minutes and large trades. No
   * hour is taken whole past the share, the newest included (2026-12-04: on 2026-12-03 an hour alone held up to twice a phone's share). So a
   * busy market costs a phone the older minutes' trades, never its page, and its map keeps the hours it reads.
   */
  work?: number;
  fetcher?: Fetch;
  /** The service's `latest.json` asked for already (`readLatest`, while the page's recordings were read back): it is not asked again. */
  latest?: Promise<LatestAnswer>;
}

/** The next task: what runs on this thread between (the engine's passes) gets its turn. */
const nextTask = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

/** What the service's `latest.json` said, or why it could not be read (`readLatest`). */
export type LatestAnswer = { latest: HistoryLatest; error?: undefined } | { latest?: undefined; error: string };

/**
 * The service's `latest.json`, given up after `latestMs` or when `signal` aborts; never rejects. The import asks for it first; a page asks
 * for it while its recordings are read back (app/browser/feeds.worker.ts), so the import does not wait a round trip for it after them.
 */
export async function readLatest(url: string, { latestMs = 2_000, fetcher = (u, init) => fetch(u, init), signal }: { latestMs?: number; fetcher?: Fetch; signal?: AbortSignal } = {}): Promise<LatestAnswer> {
  const first = new AbortController(), timer = setTimeout(() => first.abort(), latestMs), stop = (): void => first.abort();
  signal?.addEventListener('abort', stop);
  try {
    const response = await fetcher(`${url}/latest.json`, { signal: first.signal });
    if (!response.ok) return { error: `latest.json: HTTP ${response.status}` };
    const latest = await response.json() as HistoryLatest | null;
    if (!latest || latest.v !== 1 || typeof latest.steps !== 'object' || latest.steps === null) return { error: `latest.json: unreadable (${latest === null ? 'null' : typeof latest})` };
    return { latest };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}

/**
 * Reads the hours the page lacks, newest first (what runs out of time is the oldest), and adds their minutes; resolves with what it did and
 * the service's grid steps, never rejects.
 */
export async function importHistory({ url, held, add, addRows, since, now, budgetMs = 5_000, latestMs = 2_000, work = Infinity, fetcher = (u, init) => fetch(u, init), latest: asked }: ImportOptions): Promise<{ hours: number; columns: number; rows: number; failed: number; read: number[]; over: number; steps?: Record<string, number>; tiles?: TilesInfo | null; error?: string }> {
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), budgetMs);
  // `over`: the hours whose footprint minutes and large trades were cut or left out, past the device's share (`work`).
  const done = { hours: 0, columns: 0, rows: 0, failed: 0, read: [] as number[], over: 0 };
  const bounded = Number.isFinite(work);
  let spent = 0, light = false;
  try {
    const answer = await (asked ?? readLatest(url, { latestMs, fetcher, signal: abort.signal }));
    if (answer.error !== undefined) return { ...done, error: answer.error };
    let latest = answer.latest;
    const steps: Record<string, number> = {};
    for (const [inst, step] of Object.entries(latest.steps)) if (typeof step === 'number' && step > 0 && Number.isFinite(step)) steps[inst] = step;
    latest = { ...latest, steps };
    const before = Math.floor(now / COLUMN_MS) * COLUMN_MS;
    const queue = hoursToRead(latest, held, since, now).reverse();
    const address = (n: number): string => `${url}/m1/${String(n).padStart(13, '0')}.bin`;
    const parts = openHourParts(latest);
    /** The open hour from its pieces and tail, read at once (`openHourParts`); null when any of them fails, and the whole hour is read. */
    const openFromParts = async (hour: number): Promise<ArrayBuffer | null> => {
      if (hour !== latest.open || !parts) return null;
      // The first part that fails stops the others: the whole hour is read instead, within the same budget.
      const own = new AbortController(), stop = (): void => own.abort();
      abort.signal.addEventListener('abort', stop);
      try {
        return joinParts(await Promise.all(parts.map(async n => {
          const r = await fetcher(address(n), { signal: own.signal });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.arrayBuffer();
        })), hour);
      } catch { own.abort(); return null; } finally { abort.signal.removeEventListener('abort', stop); }
    };
    const worker = async (): Promise<void> => {
      for (let hour = queue.shift(); hour !== undefined && !abort.signal.aborted; hour = queue.shift()) {
        try {
          let buffer = await openFromParts(hour), cache = '';
          if (!buffer) {
            const r = await fetcher(address(hour), { signal: abort.signal });
            buffer = r.ok ? await r.arrayBuffer() : null;
            cache = r.headers?.get('cache-control') ?? '';
          }
          // Weighed before it is read, over what is kept of it: the hour whose trades would pass the device's share keeps its newest minutes
          // that fit, and every older one is taken light (trades with a hole in the middle would be half a history; the newest minutes are
          // the ones kept whole).
          const cut = !bounded ? { from: -Infinity, work: 0 } : light || !buffer ? { from: Infinity, work: 0 } : tradesCut(buffer, Math.max(since, hour), before, work - spent);
          const file = buffer ? decodeHour(buffer, cut.from) : null;
          buffer = null;
          if (!file || file.hour !== hour) { done.failed++; continue; }
          spent += cut.work;
          if (cut.from > -Infinity) { done.over++; light = true; }
          // Decoding, taking the columns and taking the rest are each a task of their own: the page's engine runs its live feeds on this
          // thread meanwhile, and an hour in one go held the book still for a few hundred milliseconds.
          await nextTask();
          const take = planImport(held, file.columns, since, before, latest.steps);
          // What is added counts as held, so a later hour (or a minute sent twice) is judged against it.
          for (const c of take) { held.samples.set(`${c.inst}|${c.column.t}`, c.column.n); if (!held.steps.has(c.inst)) held.steps.set(c.inst, c.step); }
          done.columns += add(take);
          if (addRows) { await nextTask(); done.rows += addRows(within(file.rows, since, before)); }
          done.hours++;
          // A sealed hour (the service answers it `immutable`; an hour still open, or a copy of it a cache kept, is not) will not change:
          // it is not read again (`Held.imported`).
          if (hour + HOUR_MS <= before && hour !== latest.open && /\bimmutable\b/.test(cache)) { done.read.push(hour); held.imported.add(hour); }
        } catch { done.failed++; }
      }
    };
    // A bounded import reads one file at a time: what it holds is what it has weighed, and a phone holds one file being read, not eight.
    await Promise.all(Array.from({ length: bounded ? 1 : parallelFiles() }, worker));
    // The long history's tiles (app/archive/): read by the page from the same answer, never asked for again.
    return { ...done, steps, tiles: parseTilesInfo(latest.tiles) };
  } catch (error) {
    return { ...done, error: error instanceof Error ? error.message : String(error) };
  } finally { clearTimeout(timer); }
}
