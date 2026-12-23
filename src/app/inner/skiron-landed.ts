import { LIQ_MARKETS } from '../archive/gap-plan.ts';
import type { LiquidationDays } from '../liq-days.ts';
import { liquidationCoins, type Liquidation } from '../liquidations.ts';
import { skironLanded, type SkironLanded, type SkironOrder } from './skiron-map.ts';

/**
 * What was liquidated in an hour, to set beside the map that was written down for it: the page's own forced orders of every exchange that publishes
 * them, every size the record keeps, and whether the record holds that whole hour. A sum of part of an hour is no comparison, so it is never given
 * out as one. Read for an hour somebody points at, a day of them with one question.
 */
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** An hour with this many of its minutes recorded is a whole one (as the older history counts it, archive/chart-history.ts). */
const WHOLE = 55;
/** The hour under way, and one just over, are looked at again this often; a question that failed is asked again after the pause. */
const AGAIN_MS = 60_000, RETRY_MS = 15_000;

export interface LandingSource {
  /** The liquidations held by day, which the panes and this share; their loader keeps to the markets it was last asked with. */
  readonly days: () => Pick<LiquidationDays, 'ensure' | 'days'> | null;
  readonly ids: () => string;
  /** Where the page's record of liquidations begins. */
  readonly cover: () => number;
  /** The recorded minutes of each hour of [from, to) on `ids`; `from`: where the answer begins, when it holds the newest part alone. */
  readonly hours: (ids: readonly string[], from: number, to: number) => Promise<{ readonly from: number; readonly minutes: ReadonlyMap<number, number> }>;
}
/** `running`: the hour is not over, so more can still land. */
export type HourLanded = { readonly state: 'loading' | 'holes' } | { readonly state: 'whole'; readonly running: boolean; readonly sums: SkironLanded };

export class SkironLandings {
  readonly #minutes = new Map<number, { minutes: number; at: number }>();
  readonly #asking = new Set<number>(); readonly #rest = new Map<number, number>();
  readonly #counted: ReadonlySet<string> = new Set(LIQ_MARKETS);
  /** `told`: an answer came. */
  constructor(private readonly source: LandingSource, private readonly told: () => void, private readonly wall: () => number = Date.now) {}

  /** What landed between two prices, and in all, in the hour from `hour` on, as far as `now` (a replay's moment, or the clock's). */
  read(hour: number, now: number, bar: { readonly p0: number; readonly p1: number }): HourLanded {
    const days = this.source.days(), end = Math.min(hour + HOUR, now), day = Math.floor(hour / DAY) * DAY, wall = this.wall();
    if (!days || hour < this.source.cover() || !(end > hour)) return { state: 'holes' };
    days.ensure('skiron', this.source.ids(), hour, end);
    const held = days.days.get(day), minutes = this.#recorded(hour, wall);
    if (!held || minutes === null) return { state: 'loading' };
    // The day's answer stops where it was asked, and holds only the largest of a day too long for one.
    const over = hour + HOUR <= wall;
    if (held.cut) return { state: 'holes' };
    if (held.to < (over ? hour + HOUR : hour)) return { state: 'loading' };
    if (minutes < (over ? WHOLE : Math.floor((wall - hour) / 60_000) - 5)) return { state: 'holes' };
    return { state: 'whole', running: hour + HOUR > now, sums: skironLanded(this.#orders(held.rows), hour, end, bar) };
  }

  *#orders(rows: readonly Liquidation[]): Generator<SkironOrder> {
    for (const l of rows) if (this.#counted.has(l.id)) yield { t: l.t, side: l.side, price: l.price, coins: liquidationCoins(l) };
  }
  /** The recorded minutes of that hour, asked with the rest of its day; null until they are known. */
  #recorded(hour: number, wall: number): number | null {
    const held = this.#minutes.get(hour), day = Math.floor(hour / DAY) * DAY;
    if (held && (held.at >= hour + HOUR + AGAIN_MS || wall - held.at < AGAIN_MS)) return held.minutes;
    if (!this.#asking.has(day) && wall >= (this.#rest.get(day) ?? 0)) {
      this.#asking.add(day);
      // An answer can hold the newest part of the day alone: the rest is asked for with the next look, up to the oldest hour known. An hour that was
      // still filling when it was last looked at is asked for with what came after it.
      const from = held ? hour : day; let to = Math.min(day + DAY, Math.ceil(wall / HOUR) * HOUR);
      if (!held) for (let t = hour + HOUR; t < to; t += HOUR) if (this.#minutes.has(t)) { to = t; break; }
      this.source.hours(LIQ_MARKETS, from, to).then(a => {
        for (let t = Math.max(from, a.from); t < to; t += HOUR) this.#minutes.set(t, { minutes: a.minutes.get(t) ?? 0, at: wall });
      }, () => { this.#rest.set(day, this.wall() + RETRY_MS); }).finally(() => { this.#asking.delete(day); this.told(); });
    }
    return held?.minutes ?? null;
  }
}
