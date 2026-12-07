/**
 * The price at a day's snapshot (the moment its positions were counted and valued), read once for each from the chart market's quarter-hour candles:
 * straight from the exchange, as the white price line is (`DataSource.priceHistory`), and only while a Range panel speaks of the positions. The
 * candle the moment falls in, along the straight line from its open to its close: within some minutes of the truth. A read that fails is tried again
 * a minute later, and until one is in the panel speaks of dollars.
 */
const BAR_MS = 15 * 60_000, RETRY_MS = 60_000;
export type ReadBars = (from: number, to: number) => Promise<readonly (readonly (number | undefined)[])[]>;

export class DayPrices {
  readonly #held = new Map<number, number>();
  readonly #asked = new Map<number, number>();
  #market = '';
  constructor(private readonly read: ReadBars, private readonly changed: () => void, private readonly now: () => number = Date.now) {}

  /** The market the candles are of: another one's prices are let go. */
  of(market: string): this { if (market !== this.#market) { this.#market = market; this.#held.clear(); this.#asked.clear(); } return this; }

  /** The price at `at`, or null while it is being read (or could not be). */
  at(at: number): number | null {
    const held = this.#held.get(at);
    if (held !== undefined) return held;
    const now = this.now(), market = this.#market, asked = this.#asked.get(at);
    if (!market || (asked !== undefined && now - asked < RETRY_MS)) return null;
    this.#asked.set(at, now);
    const from = Math.floor(at / BAR_MS) * BAR_MS;
    this.read(from, from + BAR_MS).then(bars => {
      const bar = bars.find(b => b[0] === from);
      if (!bar || market !== this.#market) return;
      const open = bar[1]!, close = bar[4]!, price = open + (close - open) * Math.min(1, (at - from) / BAR_MS);
      if (!(price > 0)) return;
      if (this.#held.size > 64) this.#held.clear();
      this.#held.set(at, price);
      this.changed();
    }).catch(() => {});
    return null;
  }
}
