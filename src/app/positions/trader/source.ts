/**
 * Where the trader card's facts come from: the levels service (who holds a followed position, and what of theirs it followed: through the page's
 * own reads of the positions files, the same link and pass, lives-source.ts) and Hyperliquid's public info API, asked from the browser (its
 * answers carry CORS for every origin), each kept a short while so the headline and Open now are close in time and a card opened again asks nothing.
 */
import { webGet, type Fetcher } from '../../../shared/history.ts';
import { parseLives } from '../lives.ts';
import type { LivesReads, LivesSource } from '../lives-source.ts';
import type { LifeRows } from '../lives.ts';
import { parseAccount, parsePortfolio, parseTrader, type Account, type Curve, type CurveSpan, type LifeKey, type TraderAnswer } from './model.ts';

const INFO = 'https://api.hyperliquid.xyz/info';
/** How long Hyperliquid's answers are kept: the account a minute, the profit curves three (they change slowly; Neon, 2026-12-18). */
const ACCOUNT_MS = 60_000, PORTFOLIO_MS = 3 * 60_000;
/** The older days' files read for one card at most, the newest first (the service reads the newest 14 itself). */
export const MORE_DAYS = 45;
const POST = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** What the service answered: the answer, `refused` (no pass, or one not in force), `busy` (asked again shortly) or `failed`. */
export type Asked = TraderAnswer | 'refused' | 'busy' | 'failed';

export class TraderSource {
  readonly #account = new Map<string, { at: number; got: Promise<Account | null> }>();
  readonly #portfolio = new Map<string, { at: number; got: Promise<Partial<Record<CurveSpan, Curve>> | null> }>();
  readonly #files = new Map<string, Promise<{ rows: LifeRows; asOf: number } | null>>();
  constructor(readonly reads: LivesReads, readonly lives: LivesSource, readonly get: Fetcher = webGet, readonly now: () => number = Date.now) {}

  /** Whose the position `key` is, or a wallet's record (`address`). */
  async ask(who: LifeKey | string): Promise<Asked> {
    const pass = this.reads.pass(), urls = this.reads.urls();
    if (pass === null || !urls) return 'refused';
    const answer = await this.reads.read(urls.trader(typeof who === 'string' ? who : `${who.day}/${who.id}`), pass);
    if (!answer) return 'failed';
    if (answer.status === 401 || answer.status === 403) return 'refused';
    if (answer.status === 503) return 'busy';
    if (answer.status !== 200) return 'failed';
    return parseTrader(answer.body) ?? 'failed';
  }

  /** An older day's file (`more`), read once a page: its rows, or null where it could not be read. */
  day(day: string): Promise<{ rows: LifeRows; asOf: number } | null> {
    let got = this.#files.get(day);
    if (!got) {
      got = (async () => {
        const pass = this.reads.pass(), urls = this.reads.urls();
        if (pass === null || !urls) return null;
        const answer = await this.reads.read(urls.day(day), pass), file = answer?.status === 200 ? parseLives(answer.body) : null;
        return file && { rows: file.rows, asOf: file.asOf };
      })();
      this.#files.set(day, got);
      void got.then(f => { if (!f) this.#files.delete(day); });
    }
    return got;
  }

  /** The account now: its equity and open positions, by Hyperliquid; null where it did not answer. */
  account(address: string): Promise<Account | null> {
    return this.#kept(this.#account, address, ACCOUNT_MS, async () => parseAccount(await this.get(INFO, POST({ type: 'clearinghouseState', user: address })), this.now()));
  }
  /** Its perpetuals' profit curves (all-time, month, week), by Hyperliquid; null where it did not answer. */
  portfolio(address: string): Promise<Partial<Record<CurveSpan, Curve>> | null> {
    return this.#kept(this.#portfolio, address, PORTFOLIO_MS, async () => parsePortfolio(await this.get(INFO, POST({ type: 'portfolio', user: address }))));
  }
  /** Ask again at once (the card's refresh): what is kept of the account is let go. */
  refresh(address: string): void { this.#account.delete(address); }

  #kept<T>(held: Map<string, { at: number; got: Promise<T | null> }>, key: string, ms: number, ask: () => Promise<T | null>): Promise<T | null> {
    const now = this.now(), had = held.get(key);
    if (had && now - had.at < ms) return had.got;
    const got = ask().catch(() => null);
    held.set(key, { at: now, got });
    // A failed answer is not kept: the next look asks again.
    void got.then(v => { if (v === null && held.get(key)?.got === got) held.delete(key); });
    if (held.size > 30) held.delete(held.keys().next().value!);
    return got;
  }
}
