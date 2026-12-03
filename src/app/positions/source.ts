/**
 * The +PnL positions' files, read from the levels service only with a pass of Plus's level (without one nothing is asked for, not even a
 * link), and through the tab's data link as the Depth history's are (`plus/link.ts`, Addendum B, 2026-12-02): the Worker only hands out the
 * link, and the files come from the edge's cache with no pass sent. A sealed day's two files never change and are read with the browser's
 * `default` cache; the index and today's two files are revalidated (`no-cache`). A link refused is dropped and a new one asked for once,
 * then the file is read the old way, with the pass (as it is where no link can be had). A 404 through a link counts as refused here: the
 * service in use before its link build (aa89c8b) answers every positions path under a good token 404, and taking that as the file's answer
 * would leave the layer dark; a day truly missing then answers 404 on the pass path too, and is a gap as before.
 *
 * - The index first, then the days the view shows (newest first, two days at a time, each day's totals and dots together), kept for the
 *   session once read (a sealed day does not change); today's totals and dots every five minutes while the pane is drawn, taken only as a
 *   pair of one snapshot (`sameAnchor`), with the index read again beside them.
 * - Answers: 403 `plus_required` is the gate's refusal: the pass is handed back (`refused`, which drops it and renews it, as the Depth history
 *   does) and nothing more is asked until the pass changes. A 503 (`positions loading`, `positions busy`, `no positions yet`, `positions file
 *   unavailable`, `plus_unavailable`) is "not ready": asked again after its `Retry-After` (5 s to 10 min, a minute when none). A 404 is a day
 *   without files (retired, or the pane switched off on the server): a gap, asked again ten minutes later. Anything else, or no answer, is a
 *   failed read, asked again a minute later.
 */
import { isRefusal, webFetchWith, type LiqAnswer, type LiqFetch } from '../liq-history.ts';
import { dataLink, withLink, type LinkSource } from '../plus/link.ts';
import { DAY_MS, dayStartOf, parseDay, parseDots, parseIndex, sameAnchor, type PositionsDay, type PositionsDots, type PositionsIndex } from './format.ts';

/** The five routes beside the levels file (`…/v1/btc/liquidations.json` → `…/v1/plus/btc/positions…`), so a local stand-in (`?levels=`) answers them too. */
export interface PositionsUrls { index: string; today: string; todayDots: string; day(day: string): string; dots(day: string): string }
export function positionsUrls(levelsUrl: string): PositionsUrls | null {
  const m = /^(.*)\/v1\/([a-z0-9]+)\/liquidations\.json$/.exec(levelsUrl);
  if (!m) return null;
  const base = `${m[1]}/v1/plus/${m[2]}`;
  return {
    index: `${base}/positions-index.json`, today: `${base}/positions-today.json`, todayDots: `${base}/positions-dots-today.json`,
    day: day => `${base}/positions/${day}.json`, dots: day => `${base}/positions-dots/${day}.json`,
  };
}

/** How often today's files and the index are read again while the pane is drawn. */
export const TODAY_EVERY_MS = 5 * 60_000;
/**
 * Today's pair is not read again sooner than this after a read, whatever else asks (a pair of another day than the index names, at the rollover,
 * would otherwise be asked again at every drawing until the index is read again).
 */
export const TODAY_FLOOR_MS = 30_000;
/** A failed read is tried again after this. */
export const FAILED_WAIT_MS = 60_000;
/** A day without files (404) is asked for again after this. */
export const MISSING_WAIT_MS = 10 * 60_000;
/** Days read at once (each its totals and its dots), within the service's eight answers in flight. */
const AT_ONCE = 2;
/** Days kept in memory at most (about 40 kB of dots each as served, some 200 kB as columns). */
export const DAYS_KEPT = 40;
/** The most days a view asks for: a wider view draws its newest month. */
export const DAYS_ASKED = 31;

