/**
 * The price at a moment by the minute: where the line of a position ends that a look found closed (no trade told its price), or that is known to an earlier moment only.
 * Along an hour's candle (day-price.ts) that can lie far off the chart, and on the wrong side of the entry (Neon's seventh check, 2026-12-14: a cross $230 under the candles).
 */
const MIN = 60_000, HOUR = 60 * MIN;
type Bar = readonly (number | undefined)[];
/** `span`: the minutes of the hour `at` falls in, null while they are read, false where they cannot be. `hourly` stands in then, and for a minute nobody traded in. */
export function minutePrice(at: number, span: (from: number, to: number) => readonly Bar[] | null | false, hourly: (at: number) => number | null, now: number): number | null {
  const from = Math.floor(at / HOUR) * HOUR, bars = span(from, from + HOUR);
  if (bars === null) return null;
  const minute = Math.floor(at / MIN) * MIN, bar = bars && bars.find(b => b[0] === minute), open = bar ? bar[1] : undefined, close = bar ? bar[4] : undefined;
  if (open === undefined || close === undefined || !(open > 0 && close > 0)) return hourly(at);
  // A minute still under way ends now.
  return open + (close - open) * Math.min(1, Math.max(0, at - minute) / Math.max(1, Math.min(MIN, now - minute)));
}
