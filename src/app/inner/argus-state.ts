import { ARGUS_HOLDS, type ArgusFile, type ArgusKind, type ArgusWarning } from './files.ts';

/**
 * What Argus's list means at a moment: which warnings run and how long they still have, whether it has looked lately, how many of the last ones came true,
 * and where the marks of the earlier ones stand on the time axis. Pure, tests/inner-argus.test.mts.
 */
const MINUTE = 60_000;
/** When it has not looked for this long, the page says when it last did. */
export const OVERDUE_MS = 20 * MINUTE;

/**
 * The time by the clock the warnings are written with. On a device whose own clock is wrong no warning may show that is over, nor one with more than its hour
 * left: `skew` is what the pass knows of that clock (the service's less this one's). And it is never earlier than Argus's last look, counted on from
 * there by the device's steady clock, which nobody sets.
 */
export class ServiceClock {
  #skew = 0; #floor = -Infinity;
  constructor(private wall: () => number = Date.now, private steady: () => number = () => performance.now()) {}
  /** A file has come: when Argus last looked, and what the pass says of this device's clock now. */
  told(checked: number, skew: number): void { this.#skew = skew; this.#floor = Math.max(this.#floor, checked - this.steady()); }
  now(): number { return Math.max(this.wall() + this.#skew, this.#floor + this.steady()); }
}

/**
 * The list as it stood at a moment: no warning given after it, and of one whose hour was not over by then neither how big that hour was nor whether the warning
 * came true. A replay sees no more than that. The same list holds from `from` until `until`.
 */
export interface Known { readonly file: ArgusFile; readonly from: number; readonly until: number; readonly list: readonly ArgusWarning[] }
export function knownAt(file: ArgusFile, at: number): Known {
  const all = file.warnings; let n = all.length; while (n > 0 && all[n - 1]!.t > at) n--;
  const list = all.slice(0, n); let until = all[n]?.t ?? Infinity, i = n - 1;
  for (; i >= 0 && list[i]!.t + ARGUS_HOLDS > at; i--) { until = Math.min(until, list[i]!.t + ARGUS_HOLDS); list[i] = { ...list[i]!, after: null, came: null }; }
  return { file, from: Math.max(n ? list[n - 1]!.t : -Infinity, i >= 0 ? list[i]!.t + ARGUS_HOLDS : -Infinity), until, list };
}

/** What it says at a moment: the warnings whose hour is not over, the one that ends last first; the minutes that one has left (60 … 1; 0 with none) and when it ends. */
export interface ArgusNow { readonly running: readonly ArgusWarning[]; readonly left: number; readonly until: number; readonly checked: number; readonly overdue: boolean }
export function argusNow(file: ArgusFile, at: number): ArgusNow {
  const running = file.warnings.filter(w => w.t <= at && at < w.t + ARGUS_HOLDS).reverse(), until = running.length ? running[0]!.t + ARGUS_HOLDS : 0;
  return { running, left: running.length ? Math.min(60, Math.max(1, Math.ceil((until - at) / MINUTE))) : 0, until, checked: file.checked, overdue: at - file.checked > OVERDUE_MS };
}
/** How long until the minutes left change (ms), with a warning running. */
export const nextMinute = (now: ArgusNow, at: number): number => Math.max(1, now.until - at - (now.left - 1) * MINUTE);

/** How a warning ended: its hour still runs, it came true, it did not, or its hour is over and how it ended is not known. */
export type ArgusEnd = 'runs' | 'came' | 'not' | 'open';
export const endOf = (w: ArgusWarning, at: number): ArgusEnd => at < w.t + ARGUS_HOLDS ? 'runs' : w.came === null ? 'open' : w.came ? 'came' : 'not';

/** Of the last `n` warnings whose end is known, how many came true; `kind`: of that kind alone. */
export interface Count { readonly n: number; readonly came: number; readonly kind: ArgusKind | null }
/** The last ones looked back at; and the fewest anything is said of: of all kinds together, and of one. */
const LAST = 30, LEAST = 5, LEAST_OF_KIND = 10;
export const ARGUS_KINDS: readonly ArgusKind[] = ['bigger', 'wakes', 'storm'];
function count(list: readonly ArgusWarning[], kind: ArgusKind | null): Count | null {
  const known = (kind ? list.filter(w => w.kind === kind) : list).slice(-LAST).filter(w => w.came !== null);
  return known.length >= (kind ? LEAST_OF_KIND : LEAST) ? { n: known.length, came: known.filter(w => w.came).length, kind } : null;
}
/** Beside one warning: of its own kind where there are enough of them, else of all; null where there are too few to say anything. */
export const countFor = (list: readonly ArgusWarning[], kind: ArgusKind): Count | null => count(list, kind) ?? count(list, null);
/** All of them, then each kind there are enough of. */
export const counts = (list: readonly ArgusWarning[]): Count[] => [count(list, null), ...ARGUS_KINDS.map(kind => count(list, kind))].filter((c): c is Count => c !== null);

/**
 * A mark on the time axis: the warnings from the `from`th to the `to`th of the list, at the middle of their minutes. `full` where the hour after was what every one
 * of them said, `hollow` where it was for none, `half` for anything between and where it is not known.
 */
export interface Mark { readonly t: number; readonly from: number; readonly to: number; readonly form: 'full' | 'hollow' | 'half' }
/** One mark for those that would stand closer than `apart` (ms). Always worked out from the oldest one on, so that none falls apart or joins another while the chart is only moved. */
export function joinMarks(list: readonly ArgusWarning[], apart: number): Mark[] {
  const marks: Mark[] = []; let from = 0, sum = 0;
  const end = (to: number): void => { const set = list.slice(from, to + 1); marks.push({ t: sum / set.length, from, to, form: set.every(w => w.came === true) ? 'full' : set.every(w => w.came === false) ? 'hollow' : 'half' }); };
  list.forEach((w, i) => { if (i > from && w.t - sum / (i - from) >= apart) { end(i - 1); from = i; sum = 0; } sum += w.t; });
  if (list.length) end(list.length - 1);
  return marks;
}
/** The mark nearest to `x` within `reach` (px), or null. `xOf`: where a moment stands. */
export function markNear(marks: readonly Mark[], xOf: (t: number) => number, x: number, reach: number): Mark | null {
  let best: Mark | null = null, off = reach;
  for (const m of marks) { const d = Math.abs(xOf(m.t) - x); if (d <= off) { best = m; off = d; } }
  return best;
}
