/**
 * The lines of an area (Karl, 2026-12-14: "select an area of +PnL circles and plot all the traces at once, with transparency"; designed with the
 * advisor, Astra and Neon on 2026-12-15). The Range tool's box on the map holds the circles drawn in it when the drag ends, of the traders shown
 * (`membersIn`), and keeps them: a file read again finds the same circles by their keys (`memberKey`, `membersIn` with `keys`), so a position that
 * closes since stays one of them and none comes in. Each position followed until it closed draws its line, as one circle's hover does (`traceOf`):
 * up to `FULL_UP_TO` each in full; more than that, each a thin line along its entry, as strong as its value (`alphaOf`), and the largest in full
 * over them (`fullOf`). `tracesSum` is what the Range panel says of them, `openWords` the words by the ring at the price now. Pure
 * (tests/app-positions-traces.test.mts).
 */
import { closedAt, placeOf, type Life, type PositionsDots } from './format.ts';
import { lifePath, type LifePath } from './life-path.ts';
import { isStale } from './life-words.ts';
import { dotShown, lowerBound, type PositionsGroup } from './model.ts';

/** The box dragged on the map: its whole minutes [t0, t1) and its prices [p0, p1). */
export interface TraceBox { t0: number; t1: number; p0: number; p1: number }
export interface Member { dots: PositionsDots; i: number }

/** A circle's key, the same in a file read again: when it was first seen, where it stands and its side (as a hovered circle's run is keyed). */
export const memberKey = (d: PositionsDots, i: number): string => `${d.t[i]}|${placeOf(d, i)}|${d.side[i]}`;

/**
 * The circles drawn in `box`: first seen in its minutes, standing in its prices, of the traders `group` shows (the sets are already of the
 * smallest size shown and up). With `keys`, those of the keys alone, wherever they stand now: the box's circles found again.
 */
export function membersIn(sets: readonly PositionsDots[], box: TraceBox, group: PositionsGroup, keys?: ReadonlySet<string>): Member[] {
  const out: Member[] = [];
  for (const d of sets) {
    for (let i = lowerBound(d.t, d.n, box.t0); i < d.n && d.t[i]! < box.t1; i++) {
      const at = placeOf(d, i);
      if (keys ? keys.has(memberKey(d, i)) : dotShown(d, i, group) && at >= box.p0 && at < box.p1) out.push({ dots: d, i });
    }
  }
  return out;
}

/** What a line is drawn to: the moment (the page's now), the price now (null: not known yet) and the price at a moment (null: not read yet). */
export interface TraceEnv { now: number; mark: number | null; priceThen: (t: number) => number | null }
/**
 * One member's line. `price`: where it ends, the price it closed at, or now, or when it was last seen (null: not known yet); `stale`: no longer
 * followed and not known to have closed, so it ends where it was last seen. `value`: what its circle is worth (its size on the map).
 */
export interface Trace { m: Member; life: Life; side: 1 | -1; value: number; path: LifePath; price: number | null; stale: boolean }

/** Its line, as a hovered circle draws it (`Positions.#follow`), or null for a position not followed (first seen before its day's lines were kept). */
export function traceOf(m: Member, env: TraceEnv): Trace | null {
  const life = m.dots.life?.(m.i) ?? null;
  if (!life) return null;
  const stale = isStale(life, env.now), shut = closedAt(life);
  const price = life.end ? life.end.price ?? (shut === null ? null : env.priceThen(shut)) : stale ? env.priceThen(life.asOf) : env.mark !== null && env.mark > 0 ? env.mark : null;
  return { m, life, side: life.side, value: m.dots.usd[m.i]!, path: lifePath(life, { t: stale ? life.asOf : env.now, price, now: !stale }), price, stale };
}