/** A read of a positions file with the pass: `sealed` for a past day's two files (they never change), else a live one (the index, today's). */
export type PositionsFetch = (url: string, pass: string, sealed: boolean) => Promise<LiqAnswer>;
/** What a read through the link counts as refused (`withLink`): the gate's refusal, and for the positions a 404 (see above). */
export const linkRefused = (answer: LiqAnswer): boolean => isRefusal(answer) || answer.status === 404;
/**
 * The page's reads of the positions files: through `link` (the tab's, shared with the Depth history) where it can be had, the old way with the
 * pass where not (`withLink`); a sealed day asking the browser's cache with `default`, a live file with `no-cache`.
 */
export function linkedPositionsFetch(link: LinkSource = dataLink(), readWith: (cache: RequestCache) => LiqFetch = webFetchWith): PositionsFetch {
  const live = withLink(readWith('no-cache'), link, { refusal: linkRefused }), sealed = withLink(readWith('default'), link, { refusal: linkRefused });
  return (url, pass, isSealed) => (isSealed ? sealed : live)(url, pass);
}

/** Where the reading stands, for the pane's note: nothing asked yet, being read, read, not ready on the server, failed, or refused. */
export type PositionsLoad = 'idle' | 'loading' | 'ready' | 'not-ready' | 'failed' | 'refused';
/** A day as held: its totals and dots once both came, or why not yet, and when it may be asked again. */
interface DayHeld { totals: PositionsDay | null; dots: PositionsDots | null; state: 'loading' | 'ready' | 'missing' | 'failed' | 'not-ready'; retryAt: number; used: number }

export interface PositionsDeps {
  /** The reads (`linkedPositionsFetch()` when not given). */
  fetch?: PositionsFetch;
  now?: () => number;
  /** The pass to read with: one of Plus's level, else null (and nothing is asked). */
  pass: (now: number) => string | null;
  urls: () => PositionsUrls | null;
  /** The gate refused this pass: drop it and renew it (`Plus.refused`). */
  refused?: (pass: string) => void;
}

/** The kind of a failed answer, and the wait it asks for. */
function failure(answer: LiqAnswer | null, now: number): { kind: 'refused' | 'not-ready' | 'missing' | 'failed'; until: number } {
  if (!answer) return { kind: 'failed', until: now + FAILED_WAIT_MS };
  if (isRefusal(answer)) return { kind: 'refused', until: Infinity };
  if (answer.status === 503) return { kind: 'not-ready', until: now + Math.min(600, Math.max(5, answer.retryAfter ?? 60)) * 1_000 };
  if (answer.status === 404) return { kind: 'missing', until: now + MISSING_WAIT_MS };
  return { kind: 'failed', until: now + FAILED_WAIT_MS };
}

export class PositionsSource {
  readonly #fetch: PositionsFetch;
  readonly #now: () => number;
  readonly #deps: PositionsDeps;
  #index: PositionsIndex | null = null;
  #indexAt = -Infinity;
  #indexWait = -Infinity;
  #indexBusy = false;
  #today: { totals: PositionsDay; dots: PositionsDots } | null = null;
  #todayAt = -Infinity;
  #todayWait = -Infinity;
  #todayBusy = false;
  readonly #days = new Map<string, DayHeld>();
  #busy = 0;
  /** The pass the gate refused: nothing is asked with it again (a new pass, renewed or logged in, starts over). */
  #refusedPass: string | null = null;
  /** The last failure of the index or today's files, for the note while nothing is held. */
  #problem: 'not-ready' | 'failed' | null = null;
  #version = 0;
  readonly #listeners = new Set<() => void>();

  constructor(deps: PositionsDeps) {
    this.#deps = deps; this.#fetch = deps.fetch ?? linkedPositionsFetch(); this.#now = deps.now ?? Date.now;
  }

