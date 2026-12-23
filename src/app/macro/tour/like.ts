import type { Days } from '../candles.ts';

/**
 * Days like today: earlier days on which the price stood about as far under its high as it does now. Whether the low of that fall was still ahead
 * on such a day, or already behind it, is known only once the price has made a new high, so a fall still under way is not counted. The days of one
 * fall are one story told many times over: how many falls there are is always said beside how many days. Pure; tests/macro-like.test.mts.
 */
export interface Fall { /** The day of the high it fell from, of its lowest price, and of the first higher high after it. */ readonly high: number; readonly low: number; readonly over: number; /** How far it went under the high at its lowest, 0 to 1. */ readonly depth: number }
export interface LikeDay { readonly day: number; readonly fall: Fall; /** How far the close stood under the high, 0 to 1. */ readonly under: number; /** The low of its fall was still to come. */ readonly ahead: boolean }
export interface Like { /** How far under the high the days were looked for. */ readonly under: number; /** That is where the price stands now (else a depth of the tour's own). */ readonly today: boolean; readonly days: readonly LikeDay[]; readonly falls: number; readonly ahead: number }

/** Every fall that is over: from a high, down by at least `least`, to a new high. */
export function fallsOf(days: Days, least = 0.2): Fall[] {
  const out: Fall[] = []; let high = 0, low = 0;
  for (let i = 1; i < days.n; i++) {
    if (days.h[i]! > days.h[high]!) { const depth = 1 - days.l[low]! / days.h[high]!; if (low > high && depth >= least) out.push({ high, low, over: i, depth }); high = low = i; }
    else if (days.l[i]! < days.l[low]!) low = i;
  }
  return out;
}

/** How far the last close is under the highest price there was, and the day of that price. */
export function underNow(days: Days): { under: number; high: number } {
  let high = 0; for (let i = 1; i < days.n; i++) if (days.h[i]! > days.h[high]!) high = i;
  return { high, under: days.n ? Math.max(0, 1 - days.c[days.n - 1]! / days.h[high]!) : 0 };
}

/** A price this near its high has no fall to speak of: the days are then looked for at half the high. */
const SHALLOW = 0.2, INSTEAD = 0.5;
/** Fewer of them than this are no choice. */
const FEWEST = 30;
/** The days that closed within `within` of where today's close stands under its high, once there was half a year to have a high in. */
export function daysLike(days: Days, within = 0.05, first = 180): Like {
  const now = underNow(days).under, own = now >= SHALLOW ? daysAt(days, now, true, within, first) : null;
  return own && own.days.length >= FEWEST ? own : daysAt(days, INSTEAD, false, within, first);
}
function daysAt(days: Days, under: number, today: boolean, within: number, first: number): Like {
  const out: LikeDay[] = []; let falls = 0;
  for (const f of fallsOf(days)) {
    const top = days.h[f.high]!, was = out.length;
    for (let d = Math.max(first, f.high + 1); d < f.over; d++) { const u = 1 - days.c[d]! / top; if (Math.abs(u - under) <= within) out.push({ day: d, fall: f, under: u, ahead: d < f.low }); }
    if (out.length > was) falls++;
  }
  return { under, today, days: out, falls, ahead: out.reduce((n, q) => n + (q.ahead ? 1 : 0), 0) };
}

/** One of them by chance: every day has the same, so nobody is shown the kind of day that suits a point. `not`: one that was shown already. */
export function pickDay(like: Like, random: () => number, not: readonly number[] = []): LikeDay | null {
  const all = like.days.filter(q => !not.includes(q.day)), from = all.length ? all : like.days;
  return from[Math.min(from.length - 1, Math.floor(random() * from.length))] ?? null;
}
