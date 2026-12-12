import type { IncomingMessage, ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { coveredMs, union, type CoverSpan, type CoverageRow, type SeamTrade, type TradeCoverage } from '../../shared/coverage.ts';
import type { FlowMinuteRow, FlowRecorder } from '../../shared/flow.ts';
import { adaptFootprintStep, listFits, type FootprintMinuteRow, type FootprintRecorder } from '../../shared/footprint.ts';
import { HOUR_MS, clipStretch, fullerFootprint, rebin, type HistoryLatest } from '../../shared/history-hour.ts';
import { liquidationKey, type Liquidation, type LiquidationStream } from '../../shared/liquidations.ts';
import type { Print, PrintStream } from '../../shared/prints.ts';
import { COLUMN_MS, RETENTION_MS, type Column, type DepthRecorder } from '../../shared/recorder.ts';
import { fullerFlowMinute } from '../../shared/recording-merge.ts';
import { mcpRefusal } from './mcp.mts';
import { commit } from './slow-log.mts';
import type { WorkLane } from './work-lane.mts';
import {
  HealFetcher,
  hasIncompatibleFootprintStep,
  unpackDepthColumnsFor,
  unpackTradeSliceFor,
  type FromHealWorker,
  type PackedHour,
  type ToHealWorker,
  type UnpackedTradeSlice,
} from './heal-worker.mts';

/**
 * Server-side SQLite self-healing for Plus members (`HEAL_PATH = '/api/v2/heal-membership'`).
 *
 * Completely independent of `Membership`, `Upstream`, `mcp-tools.mts`, and `HLM_MCP`:
 * - Holds the member's day pass in memory ONLY (never persisted, logged, or returned; capped at pass `exp` and 24 h).
 * - Verifies entitlement server-side on HTTP 200 from `.../v1/data/btc/latest.json` (discarding the secret link immediately).
 * - Backfills ONLY native-fidelity closed `m1/<hour>.bin` hours inside the rolling 48 h window (oldest first), never creating
 *   new instruments and never changing an instrument's established grid step on restart.
 * - Fetches, strictly decodes, and sorts off-thread in `heal-worker.mts`; unpacks and commits on the main thread in bounded
 *   per-instrument 15-minute `WorkLane` turns (zero whole-hour unpacking, zero `await` while any SQLite transaction is open).
 * - Enforces crash-safe write order: stage pending coverage -> flow -> prints -> liquidations -> footprint -> coverage -> clear
 *   pending coverage -> per-scope ledger (`heal_done`), with automatic crash recovery for pending coverage on retry/restart.
 */

export const HEAL_PATH = '/api/v2/heal-membership';
const BODY_BYTES = 8 << 10;
const MINUTE = COLUMN_MS;
const MAX_GRANT_MS = 24 * HOUR_MS;
const HEAL_WINDOW_MS = 48 * HOUR_MS;
const REFUSED_MS = 10 * MINUTE;
const VERIFY_FRESH_MS = 10 * MINUTE;
const RECHECK_MS = 20 * MINUTE;
const RETRY_MS = 60_000;
const MAX_HOUR_BACKOFF_MS = HOUR_MS;
const MAX_CORRUPT_TRIES = 3;
const IDLE_WORKER_MS = 15_000;
const TRADE_CHUNK_MS = 15 * MINUTE;
/** Floor before `now` for eligible trade minutes (avoids racing late live venue trades and unsealed archive part files). */
export const HEAL_SETTLE_MS = 15 * MINUTE;
/** Retention safety margin (avoids healing rows about to be pruned within minutes). */
export const HEAL_RETENTION_MARGIN_MS = 2 * HOUR_MS;
/** Binance spot aliases: archive uses `binancespot:BTCUSDT`, local server trades commonly use `binance:BTCUSDT:spot`. */
const SPOT = { archived: 'binancespot:BTCUSDT', server: 'binance:BTCUSDT:spot' } as const;
const ARCHIVED_MARKETS: readonly string[] = [
  'binance:BTCUSDT', 'binancespot:BTCUSDT', 'bybit:BTCUSDT', 'bybitspot:BTCUSDT',
  'okx:BTC-USDT-SWAP', 'okxspot:BTC-USDT', 'bitget:BTCUSDT', 'bitgetspot:BTCUSDT',
  'coinbase:BTC-USD', 'deribit:BTC-PERPETUAL', 'hyperliquid:BTC-PERP',
];
const SKIP_SCOPE = '*skip*';

/** Extracts `{ exp, ent }` from a pass format `v1.<base64url JSON>.<sig>`, or null for anything else. */
export function parseHealPass(pass: unknown): { exp: number; ent: number } | null {
  if (typeof pass !== 'string' || pass.length > 2_000 || !/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(pass)) return null;
  try {
    const o = JSON.parse(Buffer.from(pass.split('.')[1]!, 'base64url').toString('utf8')) as { exp?: unknown; ent?: unknown } | null;
    if (!o || typeof o.exp !== 'number' || !Number.isFinite(o.exp) || o.exp <= 0) return null;
    const ent = typeof o.ent === 'number' && Number.isSafeInteger(o.ent) && o.ent > 0 ? o.ent : 0;
    return { exp: o.exp, ent };
  } catch { return null; }
}

export type HealState = 'idle' | 'verifying' | 'running' | 'done' | 'refused' | 'error';

export interface HealStatusBody {
  connected: boolean;
  state: HealState;
  hours: number;
  minutes: number;
  lastRun: number | null;
  lastFrom: number | null;
  lastTo: number | null;
  error: string | null;
}

export interface HealEvent {
  from: number;
  to: number;
  ids: string[];
  rev: number;
}

/** Worker thread interface (or test stand-in). */
export interface HealThread {
  postMessage(message: ToHealWorker): void;
  on(event: 'message', take: (m: FromHealWorker) => void): unknown;
  on(event: 'error', take: (error: Error) => void): unknown;
  on(event: 'exit', take: (code: number) => void): unknown;
  unref(): void;
  terminate(): unknown;
}

function startHealThread(): HealThread {
  return new Worker(new URL('./heal-worker.mjs', import.meta.url), {
    workerData: { healWorker: true },
    resourceLimits: { maxOldGenerationSizeMb: 512 },
  });
}

/** Creates an inline `HealThread` backed by a `HealFetcher` (used in tests without spawning OS threads). */
export function inlineHealThread(fetcher: HealFetcher): HealThread {
  const msgListeners: ((m: FromHealWorker) => void)[] = [];
  const errListeners: ((e: Error) => void)[] = [];
  const exitListeners: ((code: number) => void)[] = [];
  const active = new Map<number, AbortController>();
  let dead = false;
  const emit = (m: FromHealWorker): void => { if (!dead) for (const fn of [...msgListeners]) fn(m); };
  return {
    postMessage(m: ToHealWorker) {
      if (dead) return;
      if (m.t === 'cancel') { for (const c of active.values()) c.abort(); active.clear(); return; }
      const ctrl = new AbortController();
      active.set(m.id, ctrl);
      const done = (): void => { if (active.get(m.id) === ctrl) active.delete(m.id); };
      if (m.t === 'verify') {
        void fetcher.verify(m.pass, ctrl.signal).then(res => { done(); emit(res.ok ? { id: m.id, t: 'verify', ok: true } : { id: m.id, t: 'verify', ok: false, status: res.status }); }, () => { done(); emit({ id: m.id, t: 'verify', ok: false, status: 'unreachable' }); });
      } else if (m.t === 'latest') {
        void fetcher.latest(ctrl.signal).then(res => { done(); emit(res.ok ? { id: m.id, t: 'latest', ok: true, latest: res.latest } : { id: m.id, t: 'latest', ok: false, status: res.status }); }, () => { done(); emit({ id: m.id, t: 'latest', ok: false, status: 'unreachable' }); });
      } else if (m.t === 'hour') {
        void fetcher.fetchHour(m.hour, ctrl.signal).then(res => {
          done();
          if (!res.ok) emit({ id: m.id, t: 'hour', ok: false, status: res.status });
          else if (res.missing) emit({ id: m.id, t: 'hour', ok: true, missing: true });
          else emit({ id: m.id, t: 'hour', ok: true, missing: false, packed: res.packed });
        }, () => { done(); emit({ id: m.id, t: 'hour', ok: false, status: 'corrupt' }); });
      }
    },
    on(event, take) {
      if (event === 'message') msgListeners.push(take as (m: FromHealWorker) => void);
      else if (event === 'error') errListeners.push(take as (e: Error) => void);
      else if (event === 'exit') exitListeners.push(take as (code: number) => void);
    },
    unref() {},
    terminate() {
      if (dead) return;
      dead = true;
      for (const c of active.values()) c.abort();
      active.clear();
      msgListeners.length = 0;
      for (const fn of [...exitListeners]) fn(0);
      errListeners.length = 0;
      exitListeners.length = 0;
    },
  };
}

export interface PendingCoverageRow {
  inst: string;
  t: number;
  span: Omit<CoverSpan, 'kind'>;
}

/**
 * Persisted ledger in `depth-v2.sqlite` (`heal_done`, `heal_pending_cov`, `heal_meta`), pruned with retention:
 * - `heal_done (hour, scope)` tracks completion per instrument/kind (`d:<inst>`, `t:<localId>`, `*skip*`) so a venue tracked later
 *   is still backfilled for already-visited hours.
 * - `heal_pending_cov` stages trade coverage intervals BEFORE `footprint.heal` and clears them AFTER `coverage.healRecovered`, so a
 *   crash or I/O error between the two connections is repaired automatically on retry/restart.
 * - `heal_meta` persists monotonic `healRev` across restarts so reconnecting browser tabs never miss server heals.
 */
export class HealLedger {
  readonly #db: DatabaseSync;
  readonly #insertDone;
  readonly #pruneDone;
  readonly #insertPending;
  readonly #deletePendingRange;
  readonly #prunePending;
  readonly #setMeta;
  readonly #done = new Set<string>();
  #rev = 0;

  constructor(dbPath: string, now: () => number = Date.now) {
    this.#db = new DatabaseSync(dbPath);
    this.#db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS heal_done (hour INTEGER NOT NULL, scope TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (hour, scope));
      CREATE TABLE IF NOT EXISTS heal_pending_cov (inst TEXT NOT NULL, t INTEGER NOT NULL, from_ms INTEGER NOT NULL, to_ms INTEGER NOT NULL, first_id TEXT, first_t INTEGER, last_id TEXT, last_t INTEGER, PRIMARY KEY (inst, t, from_ms));
      CREATE TABLE IF NOT EXISTS heal_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL);`);
    this.#insertDone = this.#db.prepare('INSERT OR REPLACE INTO heal_done (hour, scope, at) VALUES (?, ?, ?)');
    this.#pruneDone = this.#db.prepare('DELETE FROM heal_done WHERE hour < ?');
    this.#insertPending = this.#db.prepare('INSERT OR REPLACE INTO heal_pending_cov (inst, t, from_ms, to_ms, first_id, first_t, last_id, last_t) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    this.#deletePendingRange = this.#db.prepare('DELETE FROM heal_pending_cov WHERE inst = ? AND t >= ? AND t < ?');
    this.#prunePending = this.#db.prepare('DELETE FROM heal_pending_cov WHERE t < ?');
    this.#setMeta = this.#db.prepare('INSERT OR REPLACE INTO heal_meta (k, v) VALUES (?, ?)');
    const cutoff = now() - RETENTION_MS;
    for (const row of this.#db.prepare('SELECT hour, scope FROM heal_done WHERE hour >= ?').all(cutoff) as { hour: number; scope: string }[]) {
      this.#done.add(`${row.hour}|${row.scope}`);
    }
    const revRow = this.#db.prepare("SELECT v FROM heal_meta WHERE k = 'rev'").get() as { v: number } | undefined;
    if (revRow && Number.isSafeInteger(revRow.v) && revRow.v >= 0) this.#rev = revRow.v;
  }

  get rev(): number { return this.#rev; }

  bumpRev(): number {
    const next = this.#rev + 1;
    this.#rev = next;
    try {
      this.#setMeta.run('rev', next);
    } catch (error) {
      console.error('sqlite self-healing meta write failed:', error);
    }
    return next;
  }

  has(hour: number, scope: string): boolean {
    return this.#done.has(`${hour}|${SKIP_SCOPE}`) || this.#done.has(`${hour}|${scope}`);
  }

  isSkipped(hour: number): boolean {
    return this.#done.has(`${hour}|${SKIP_SCOPE}`);
  }

  markScopes(hour: number, scopes: readonly string[], at: number, expireBefore: number): void {
    if (!scopes.length) return;
    const db = this.#db;
    db.exec('BEGIN');
    try {
      for (const scope of scopes) this.#insertDone.run(hour, scope, at);
      this.#pruneDone.run(expireBefore);
      this.#prunePending.run(expireBefore);
      commit(db, 'heal ledger');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    for (const scope of scopes) this.#done.add(`${hour}|${scope}`);
    for (const key of this.#done) {
      const h = Number(key.slice(0, key.indexOf('|')));
      if (h < expireBefore) this.#done.delete(key);
    }
  }

  stagePendingCoverage(inst: string, spans: readonly Omit<CoverSpan, 'kind'>[]): void {
    if (!spans.length) return;
    const db = this.#db;
    db.exec('BEGIN');
    try {
      for (const s of spans) {
        const t = Math.floor(s.from / MINUTE) * MINUTE;
        this.#insertPending.run(inst, t, s.from, s.to, s.first?.id ?? null, s.first?.t ?? null, s.last?.id ?? null, s.last?.t ?? null);
      }
      commit(db, 'heal pending cov');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  clearPendingCoverage(inst: string, from: number, to: number): void {
    this.#deletePendingRange.run(inst, from, to);
  }

  loadPendingCoverage(since: number): PendingCoverageRow[] {
    const rows = this.#db.prepare('SELECT inst, t, from_ms, to_ms, first_id, first_t, last_id, last_t FROM heal_pending_cov WHERE t >= ? ORDER BY inst, from_ms').all(since) as {
      inst: string; t: number; from_ms: number; to_ms: number;
      first_id: string | null; first_t: number | null; last_id: string | null; last_t: number | null;
    }[];
    return rows.map(r => {
      const first: SeamTrade | undefined = r.first_id !== null && r.first_t !== null ? { id: r.first_id, t: r.first_t } : undefined;
      const last: SeamTrade | undefined = r.last_id !== null && r.last_t !== null ? { id: r.last_id, t: r.last_t } : undefined;
      return {
        inst: r.inst,
        t: r.t,
        span: { from: r.from_ms, to: r.to_ms, ...(first ? { first } : {}), ...(last ? { last } : {}) },
      };
    });
  }

  close(): void { this.#db.close(); }
}

export interface LocalHealerDeps {
  recorder: DepthRecorder;
  flow: FlowRecorder;
  footprint: FootprintRecorder;
  prints: PrintStream;
  liquidations: LiquidationStream;
  coverage: TradeCoverage;
  lane: WorkLane;
}

export interface LocalHealerOptions {
  dbPath?: string | null;
  start?: () => HealThread;
  now?: () => number;
  /** Resolves once startup jobs have been queued on `WorkLane` so healing serializes behind them. */
  ready?: Promise<void>;
  /** Rest delay (ms) between per-instrument WorkLane commit turns (default 10 ms). */
  turnRestMs?: number;
  /** Periodic re-check interval while connected (default 20 min; 0 disables periodic timer). */
  recheckMs?: number;
  /** Retry delay after transient fetch error (default 60 s; 0 disables retry timer). */
  retryMs?: number;
  /** Called whenever a heal commit persists data (even if a later turn in the hour errors/cancels). */
  onHealed?: (event: HealEvent) => void;
  /** Called when a heal pass finishes so coalesced WS notifications can flush immediately. */
  onRunEnd?: () => void;
}

interface TradeTarget {
  archivedId: string;
  localId: string;
  aliasIds: string[];
  legacyBoundary: number;
  firstSpanMinute: number;
}

interface HourPlan {
  hour: number;
  depthIds: string[];
  tradeTargets: TradeTarget[];
}

export class LocalHealer {
  readonly #deps: LocalHealerDeps;
  readonly #now: () => number;
  readonly #startThread: () => HealThread;
  readonly #ready: Promise<void>;
  readonly #turnRestMs: number;
  readonly #recheckMs: number;
  readonly #retryMs: number;
  readonly #onHealed?: (event: HealEvent) => void;
  readonly #onRunEnd?: () => void;
  readonly #ledger: HealLedger | null;

  #held: { pass: string; until: number } | null = null;
  #refused: { pass: string; at: number } | null = null;
  #verified: { pass: string; at: number } | null = null;
  #state: HealState = 'idle';
  #hours = 0;
  #minutes = 0;
  #lastRun: number | null = null;
  #lastFrom: number | null = null;
  #lastTo: number | null = null;
  #error: string | null = null;
  #rev = 0;

  #gen = 0;
  #routeSeq = 0;
  #running = false;
  #runPromise: Promise<void> | null = null;
  #rerun = false;
  #closed = false;
  #thread: HealThread | null = null;
  readonly #waiting = new Map<number, (m: FromHealWorker) => void>();
  #msgId = 0;
  #recheckTimer: NodeJS.Timeout | null = null;
  #idleTimer: NodeJS.Timeout | null = null;
  /** Committed complete healed trade minutes (`inst|minute`) in this session, canonicalized across Binance spot aliases. */
  readonly #ownedMinutes = new Map<string, number>();
  /** Per-hour exponential backoff & corrupt/404 failure counters so one bad hour never blocks newer hours or burns bandwidth. */
  readonly #hourBackoff = new Map<number, { fails: number; corrupts: number; misses: number; nextAt: number }>();

  constructor(deps: LocalHealerDeps, options: LocalHealerOptions = {}) {
    this.#deps = deps;
    this.#now = options.now ?? Date.now;
    this.#startThread = options.start ?? startHealThread;
    this.#ready = options.ready ?? Promise.resolve();
    this.#turnRestMs = options.turnRestMs ?? 10;
    this.#recheckMs = options.recheckMs ?? RECHECK_MS;
    this.#retryMs = options.retryMs ?? RETRY_MS;
    this.#onHealed = options.onHealed;
    this.#onRunEnd = options.onRunEnd;
    let ledger: HealLedger | null = null;
    if (options.dbPath) {
      try {
        ledger = new HealLedger(options.dbPath, this.#now);
        this.#rev = ledger.rev;
      } catch (error) {
        console.error('sqlite self-healing ledger open failed:', error);
      }
    }
    this.#ledger = ledger;
  }

  /** Monotonic durable heal revision (persisted in SQLite across restarts, 0 on a fresh DB). */
  get rev(): number { return this.#rev; }

  /** Whether a live trade for `id` at timestamp `t` lands in a complete trade minute healed during this process run. */
  ownsTradeMinute(id: string, t: number): boolean {
    if (!this.#ownedMinutes.size || !Number.isFinite(t)) return false;
    const m = Math.floor(t / MINUTE) * MINUTE;
    if (this.#ownedMinutes.has(`${id}|${m}`)) return true;
    if (id === SPOT.server) return this.#ownedMinutes.has(`${SPOT.archived}|${m}`);
    if (id === SPOT.archived) return this.#ownedMinutes.has(`${SPOT.server}|${m}`);
    return false;
  }

  #live(): { pass: string; until: number } | null {
    if (this.#held && this.#now() >= this.#held.until) {
      this.#drop('idle');
    }
    return this.#held;
  }

  status(): HealStatusBody {
    const held = this.#live();
    return {
      connected: held !== null,
      state: this.#state,
      hours: this.#hours,
      minutes: this.#minutes,
      lastRun: this.#lastRun,
      lastFrom: this.#lastFrom,
      lastTo: this.#lastTo,
      error: this.#error,
    };
  }

  connect(pass: string, callerUntil: number): void {
    if (this.#closed) return;
    const parsed = parseHealPass(pass);
    const now = this.#now();
    if (!parsed || !Number.isFinite(callerUntil)) return;
    if (this.#refused?.pass === pass && now < this.#refused.at + REFUSED_MS) {
      this.#state = 'refused';
      return;
    }
    const until = Math.min(callerUntil, parsed.exp, now + MAX_GRANT_MS);
    if (until <= now) return;
    const same = this.#held?.pass === pass;
    this.#held = { pass, until };
    this.#refused = null;
    if (same) {
      if (!this.#running && (this.#state === 'idle' || this.#state === 'error')) void this.runNow();
      return;
    }
    this.#cancelInflight();
    this.#verified = null;
    this.#error = null;
    this.#state = 'idle';
    if (this.#running) this.#rerun = true;
    else void this.runNow();
  }

  disconnect(): void {
    this.#refused = null;
    this.#rerun = false;
    this.#drop('idle');
  }

  #drop(nextState: HealState): void {
    this.#held = null;
    this.#verified = null;
    this.#state = nextState;
    this.#cancelInflight();
    this.#stopWorker();
  }

  #cancelInflight(): void {
    this.#gen++;
    if (this.#recheckTimer) { clearTimeout(this.#recheckTimer); this.#recheckTimer = null; }
    if (this.#idleTimer) { clearTimeout(this.#idleTimer); this.#idleTimer = null; }
    this.#thread?.postMessage({ t: 'cancel' });
    const waiters = [...this.#waiting.values()];
    this.#waiting.clear();
    for (const take of waiters) take({ id: 0, t: 'verify', ok: false, status: 'cancelled' });
  }

  #stopWorker(): void {
    if (this.#idleTimer) { clearTimeout(this.#idleTimer); this.#idleTimer = null; }
    const thread = this.#thread;
    this.#thread = null;
    if (thread) void thread.terminate();
  }

  #worker(): HealThread {
    if (this.#idleTimer) { clearTimeout(this.#idleTimer); this.#idleTimer = null; }
    if (this.#thread) return this.#thread;
    const thread = this.#thread = this.#startThread();
    const gone = (): void => {
      if (this.#thread !== thread) return;
      this.#thread = null;
      const waiters = [...this.#waiting.values()];
      this.#waiting.clear();
      for (const take of waiters) take({ id: 0, t: 'verify', ok: false, status: 'unreachable' });
    };
    thread.on('message', (m: FromHealWorker) => {
      const take = this.#waiting.get(m.id);
      this.#waiting.delete(m.id);
      take?.(m);
    });
    thread.on('error', gone);
    thread.on('exit', gone);
    thread.unref();
    return thread;
  }

  #ask<T extends FromHealWorker>(req: { t: 'verify'; pass: string } | { t: 'latest' } | { t: 'hour'; hour: number }): Promise<T> {
    const id = ++this.#msgId, thread = this.#worker();
    return new Promise<T>(resolve => {
      this.#waiting.set(id, m => resolve(m as T));
      thread.postMessage({ ...req, id });
    });
  }

  #scheduleNext(ms: number): void {
    if (this.#closed || ms <= 0 || this.#live() === null) return;
    if (this.#recheckTimer) clearTimeout(this.#recheckTimer);
    this.#recheckTimer = setTimeout(() => {
      this.#recheckTimer = null;
      if (!this.#closed && this.#live() !== null) void this.runNow();
    }, ms);
    this.#recheckTimer.unref();
  }

  #scheduleIdleStop(): void {
    if (this.#closed || !this.#thread) return;
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = null;
      if (!this.#running && this.#waiting.size === 0) this.#stopWorker();
    }, IDLE_WORKER_MS);
    this.#idleTimer.unref();
  }

  #markLedgerBestEffort(hour: number, scopes: readonly string[], at: number, expireBefore: number): void {
    if (!this.#ledger || !scopes.length) return;
    try {
      this.#ledger.markScopes(hour, scopes, at, expireBefore);
    } catch (error) {
      console.error('sqlite self-healing ledger write failed:', error);
    }
  }

  #emitCommitted(distinctMins: ReadonlySet<number>, minT: number, maxT: number, ids: ReadonlySet<string>): void {
    if (!(maxT > minT) || !ids.size) return;
    this.#rev = this.#ledger ? this.#ledger.bumpRev() : this.#rev + 1;
    if (distinctMins.size > 0) this.#minutes += distinctMins.size;
    this.#lastFrom = this.#lastFrom === null ? minT : Math.min(this.#lastFrom, minT);
    this.#lastTo = this.#lastTo === null ? maxT : Math.max(this.#lastTo, maxT);
    this.#onHealed?.({ from: minT, to: maxT, ids: [...ids], rev: this.#rev });
  }

  /** Trigger a heal pass now if connected; if a pass is already running, queues a follow-up run once it exits. Never rejects. */
  async runNow(): Promise<void> {
    if (this.#closed) return;
    if (this.#running) {
      this.#rerun = true;
      await this.#runPromise;
      return;
    }
    const gen = this.#gen;
    if (!this.#live()) return;
    this.#running = true;
    const p = this.#executeRun(gen);
    this.#runPromise = p;
    await p;
  }

  async #executeRun(gen: number): Promise<void> {
    try {
      await this.#ready;
      if (!this.#stillValid(gen)) return;

      // 0. Repair any trade coverage left pending by a crash between `footprint.heal` and `coverage.healRecovered`.
      await this.#repairPendingCoverage(gen);
      if (!this.#stillValid(gen)) return;

      // 1. Verify pass server-side on HTTP 200 (never trust client-claimed `ent` alone).
      const held = this.#live()!;
      const now0 = this.#now();
      if (!this.#verified || this.#verified.pass !== held.pass || now0 - this.#verified.at >= VERIFY_FRESH_MS) {
        this.#state = 'verifying';
        const verified = await this.#ask<Extract<FromHealWorker, { t: 'verify' }>>({ t: 'verify', pass: held.pass });
        if (!this.#stillValid(gen)) return;
        if (!verified.ok) {
          if (verified.status === 'refused') {
            this.#refused = { pass: held.pass, at: this.#now() };
            this.#error = 'membership refused';
            this.#drop('refused');
            return;
          }
          if (verified.status === 'cancelled') return;
          this.#state = 'error';
          this.#error = 'could not reach data server';
          this.#scheduleNext(this.#retryMs);
          return;
        }
        this.#verified = { pass: held.pass, at: this.#now() };
        this.#error = null;
      }

      // 2. Fetch public `m1` manifest (no Authorization header).
      this.#state = 'running';
      const latestAns = await this.#ask<Extract<FromHealWorker, { t: 'latest' }>>({ t: 'latest' });
      if (!this.#stillValid(gen)) return;
      if (!latestAns.ok) {
        if (latestAns.status === 'cancelled') return;
        this.#state = 'error';
        this.#error = 'could not read history manifest';
        this.#scheduleNext(this.#retryMs);
        return;
      }
      const latest = latestAns.latest;
      if (latest.first === null || latest.last === null || latest.last < latest.first) {
        this.#state = 'done';
        this.#error = null;
        this.#lastRun = this.#now();
        this.#scheduleNext(this.#recheckMs);
        return;
      }

      // 3. Plan closed hours oldest-first inside WorkLane, clamped strictly to the 48 h sealed archive window.
      const planned = await this.#planHoursOnLane(latest, gen);
      if (!planned || !this.#stillValid(gen)) return;
      if (!planned.hours.length) {
        this.#state = 'done';
        this.#error = null;
        this.#lastRun = this.#now();
        this.#scheduleNext(planned.earliestBackoffMs !== null ? Math.min(this.#recheckMs || planned.earliestBackoffMs, planned.earliestBackoffMs) : this.#recheckMs);
        return;
      }

      // 4. Fetch + decode off-thread, unpack & commit per-instrument in bounded WorkLane turns.
      let prefetched: { hour: number; data: PackedHour | null } | null = null;
      const loadHour = async (hour: number): Promise<
        | { status: 'ok'; data: PackedHour }
        | { status: 'missing' }
        | { status: 'unreachable' }
        | { status: 'corrupt' }
        | { status: 'cancelled' }
      > => {
        if (prefetched && prefetched.hour === hour) {
          const cached = prefetched.data;
          prefetched = null;
          return cached ? { status: 'ok', data: cached } : { status: 'missing' };
        }
        const ans = await this.#ask<Extract<FromHealWorker, { t: 'hour' }>>({ t: 'hour', hour });
        if (!this.#stillValid(gen)) return { status: 'cancelled' };
        if (!ans.ok) return ans.status === 'cancelled' ? { status: 'cancelled' } : { status: ans.status };
        if (ans.missing) return { status: 'missing' };
        return { status: 'ok', data: ans.packed };
      };

      const recordBackoff = (hour: number, kind: 'unreachable' | 'corrupt' | 'missing'): number => {
        const cur = this.#hourBackoff.get(hour) ?? { fails: 0, corrupts: 0, misses: 0, nextAt: 0 };
        cur.fails++;
        if (kind === 'corrupt') cur.corrupts++;
        if (kind === 'missing') cur.misses++;
        const base = Math.max(this.#retryMs, 1_000);
        const delay = Math.min(base * 2 ** Math.min(cur.fails - 1, 10), MAX_HOUR_BACKOFF_MS);
        const now = this.#now();
        cur.nextAt = now + delay;
        this.#hourBackoff.set(hour, cur);
        if (cur.corrupts >= MAX_CORRUPT_TRIES) {
          this.#markLedgerBestEffort(hour, [SKIP_SCOPE], now, now - RETENTION_MS);
          this.#hourBackoff.delete(hour);
        } else if (kind === 'missing' && cur.misses >= 2 && hour < planned.lastSealed - 2 * HOUR_MS) {
          this.#markLedgerBestEffort(hour, [SKIP_SCOPE], now, now - RETENTION_MS);
          this.#hourBackoff.delete(hour);
        }
        return delay;
      };

      let anySucceeded = false;
      let anyFailed = false;
      let minRetryDelay = planned.earliestBackoffMs ?? Infinity;

      for (const hPlan of planned.hours) {
        const h = hPlan.hour;
        if (!this.#stillValid(gen)) return;
        const loaded = await loadHour(h);
        if (!this.#stillValid(gen)) return;
        if (loaded.status === 'cancelled') return;
        if (loaded.status === 'unreachable' || loaded.status === 'corrupt') {
          anyFailed = true;
          minRetryDelay = Math.min(minRetryDelay, recordBackoff(h, loaded.status));
          continue;
        }
        if (loaded.status === 'missing') {
          minRetryDelay = Math.min(minRetryDelay, recordBackoff(h, 'missing'));
          continue;
        }
        this.#hourBackoff.delete(h);
        const hourPacked = loaded.data;

        // Minute 59 carry-over: ALWAYS merge from `h + HOUR_MS` whenever any eligible trade target needs minute 59 and
        // `h + HOUR_MS` is closed/sealed; otherwise ALWAYS defer minute 59 (`commitEnd = lastMin`) until `h + HOUR_MS` seals.
        let commitEnd = h + HOUR_MS;
        const lastMin = h + HOUR_MS - MINUTE;
        let nextPacked: PackedHour | null = null;
        if (this.#hasEligibleMinute59(hPlan.tradeTargets, lastMin)) {
          if (h + HOUR_MS <= planned.lastSealed) {
            const nextLoaded = await loadHour(h + HOUR_MS);
            if (!this.#stillValid(gen)) return;
            if (nextLoaded.status === 'cancelled') return;
            if (nextLoaded.status === 'ok') {
              prefetched = { hour: h + HOUR_MS, data: nextLoaded.data };
              nextPacked = nextLoaded.data;
            } else {
              // Next hour not yet readable/available -> commit minutes 0..58 now and defer minute 59 + ledger completion!
              commitEnd = lastMin;
              if (nextLoaded.status === 'unreachable' || nextLoaded.status === 'corrupt') {
                anyFailed = true;
                minRetryDelay = Math.min(minRetryDelay, recordBackoff(h + HOUR_MS, nextLoaded.status));
              } else {
                minRetryDelay = Math.min(minRetryDelay, Math.max(this.#retryMs, 1_000));
              }
            }
          } else {
            commitEnd = lastMin;
          }
        }

        // Commit this hour via WorkLane in bounded per-instrument / 15-minute synchronous turns.
        const distinctMins = new Set<number>();
        let minT = Infinity, maxT = -Infinity;
        const healedIds = new Set<string>();
        const completedScopes: string[] = [];
        let aborted = false;
        let commitError: unknown = null;

        await this.#deps.lane.enqueue('heal', async turn => {
          let firstTurn = true;

          // A. Depth columns per tracked book (never creates a new book; rebins onto localStep when needed).
          for (const id of hPlan.depthIds) {
            if (!this.#stillValid(gen)) { aborted = true; return; }
            if (!firstTurn) await turn(this.#turnRestMs);
            firstTurn = false;
            if (!this.#stillValid(gen)) { aborted = true; return; }
            try {
              const byStep = unpackDepthColumnsFor(hourPacked, id, h, commitEnd);
              if (nextPacked && commitEnd === h + HOUR_MS) {
                for (const [step, cols] of unpackDepthColumnsFor(nextPacked, id, lastMin, h + HOUR_MS)) {
                  let list = byStep.get(step);
                  if (!list) { list = []; byStep.set(step, list); }
                  list.push(...cols);
                }
              }
              for (const [srcStep, cols] of byStep) {
                const inserted = this.#deps.recorder.heal(id, srcStep, cols, rebin);
                if (inserted.length) {
                  healedIds.add(id);
                  for (const t of inserted) {
                    distinctMins.add(t);
                    if (t < minT) minT = t;
                    if (t + MINUTE > maxT) maxT = t + MINUTE;
                  }
                }
              }
              completedScopes.push(`d:${id}`);
            } catch (err) {
              commitError = err;
              return;
            }
          }

          // B. Trade side per tracked market in 15-minute slices (keeps every WorkLane turn well under ~10 ms).
          for (const target of hPlan.tradeTargets) {
            let targetOk = true;
            for (let cStart = h; cStart < commitEnd; cStart += TRADE_CHUNK_MS) {
              const cEnd = Math.min(cStart + TRADE_CHUNK_MS, commitEnd);
              if (!this.#stillValid(gen)) { aborted = true; return; }
              if (!firstTurn) await turn(this.#turnRestMs);
              firstTurn = false;
              if (!this.#stillValid(gen)) { aborted = true; return; }
              try {
                const res = this.#commitTradeSlice(hourPacked, cEnd === h + HOUR_MS ? nextPacked : null, cStart, cEnd, target);
                if (res.committed) {
                  healedIds.add(target.localId);
                  for (const m of res.minutes) distinctMins.add(m);
                  if (res.minT < minT) minT = res.minT;
                  if (res.maxT > maxT) maxT = res.maxT;
                }
              } catch (err) {
                targetOk = false;
                commitError = err;
                return;
              }
            }
            if (targetOk) completedScopes.push(`t:${target.localId}`);
          }
        });

        // ALWAYS emit invalidation for any data durably committed before an abort or mid-hour error!
        if (healedIds.size > 0 && maxT > minT) {
          this.#emitCommitted(distinctMins, minT, maxT, healedIds);
          if (distinctMins.size > 0) this.#hours++;
        }

        if (aborted || !this.#stillValid(gen)) return;
        if (commitError !== null) {
          console.error('sqlite self-healing commit stopped:', commitError);
          this.#state = 'error';
          this.#error = 'local database write failed';
          this.#scheduleNext(this.#retryMs);
          return;
        }

        const nowDone = this.#now();
        this.#pruneOwnedMinutes(nowDone - RETENTION_MS);
        this.#pruneHourBackoff(nowDone - HEAL_WINDOW_MS);
        if (commitEnd === h + HOUR_MS && h + HOUR_MS <= nowDone - HEAL_SETTLE_MS && completedScopes.length) {
          this.#markLedgerBestEffort(h, completedScopes, nowDone, nowDone - RETENTION_MS);
        }
        this.#lastRun = nowDone;
        anySucceeded = true;
      }

      if (!this.#stillValid(gen)) return;
      if (anyFailed && !anySucceeded) {
        this.#state = 'error';
        this.#error = 'could not read history hour';
        this.#scheduleNext(Number.isFinite(minRetryDelay) ? minRetryDelay : this.#retryMs);
      } else {
        this.#state = 'done';
        this.#error = null;
        this.#lastRun = this.#now();
        const nextDelay = Number.isFinite(minRetryDelay)
          ? (this.#recheckMs > 0 ? Math.min(this.#recheckMs, minRetryDelay) : minRetryDelay)
          : this.#recheckMs;
        this.#scheduleNext(nextDelay);
      }
    } catch (error) {
      console.error('sqlite self-healing run failed:', error);
      if (this.#stillValid(gen)) {
        this.#state = 'error';
        this.#error = 'local database write failed';
        this.#scheduleNext(this.#retryMs);
      }
    } finally {
      this.#running = false;
      this.#runPromise = null;
      this.#onRunEnd?.();
      if (this.#rerun && !this.#closed && this.#live() !== null) {
        this.#rerun = false;
        queueMicrotask(() => { void this.runNow(); });
      } else {
        this.#rerun = false;
        this.#scheduleIdleStop();
      }
    }
  }

  #stillValid(gen: number): boolean {
    return !this.#closed && gen === this.#gen && this.#live() !== null;
  }

  #pruneOwnedMinutes(cutoff: number): void {
    for (const [k, m] of this.#ownedMinutes) if (m < cutoff) this.#ownedMinutes.delete(k);
  }

  #pruneHourBackoff(cutoff: number): void {
    for (const h of this.#hourBackoff.keys()) if (h < cutoff) this.#hourBackoff.delete(h);
  }

  /** Repairs any pending trade coverage left behind by a crash between `footprint.heal` and `coverage.healRecovered`. */
  async #repairPendingCoverage(gen: number): Promise<void> {
    if (!this.#ledger) return;
    const now = this.#now();
    let pending: PendingCoverageRow[];
    try {
      pending = this.#ledger.loadPendingCoverage(now - RETENTION_MS);
    } catch (error) {
      console.error('sqlite self-healing pending coverage load failed:', error);
      return;
    }
    if (!pending.length) return;

    const byInst = new Map<string, PendingCoverageRow[]>();
    for (const row of pending) {
      let list = byInst.get(row.inst);
      if (!list) { list = []; byInst.set(row.inst, list); }
      list.push(row);
    }

    const healedIds = new Set<string>();
    const distinctMins = new Set<number>();
    let minT = Infinity, maxT = -Infinity;

    await this.#deps.lane.enqueue('heal-repair', async turn => {
      let first = true;
      for (const [inst, rows] of byInst) {
        if (!this.#stillValid(gen)) return;
        if (!first) await turn(this.#turnRestMs);
        first = false;
        if (!this.#stillValid(gen)) return;
        const toApply: Omit<CoverSpan, 'kind'>[] = [];
        let rMin = Infinity, rMax = -Infinity;
        for (const r of rows) {
          if (r.t < rMin) rMin = r.t;
          if (r.span.to > rMax) rMax = r.span.to;
          let hasCommittedFp = false;
          for (let m = Math.floor(r.span.from / MINUTE) * MINUTE; m < r.span.to; m += MINUTE) {
            if (this.#deps.footprint.holds(inst, m)) { hasCommittedFp = true; break; }
          }
          if (hasCommittedFp) toApply.push(r.span);
        }
        if (toApply.length) {
          const added = this.#deps.coverage.healRecovered(inst, toApply);
          if (added > 0) {
            healedIds.add(inst);
            for (const s of toApply) {
              for (let m = Math.floor(s.from / MINUTE) * MINUTE; m < s.to; m += MINUTE) {
                distinctMins.add(m);
                if (m < minT) minT = m;
                if (m + MINUTE > maxT) maxT = m + MINUTE;
              }
            }
          }
        }
        try {
          if (rMax > rMin) this.#ledger!.clearPendingCoverage(inst, rMin, rMax);
        } catch (error) {
          console.error('sqlite self-healing pending coverage clear failed:', error);
        }
      }
    });

    if (healedIds.size > 0 && maxT > minT) {
      this.#emitCommitted(distinctMins, minT, maxT, healedIds);
    }
  }

  /** Computes tracked depth books, trade targets, and closed hours needing work (oldest first) inside WorkLane. */
  async #planHoursOnLane(
    latest: HistoryLatest,
    gen: number,
  ): Promise<{ hours: HourPlan[]; lastSealed: number; earliestBackoffMs: number | null } | null> {
    const { recorder, footprint, coverage } = this.#deps;
    const now = this.#now();
    const minRetention = now - RETENTION_MS + HEAL_RETENTION_MARGIN_MS;
    const maxEligibleEnd = now - HEAL_SETTLE_MS;
    // Clamp strictly to the rolling 48 h sealed-hour window regardless of manifest bounds.
    const windowFirst = Math.max(
      latest.first!,
      Math.floor((now - HEAL_WINDOW_MS) / HOUR_MS) * HOUR_MS,
      Math.floor(minRetention / HOUR_MS) * HOUR_MS,
    );
    const lastClosed = Math.floor((now - HOUR_MS) / HOUR_MS) * HOUR_MS;
    const lastSealed = Math.min(latest.last!, lastClosed);
    if (lastSealed < windowFirst) return { hours: [], lastSealed, earliestBackoffMs: null };

    const depthIds = [...recorder.steps.keys()].filter(id => id in latest.steps && latest.steps[id]! > 0);
    const spotLocal = footprint.step(SPOT.server) !== undefined ? SPOT.server
      : footprint.step(SPOT.archived) !== undefined ? SPOT.archived
      : null;

    const buildTarget = (archivedId: string, localId: string, aliasIds: string[]): TradeTarget => {
      let legacyBoundary = -Infinity;
      let firstSpanMinute = Infinity;
      for (const id of aliasIds) {
        const firstSpan = coverage.spans(id)[0]?.from ?? Infinity;
        const firstMin = firstSpan === Infinity ? Infinity : Math.floor(firstSpan / MINUTE) * MINUTE;
        if (firstMin < firstSpanMinute) firstSpanMinute = firstMin;
        // Exact `firstMin`: `recordedMinutes` counts the minute containing `firstSpan` as covered by `firstSpan` and counts
        // every held minute strictly `< firstMin` as legacy, so preserving `>= legacy + MINUTE` never erases any legacy minute.
        const legacy = footprint.heldBefore(id, firstMin);
        if (legacy !== null) legacyBoundary = Math.max(legacyBoundary, legacy + MINUTE);
      }
      return { archivedId, localId, aliasIds, legacyBoundary, firstSpanMinute };
    };

    const tradeTargets: TradeTarget[] = [];
    for (const archivedId of ARCHIVED_MARKETS) {
      if (archivedId === SPOT.archived) {
        if (!spotLocal) continue;
        tradeTargets.push(buildTarget(archivedId, spotLocal, [SPOT.server, SPOT.archived]));
      } else if (footprint.step(archivedId) !== undefined) {
        tradeTargets.push(buildTarget(archivedId, archivedId, [archivedId]));
      }
    }

    if (!depthIds.length && !tradeTargets.length) return { hours: [], lastSealed, earliestBackoffMs: null };

    const hours: HourPlan[] = [];
    let earliestBackoffMs: number | null = null;
    let aborted = false;
    let planError: unknown = null;

    await this.#deps.lane.enqueue('heal-plan', async turn => {
      try {
        let scanned = 0;
        for (let h = windowFirst; h <= lastSealed; h += HOUR_MS) {
          if (!this.#stillValid(gen)) { aborted = true; return; }
          if (scanned > 0 && scanned % 6 === 0) {
            await turn(0);
            if (!this.#stillValid(gen)) { aborted = true; return; }
          }
          scanned++;
          if (this.#ledger?.isSkipped(h)) continue;
          const backoff = this.#hourBackoff.get(h);
          if (backoff && now < backoff.nextAt) {
            const wait = backoff.nextAt - now;
            earliestBackoffMs = earliestBackoffMs === null ? wait : Math.min(earliestBackoffMs, wait);
            continue;
          }
          const winStart = Math.max(h, Math.ceil(minRetention / MINUTE) * MINUTE);
          const winEnd = Math.min(h + HOUR_MS, Math.floor(maxEligibleEnd / MINUTE) * MINUTE);
          if (!(winEnd > winStart)) continue;

          const needDepth: string[] = [];
          const alreadyDoneScopes: string[] = [];
          for (const id of depthIds) {
            const scope = `d:${id}`;
            if (this.#ledger?.has(h, scope)) continue;
            const have = recorder.existingMinutes(id, winStart, winEnd);
            let missing = false;
            for (let m = winStart; m < winEnd; m += MINUTE) {
              if (!have.has(m)) { missing = true; break; }
            }
            if (missing) needDepth.push(id);
            else if (h + HOUR_MS <= maxEligibleEnd) alreadyDoneScopes.push(scope);
          }

          const needTrades: TradeTarget[] = [];
          for (const target of tradeTargets) {
            const scope = `t:${target.localId}`;
            if (this.#ledger?.has(h, scope)) continue;
            const openStart = Math.min(...target.aliasIds.map(id => coverage.openFrom(id) ?? Infinity));
            const end = Math.min(winEnd, Math.floor(openStart / MINUTE) * MINUTE);
            const start = Math.max(winStart, target.legacyBoundary);
            let missing = false;
            if (end > start) {
              for (let m = start; m < end; m += MINUTE) {
                const held = target.aliasIds.some(id => footprint.holds(id, m) || coverage.covered(id, m, m + MINUTE).length > 0);
                if (!held) { missing = true; break; }
              }
            }
            if (missing) needTrades.push(target);
            else if (h + HOUR_MS <= maxEligibleEnd) alreadyDoneScopes.push(scope);
          }

          if (alreadyDoneScopes.length) {
            this.#markLedgerBestEffort(h, alreadyDoneScopes, now, now - RETENTION_MS);
          }
          if (needDepth.length || needTrades.length) {
            hours.push({ hour: h, depthIds: needDepth, tradeTargets: needTrades });
          }
        }
      } catch (err) {
        planError = err;
      }
    });

    if (planError !== null) throw planError;
    if (aborted) return null;
    return { hours, lastSealed, earliestBackoffMs };
  }

  /** Whether ANY trade target in this hour is eligible to heal minute 59 (`lastMin`). */
  #hasEligibleMinute59(tradeTargets: readonly TradeTarget[], lastMin: number): boolean {
    const { footprint, coverage } = this.#deps;
    const now = this.#now();
    if (lastMin + MINUTE > now - HEAL_SETTLE_MS || lastMin < now - RETENTION_MS + HEAL_RETENTION_MARGIN_MS) return false;
    for (const target of tradeTargets) {
      if (lastMin < target.legacyBoundary) continue;
      const openStart = Math.min(...target.aliasIds.map(id => coverage.openFrom(id) ?? Infinity));
      if (lastMin + MINUTE > openStart) continue;
      const locallyOwned = target.aliasIds.some(id => footprint.holds(id, lastMin) || coverage.covered(id, lastMin, lastMin + MINUTE).length > 0);
      if (!locallyOwned) return true;
    }
    return false;
  }

  /**
   * Synchronously unpacks and commits ONE bounded `(tradeTarget, [sliceStart, sliceEnd))` slice in strict crash-safe order:
   * 1. Stage pending coverage in `HealLedger` (`heal_pending_cov`)
   * 2. Flow (`INSERT OR IGNORE`, returning exact committed timestamps)
   * 3. Prints (indexed per-instrument multiset dedupe)
   * 4. Liquidations (indexed per-instrument `liquidationKey` dedupe)
   * 5. Footprint (`INSERT OR IGNORE` + sums on `changes === 1`)
   * 6. Coverage (`INSERT OR IGNORE`, strictly clipped to eligible committed minutes ∩ archive stretches)
   * 7. Clear pending coverage (`heal_pending_cov`)
   */
  #commitTradeSlice(
    hourPacked: PackedHour,
    nextPacked: PackedHour | null,
    sliceStart: number,
    sliceEnd: number,
    target: TradeTarget,
  ): { committed: boolean; minutes: Set<number>; minT: number; maxT: number } {
    const { flow, footprint, prints, liquidations, coverage } = this.#deps;
    const localStep = footprint.step(target.localId);
    if (localStep === undefined) return { committed: false, minutes: new Set(), minT: Infinity, maxT: -Infinity };

    const now = this.#now();
    const minRetention = now - RETENTION_MS + HEAL_RETENTION_MARGIN_MS;
    const maxEligibleEnd = now - HEAL_SETTLE_MS;
    const openStart = Math.min(...target.aliasIds.map(id => coverage.openFrom(id) ?? Infinity));

    const eligible = new Set<number>();
    const start = Math.max(sliceStart, Math.ceil(minRetention / MINUTE) * MINUTE, target.legacyBoundary);
    const end = Math.min(sliceEnd, Math.floor(maxEligibleEnd / MINUTE) * MINUTE, Math.floor(openStart / MINUTE) * MINUTE);
    for (let m = start; m < end; m += MINUTE) {
      const locallyOwned = target.aliasIds.some(id => footprint.holds(id, m) || coverage.covered(id, m, m + MINUTE).length > 0);
      if (!locallyOwned) eligible.add(m);
    }
    if (!eligible.size) return { committed: false, minutes: new Set(), minT: Infinity, maxT: -Infinity };

    // Unpack ONLY this single instrument + 15-minute slice (and merge minute 59 carry-over from `nextPacked` if applicable).
    let slice = unpackTradeSliceFor(hourPacked, target.archivedId, sliceStart, sliceEnd);
    let hasFootprint = hourPacked.hasFootprint;
    const lastMin = hourPacked.hour + HOUR_MS - MINUTE;
    if (nextPacked && sliceEnd === hourPacked.hour + HOUR_MS && eligible.has(lastMin)) {
      const carry = unpackTradeSliceFor(nextPacked, target.archivedId, lastMin, hourPacked.hour + HOUR_MS);
      if (carry.footprint.length > 0) hasFootprint = true;
      slice = mergeTradeSliceCarryOver(slice, carry, lastMin);
    }

    // Check step compatibility across the ENTIRE hour (and next-hour carry if present) so an incompatible coarse-to-fine
    // footprint row in one 15-minute slice refuses trade coverage across every slice of the hour.
    let stepIncompatible = hasIncompatibleFootprintStep(hourPacked, target.archivedId, localStep)
      || (nextPacked !== null && hasIncompatibleFootprintStep(nextPacked, target.archivedId, localStep));
    const rawFpByMin = new Map<number, FootprintMinuteRow>();
    if (!stepIncompatible) {
      for (const r of slice.footprint) {
        if (adaptFootprintStep(r, localStep) === null) { stepIncompatible = true; continue; }
        if (eligible.has(r.t)) rawFpByMin.set(r.t, { ...r, inst: target.localId });
      }
    }

    // Precompute which eligible minutes have archive coverage inside this slice, so before `firstSpanMinute` we never insert
    // uncovered footprint rows that would look like legacy pre-coverage minutes to `recordedMinutes`.
    const archiveCovSpans: CoverageRow[] = [];
    for (const raw of slice.coverage) {
      const clipped = clipStretch(raw, sliceStart, sliceEnd);
      if (clipped) archiveCovSpans.push(clipped);
    }
    const mergedArchiveCov = union(archiveCovSpans, sliceStart, sliceEnd);

    const fpRows: FootprintMinuteRow[] = [];
    if (!stepIncompatible) {
      for (const [m, row] of rawFpByMin) {
        if (m < target.firstSpanMinute && (!hasFootprint || coveredMs(mergedArchiveCov, m, m + MINUTE) === 0)) continue;
        fpRows.push(row);
      }
    }

    const flowRows: FlowMinuteRow[] = [];
    for (const r of slice.flow) if (eligible.has(r.t)) flowRows.push({ ...r, inst: target.localId });
    const printRows: Print[] = [];
    for (const p of slice.prints) if (eligible.has(Math.floor(p.t / MINUTE) * MINUTE)) printRows.push({ ...p, id: target.localId });
    const liqRows: Liquidation[] = [];
    for (const l of slice.liquidations) if (eligible.has(Math.floor(l.t / MINUTE) * MINUTE)) liqRows.push({ ...l, id: target.localId });

    // Precompute candidate coverage spans to stage before `footprint.heal` for crash-safe resume.
    const plannedCoverable = new Set<number>();
    if (hasFootprint && !stepIncompatible) {
      for (const m of eligible) {
        if (!rawFpByMin.has(m) || fpRows.some(r => r.t === m)) plannedCoverable.add(m);
      }
    }
    const buildCoverSpans = (mins: ReadonlySet<number>): Omit<CoverSpan, 'kind'>[] => {
      if (!mins.size || !archiveCovSpans.length) return [];
      const runs = contiguousRuns(mins), out: Omit<CoverSpan, 'kind'>[] = [];
      for (const inSlice of archiveCovSpans) {
        for (const [r0, r1] of runs) {
          const piece = clipStretch(inSlice, r0, r1);
          if (piece) out.push({ from: piece.from, to: piece.to, ...(piece.first ? { first: piece.first } : {}), ...(piece.last ? { last: piece.last } : {}) });
        }
      }
      return out;
    };

    const stagedSpans = buildCoverSpans(plannedCoverable);
    if (stagedSpans.length && this.#ledger) {
      try { this.#ledger.stagePendingCoverage(target.localId, stagedSpans); } catch (error) { console.error('sqlite self-healing stage pending coverage failed:', error); }
    }

    // 1..3: flow, prints, liquidations (each idempotently deduped on retry).
    const committedFlowMins = flowRows.length ? flow.heal(flowRows) : [];
    const printsAdded = printRows.length ? prints.heal(printRows) : 0;
    const liqsAdded = liqRows.length ? liquidations.heal(liqRows) : 0;

    // 4: footprint (eligibility gate).
    const committedFp = fpRows.length ? footprint.heal(fpRows) : [];
    const committedFpMins = new Set(committedFp.map(r => r.t));
    const expectedFpMins = new Set(fpRows.map(r => r.t));

    // 5: trade coverage strictly clipped to minutes where if archive had a footprint row it committed cleanly.
    const coverable = new Set<number>();
    if (hasFootprint && !stepIncompatible) {
      for (const m of plannedCoverable) {
        if (!expectedFpMins.has(m) || committedFpMins.has(m)) coverable.add(m);
      }
    }
    const coverSpans = buildCoverSpans(coverable);
    const coveredMsAdded = coverSpans.length ? coverage.healRecovered(target.localId, coverSpans) : 0;

    // 6: clear staged pending coverage ONLY after coverage commit succeeded!
    if (stagedSpans.length && this.#ledger) {
      try { this.#ledger.clearPendingCoverage(target.localId, sliceStart, sliceEnd); } catch (error) { console.error('sqlite self-healing clear pending coverage failed:', error); }
    }

    // Compute exact committed minutes and event range (including prints & liquidations!).
    const minutes = new Set<number>(committedFpMins);
    for (const m of committedFlowMins) minutes.add(m);
    const fullCoveredMins = new Set<number>();
    if (coveredMsAdded > 0) {
      const mergedCommitted = union(coverSpans, sliceStart, sliceEnd);
      for (const [a, b] of mergedCommitted) {
        for (let m = Math.floor(a / MINUTE) * MINUTE; m < b; m += MINUTE) {
          if (!coverable.has(m)) continue;
          minutes.add(m);
          if (coveredMs(mergedCommitted, m, m + MINUTE) >= MINUTE) fullCoveredMins.add(m);
        }
      }
    }

    // Replay ownership: reserve whole-minute suppression ONLY for complete minutes (committed footprint OR full 60s coverage),
    // registered canonically under all aliases of this market (Binance spot safety).
    for (const m of committedFpMins) {
      for (const alias of target.aliasIds) this.#ownedMinutes.set(`${alias}|${m}`, m);
    }
    for (const m of fullCoveredMins) {
      for (const alias of target.aliasIds) this.#ownedMinutes.set(`${alias}|${m}`, m);
    }

    let minT = Infinity, maxT = -Infinity;
    for (const m of minutes) {
      if (m < minT) minT = m;
      if (m + MINUTE > maxT) maxT = m + MINUTE;
    }
    if (printsAdded > 0) {
      for (const p of printRows) {
        const m = Math.floor(p.t / MINUTE) * MINUTE;
        if (m < minT) minT = m;
        if (m + MINUTE > maxT) maxT = m + MINUTE;
      }
    }
    if (liqsAdded > 0) {
      for (const l of liqRows) {
        const m = Math.floor(l.t / MINUTE) * MINUTE;
        if (m < minT) minT = m;
        if (m + MINUTE > maxT) maxT = m + MINUTE;
      }
    }
    const committed = minutes.size > 0 || printsAdded > 0 || liqsAdded > 0;
    return { committed, minutes, minT, maxT };
  }

  /** HTTP route handler for `/api/v2/heal-membership` (`GET` status, `POST {pass, until}` connect, `DELETE` disconnect). */
  readonly route = (req: IncomingMessage, res: ServerResponse): void => {
    const send = (status: number, body: unknown): void => {
      const text = JSON.stringify(body);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': String(Buffer.byteLength(text)) });
      res.end(text);
    };
    const method = (req.method ?? 'GET').toUpperCase();
    // Same loopback / Host / Origin / no-forwarding door rule as Membership, independent of `HLM_MCP`.
    const refusal = mcpRefusal({ method: 'POST', headers: method === 'POST' ? req.headers : { ...req.headers, 'content-type': 'application/json' }, socket: req.socket });
    if (refusal) { req.resume(); send(refusal.status, { error: refusal.reason }); return; }
    if (method !== 'POST') req.resume();
    if (method === 'GET') { send(200, this.status()); return; }
    if (method === 'DELETE') {
      this.#routeSeq++;
      this.disconnect();
      send(200, this.status());
      return;
    }
    if (method !== 'POST') { send(405, { error: 'GET, POST or DELETE' }); return; }
    const seq = ++this.#routeSeq;
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => { size += chunk.length; if (size <= BODY_BYTES) chunks.push(chunk); });
    req.on('error', () => { res.destroy(); });
    req.on('end', () => {
      if (size > BODY_BYTES) { send(413, { error: 'too large' }); return; }
      let body: unknown = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not JSON */ }
      const { pass, until } = (body ?? {}) as { pass?: unknown; until?: unknown };
      if (typeof pass !== 'string' || parseHealPass(pass) === null || typeof until !== 'number' || !Number.isFinite(until)) {
        send(400, { error: 'not a pass' });
        return;
      }
      // Fence delayed POST bodies against an intervening DELETE or newer POST so a revoked grant is never recreated.
      if (seq === this.#routeSeq) this.connect(pass, until);
      send(200, this.status());
    });
  };

  close(): void {
    this.#closed = true;
    this.#rerun = false;
    this.#held = null;
    this.#verified = null;
    this.#cancelInflight();
    this.#stopWorker();
    try { this.#ledger?.close(); } catch (error) { console.error('sqlite self-healing ledger close failed:', error); }
  }
}

/** Merges contiguous minute timestamps into half-open intervals `[start, end)`. */
function contiguousRuns(minutes: ReadonlySet<number>): [number, number][] {
  const sorted = [...minutes].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const m of sorted) {
    const last = runs[runs.length - 1];
    if (last && m === last[1]) last[1] = m + MINUTE;
    else runs.push([m, m + MINUTE]);
  }
  return runs;
}

/** Merges boundary `minute` carry-over rows from `carry` into `slice` for one instrument without mutating either. */
function mergeTradeSliceCarryOver(slice: UnpackedTradeSlice, carry: UnpackedTradeSlice, minute: number): UnpackedTradeSlice {
  if (!carry.flow.length && !carry.footprint.length && !carry.prints.length && !carry.liquidations.length && !carry.coverage.length) {
    return slice;
  }
  const flowMap = new Map<number, FlowMinuteRow>(slice.flow.map(r => [r.t, r]));
  for (const r of carry.flow) {
    if (r.t !== minute) continue;
    const merged = fullerFlowMinute(flowMap.get(r.t), r);
    if (merged) flowMap.set(r.t, merged);
  }
  const fpMap = new Map<number, FootprintMinuteRow>(slice.footprint.map(r => [r.t, r]));
  for (const r of carry.footprint) {
    if (r.t !== minute) continue;
    const prev = fpMap.get(r.t);
    if (!prev || fullerFootprint(prev, r)) fpMap.set(r.t, r);
  }
  const liqSeen = new Set(slice.liquidations.map(liquidationKey));
  const liquidations = [...slice.liquidations];
  for (const l of carry.liquidations) {
    if (Math.floor(l.t / MINUTE) * MINUTE !== minute) continue;
    const k = liquidationKey(l);
    if (!liqSeen.has(k)) { liqSeen.add(k); liquidations.push(l); }
  }
  const prints = [...slice.prints];
  const minPrints: number[] = [];
  for (const p of slice.prints) if (Math.floor(p.t / MINUTE) * MINUTE === minute) minPrints.push(p.side === 'buy' ? p.usd : -p.usd);
  for (const p of carry.prints) {
    if (Math.floor(p.t / MINUTE) * MINUTE !== minute) continue;
    prints.push(p);
    minPrints.push(p.side === 'buy' ? p.usd : -p.usd);
  }
  const footprint = [...fpMap.values()].map(row => {
    if (row.t !== minute || !row.stats || row.stats.big !== undefined) return row;
    return listFits(minPrints, row.stats) ? { ...row, stats: { ...row.stats, big: minPrints } } : row;
  });
  const carryCov = carry.coverage.flatMap(r => clipStretch(r, minute, minute + MINUTE) ?? []);
  return {
    flow: [...flowMap.values()],
    footprint,
    prints,
    liquidations,
    coverage: [...slice.coverage, ...carryCov],
  };
}