  /** Changes with every answer that changes what is held: what the map and the pane keep of their drawing is keyed by it. */
  get version(): number { return this.#version; }
  get index(): PositionsIndex | null { return this.#index; }
  /** Today's totals and dots, one snapshot's. */
  get today(): { totals: PositionsDay; dots: PositionsDots } | null { return this.#today; }
  listen(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }

  /** The sealed days held whose totals and dots both came, oldest first. */
  days(): { totals: PositionsDay; dots: PositionsDots }[] {
    const out: { totals: PositionsDay; dots: PositionsDots }[] = [];
    for (const held of this.#days.values()) if (held.state === 'ready' && held.totals && held.dots) out.push({ totals: held.totals, dots: held.dots });
    return out.sort((a, b) => a.totals.dayStart - b.totals.dayStart);
  }
  /** Whether a sealed day in the index has no files on the server (a 404): a gap the pane leaves. */
  missing(day: string): boolean { return this.#days.get(day)?.state === 'missing'; }

  /** Where the reading stands. */
  load(now: number = this.#now()): PositionsLoad {
    const pass = this.#deps.pass(now);
    if (pass !== null && pass === this.#refusedPass) return 'refused';
    if (this.#today || this.days().length) return 'ready';
    if (this.#problem) return this.#problem;
    return this.#indexBusy || this.#todayBusy || this.#busy ? 'loading' : this.#index ? 'ready' : 'idle';
  }

  #changed(): void { this.#version++; for (const listener of this.#listeners) listener(); }

  /**
   * Ask for what the view [t0, t1) needs and is not held: called with every drawing of the pane or the map, so it asks only what is due. Without
   * a pass of Plus's level, or with the pass the gate refused, it asks nothing.
   */
  want(t0: number, t1: number): void {
    const now = this.#now(), pass = this.#deps.pass(now), urls = this.#deps.urls();
    if (pass === null || urls === null || pass === this.#refusedPass) return;
    if (!this.#indexBusy && now >= this.#indexWait && (this.#index === null || now - this.#indexAt >= TODAY_EVERY_MS)) void this.#readIndex(urls, pass);
    const index = this.#index;
    if (!index) return;
    // Today's pair, while the view reaches today's day.
    const todayStart = index.today ? dayStartOf(index.today) : null;
    if (todayStart !== null && t1 > todayStart && t0 < todayStart + DAY_MS && !this.#todayBusy && now >= this.#todayWait && (this.#today === null || this.#today.totals.day !== index.today || now - this.#todayAt >= TODAY_EVERY_MS)) void this.#readToday(urls, pass);
    // The sealed days in view, newest first.
    const first = Math.floor(t0 / DAY_MS) * DAY_MS, held = new Set(index.days);
    const wanted: string[] = [];
    for (let d = Math.floor((t1 - 1) / DAY_MS) * DAY_MS; d >= first && wanted.length < DAYS_ASKED; d -= DAY_MS) {
      const name = new Date(d).toISOString().slice(0, 10);
      if (held.has(name)) wanted.push(name);
    }
    for (const day of wanted) {
      const h = this.#days.get(day);
      if (h) h.used = now;
      if (this.#busy >= AT_ONCE) continue;
      if (!h || (h.state !== 'ready' && h.state !== 'loading' && now >= h.retryAt)) void this.#readDay(urls, pass, day, now);
    }
    this.#evict(new Set(wanted));
  }

  /** Read again from the start (the coin or the service changed): what is held goes. */
  reset(): void {
    this.#index = null; this.#indexAt = -Infinity; this.#indexWait = -Infinity; this.#today = null; this.#todayAt = -Infinity; this.#todayWait = -Infinity;
    this.#days.clear(); this.#problem = null; this.#refusedPass = null; this.#changed();
  }

  async #get(url: string, pass: string, sealed = false): Promise<LiqAnswer | null> {
    try { return await this.#fetch(url, pass, sealed); } catch { return null; }
  }
  /** A refusal: the pass handed back once, and nothing more asked with it. */
  #refuse(pass: string): void {
    if (this.#refusedPass === pass) return;
    this.#refusedPass = pass;
    this.#deps.refused?.(pass);
    this.#changed();
  }

  async #readIndex(urls: PositionsUrls, pass: string): Promise<void> {
    this.#indexBusy = true;
    const answer = await this.#get(urls.index, pass), now = this.#now();
    this.#indexBusy = false;
    const index = answer?.status === 200 ? parseIndex(answer.body) : null;
    if (index) {
      this.#index = index; this.#indexAt = now; this.#problem = null;
      // A day the index no longer holds (retired by the archive) is let go.
      for (const day of [...this.#days.keys()]) if (!index.days.includes(day)) this.#days.delete(day);
      this.#changed();
      return;
    }
    const f = answer?.status === 200 ? { kind: 'failed' as const, until: now + FAILED_WAIT_MS } : failure(answer, now);
    if (f.kind === 'refused') { this.#refuse(pass); return; }
    this.#indexWait = f.until; this.#problem = f.kind === 'not-ready' ? 'not-ready' : 'failed';
    this.#changed();
  }

  async #readToday(urls: PositionsUrls, pass: string): Promise<void> {
    this.#todayBusy = true;
    const [a, b] = await Promise.all([this.#get(urls.today, pass), this.#get(urls.todayDots, pass)]), now = this.#now();
    this.#todayBusy = false;
    const totals = a?.status === 200 ? parseDay(a.body) : null, dots = b?.status === 200 ? parseDots(b.body) : null;
    if (totals && dots && totals.day === dots.day && sameAnchor(totals.anchor, dots.anchor)) {
      this.#today = { totals, dots }; this.#todayAt = now; this.#todayWait = now + TODAY_FLOOR_MS; this.#problem = null;
      // Another day than the index names (the service rolled over between the two reads): the index is read again, not today's pair.
      if (totals.day !== this.#index?.today) this.#indexAt = -Infinity;
      this.#changed();
      return;
    }
    // Two snapshots' files (a snapshot landed between the two reads): asked again shortly, the pair held meanwhile stays.
    if (totals && dots) { this.#todayWait = now + 10_000; return; }
    const bad = [a, b].find(x => x?.status !== 200) ?? null, f = bad ? failure(bad, now) : { kind: 'failed' as const, until: now + FAILED_WAIT_MS };
    if (f.kind === 'refused') { this.#refuse(pass); return; }
    this.#todayWait = f.kind === 'missing' ? now + FAILED_WAIT_MS : f.until;
    if (!this.#today) { this.#problem = f.kind === 'not-ready' || f.kind === 'missing' ? 'not-ready' : 'failed'; this.#changed(); }
  }

  async #readDay(urls: PositionsUrls, pass: string, day: string, now: number): Promise<void> {
    const held: DayHeld = this.#days.get(day) ?? { totals: null, dots: null, state: 'loading', retryAt: 0, used: now };
    held.state = 'loading'; held.used = now;
    this.#days.set(day, held);
    this.#busy++;
    const [a, b] = await Promise.all([this.#get(urls.day(day), pass, true), this.#get(urls.dots(day), pass, true)]), at = this.#now();
    this.#busy--;
    // A day let go meanwhile (another coin, a reset, the index no longer holding it) takes nothing.
    if (this.#days.get(day) !== held) return;
    const totals = a?.status === 200 ? parseDay(a.body) : null, dots = b?.status === 200 ? parseDots(b.body) : null;
    if (totals && dots && totals.day === day && dots.day === day) {
      held.totals = totals; held.dots = dots; held.state = 'ready';
    } else {
      const bad = [a, b].find(x => x?.status !== 200) ?? null, f = bad ? failure(bad, at) : { kind: 'failed' as const, until: at + FAILED_WAIT_MS };
      if (f.kind === 'refused') { this.#days.delete(day); this.#refuse(pass); return; }
      held.state = f.kind === 'missing' ? 'missing' : f.kind === 'not-ready' ? 'not-ready' : 'failed'; held.retryAt = f.until;
    }
    this.#changed();
  }

  /** Beyond `DAYS_KEPT` days, the ones used longest ago and not in view go. */
  #evict(inView: Set<string>): void {
    if (this.#days.size <= DAYS_KEPT) return;
    const old = [...this.#days.entries()].filter(([day, h]) => !inView.has(day) && h.state !== 'loading').sort((a, b) => a[1].used - b[1].used);
    for (const [day] of old.slice(0, this.#days.size - DAYS_KEPT)) this.#days.delete(day);
  }
}
