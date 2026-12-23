import type { Days } from '../candles.ts';
import { daysLike, fallsOf, underNow, type Like } from './like.ts';

/** What the tour's words and movements are made of, for the coin on the chart. Pure; tests/macro-tour.test.mts. */
export interface Facts {
  readonly coin: string;
  /** The year its history begins, the last day held, that day's close, the day of its highest price and how far under it the price is now. */
  readonly year: number; readonly last: number; readonly price: number; readonly high: number; readonly under: number;
  /** The turns the hand goes to first: the highs and lows of the last two great falls that are over, the high since, and today. */
  readonly stops: readonly number[];
  readonly like: Like;
}

/** A fall the tour goes to took half the price at the least, and most of a year before there was a new high: the turns people remember, not every crash. */
const GREAT = 0.5, LONG = 300;
export function stopsOf(days: Days, high: number): number[] {
  const out = fallsOf(days, GREAT).filter(f => f.high > 60 && f.over - f.high >= LONG).slice(-2).flatMap(f => [f.high, f.low]), last = days.n - 1;
  if (high < last - 20 && !out.includes(high)) out.push(high); return [...out, last];
}
export function factsOf(coin: string, days: Days): Facts {
  const { high, under } = underNow(days), last = days.n - 1;
  return { coin, year: new Date(days.from).getUTCFullYear(), last, price: days.c[last]!, high, under, stops: stopsOf(days, high), like: daysLike(days) };
}

/** From a day to the last one: how the price changed, and the lowest it closed on the way where that was lower. */
export function sinceDay(days: Days, day: number): { change: number; low: { day: number; share: number } | null } {
  const at = days.c[day]!; let low = day; for (let i = day + 1; i < days.n; i++) if (days.c[i]! < days.c[low]!) low = i;
  return { change: days.c[days.n - 1]! / at - 1, low: low === day ? null : { day: low, share: days.c[low]! / at - 1 } };
}
/** Whether the days like today make a question: both kinds are among them. */
export const asks = (like: Like): boolean => like.days.length >= 30 && like.ahead > 0 && like.ahead < like.days.length;