/** Up to this many lines, each is drawn in full. */
export const FULL_UP_TO = 15;
/** Beyond that, those worth at least this share of the lines' value, the largest first, at most `LARGEST_MOST`, are. */
export const LARGEST_SHARE = 0.05;
export const LARGEST_MOST = 6;
/** The lines drawn in full: every one up to `FULL_UP_TO`, else the largest. */
export function fullOf(traces: readonly Trace[]): Set<Trace> {
  if (traces.length <= FULL_UP_TO) return new Set(traces);
  const total = traces.reduce((sum, tr) => sum + Math.max(0, tr.value), 0);
  return new Set([...traces].sort((a, b) => b.value - a.value).filter(tr => total > 0 && tr.value >= total * LARGEST_SHARE).slice(0, LARGEST_MOST));
}

/** A thin line's runs along its entry, each from `t0` to `t1` at `p`: its line without the moves up and down (they would pile into columns). */
export function levelsOf(path: LifePath): { t0: number; t1: number; p: number }[] {
  const out: { t0: number; t1: number; p: number }[] = [], pts = path.points;
  for (let k = 1; k < pts.length; k++) { const a = pts[k - 1]!, b = pts[k]!; if (a.p === b.p && b.t > a.t) out.push({ t0: a.t, t1: b.t, p: a.p }); }
  return out;
}

/** How many strengths thin lines are drawn in (each a path of its own), and the weakest and strongest. */
export const ALPHA_STEPS = 5;
const ALPHA_LO = 0.22, ALPHA_HI = 0.8;
/** A thin line's strength by its value, on a logarithm between the least (`lo`) and the most (`hi`) of the lines', in `ALPHA_STEPS` steps. */
export function alphaOf(value: number, lo: number, hi: number): number {
  const k = !(hi > lo) || !(value > 0) || !(lo > 0) ? 1 : Math.min(1, Math.max(0, Math.log(value / lo) / Math.log(hi / lo)));
  return ALPHA_LO + (ALPHA_HI - ALPHA_LO) * Math.round(k * (ALPHA_STEPS - 1)) / (ALPHA_STEPS - 1);
}

export interface SideCount { long: number; short: number }
/**
 * What the panel says of a box's positions. `members`: the circles in it; `lines`: those followed (the rest were first seen before their day's lines
 * were kept). Of the lines: `open` (and their `openCoins`, what they hold now) and, at the price now (`mark`), those `under` water by their average
 * entry; `closed`, of them `priced` (its moment and price known), `favour` (the price then past its average entry its way), `heldMs` (the median, by
 * side), `between` (closed between two checks hours apart: no moment, no price); `stale`, no longer followed and not known to have closed.
 */
export interface TracesSum {
  members: number; lines: number; open: SideCount; openCoins: SideCount; under: SideCount | null; mark: number | null;
  closed: SideCount; priced: SideCount; favour: SideCount; heldMs: { long: number | null; short: number | null }; between: number; stale: number;
}
const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};
export function tracesSum(members: number, traces: readonly Trace[], mark: number | null): TracesSum {
  const side = (): SideCount => ({ long: 0, short: 0 }), open = side(), openCoins = side(), under = side(), closed = side(), priced = side(), favour = side();
  const held: { long: number[]; short: number[] } = { long: [], short: [] }, known = mark !== null && mark > 0;
  let between = 0, stale = 0;
  for (const tr of traces) {
    const s = tr.side > 0 ? 'long' : 'short', life = tr.life;
    if (!life.end) {
      if (tr.stale) { stale++; continue; }
      open[s]++; openCoins[s] += life.coins;
      if (known && (tr.side > 0 ? life.entry > mark! : life.entry < mark!)) under[s]++;
      continue;
    }
    closed[s]++;
    const shut = closedAt(life);
    if (shut === null) { between++; continue; }
    if (tr.price === null) continue; // its price is being read
    priced[s]++;
    if (tr.side > 0 ? tr.price > life.entry : tr.price < life.entry) favour[s]++;
    held[s].push(shut - life.t);
  }
  return { members, lines: traces.length, open, openCoins, under: known ? under : null, mark: known ? mark : null, closed, priced, favour, heldMs: { long: median(held.long), short: median(held.short) }, between, stale };
}
