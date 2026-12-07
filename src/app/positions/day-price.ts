/**
 * The price at a day's snapshot (the moment its positions were counted and valued), read once for each from the chart market's candles: straight
 * from the exchange, as the white price line is (`DataSource.priceHistory`), and only while a Range panel speaks of the positions. The candle the
 * moment falls in, along the straight line from its open to its close: within some minutes of the truth. A read that fails is tried again a minute
 * later, and until all are in the panel speaks of dollars.
 *
 * What is asked for at once is read together: a few days a quarter-hour candle each, more of them as hours in stretches of `STRETCH_MS` (half a
 * year is three reads, not 184), and the panel is told once, when the last is in.
 */
export type PriceBars = '15m' | '1h';
const BAR_MS: Readonly<Record<PriceBars, number>> = { '15m': 15 * 60_000, '1h': 3_600_000 };
const RETRY_MS = 60_000, STRETCH_MS = 80 * 86_400_000, KEPT = 1_000;
/** Up to this many moments are read one by one. */
const APART = 4;
export type ReadBars = (market: string, tf: PriceBars, from: number, to: number) => Promise<readonly (readonly (number | undefined)[])[]>;

export class DayPrices {
  readonly #held = new Map<number, number>();
  readonly #asked = new Map<number, number>();
  #wanted: number[] = [];
  #out = 0;
  #market = '';
  /** `market`: the one whose candles are read; another one's prices are let go. */
  constructor(private readonly market: () => string, private readonly read: ReadBars, private readonly changed: () => void, private readonly now: () => number = Date.now) {}

  /** Whether prices are on their way. */
  get busy(): boolean { return this.#out > 0 || this.#wanted.length > 0; }

  /** The price at `at`, or null while it is being read (or could not be). */
  at(at: number): number | null {
    const market = this.market();
    if (market !== this.#market) { this.#market = market; this.#held.clear(); this.#asked.clear(); this.#wanted = []; }
    const held = this.#held.get(at);
    if (held !== undefined) return held;
    const now = this.now(), asked = this.#asked.get(at);
    if (!market || (asked !== undefined && now - asked < RETRY_MS)) return null;
    this.#asked.set(at, now);
    if (this.#wanted.push(at) === 1) queueMicrotask(() => this.#ask());
    return null;
  }

  #ask(): void {
    const all = this.#wanted.sort((a, b) => a - b);
    this.#wanted = [];
    const groups: number[][] = [];
    for (const at of all) { const last = groups[groups.length - 1]; if (all.length > APART && last && at - last[0]! < STRETCH_MS) last.push(at); else groups.push([at]); }
    for (const group of groups) void this.#readGroup(group, group.length > 1 ? '1h' : '15m');
  }

  async #readGroup(moments: readonly number[], tf: PriceBars): Promise<void> {
    const market = this.#market, ms = BAR_MS[tf], barOf = (at: number): number => Math.floor(at / ms) * ms;
    this.#out++;
    try {
      const bars = new Map((await this.read(market, tf, barOf(moments[0]!), barOf(moments[moments.length - 1]!) + ms)).map(b => [b[0], b] as const));
      if (market !== this.#market) return;
      for (const at of moments) {
        const from = barOf(at), bar = bars.get(from), open = bar?.[1], close = bar?.[4];
        if (open === undefined || close === undefined) continue;
        // A candle still under way ends now.
        const price = open + (close - open) * Math.min(1, (at - from) / Math.max(1, Math.min(ms, this.now() - from)));
        if (!(price > 0)) continue;
        for (const old of this.#held.keys()) { if (this.#held.size < KEPT) break; this.#held.delete(old); }
        this.#held.set(at, price);
      }
    } catch { /* Asked again after RETRY_MS. */ } finally {
      if (--this.#out === 0) this.changed();
    }
  }
}
