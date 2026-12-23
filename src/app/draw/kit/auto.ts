import { DAY, type Days } from '../../macro/candles.ts';
import type { Turn } from '../../macro/turns.ts';
import type { Anchor } from '../model.ts';
import type { KitEnv } from './hook.ts';
import { zigzag } from './stats.ts';
import { least, type Tool } from './tool.ts';

/**
 * A tool placed on the chart by itself, on the turns that stand out in what is on the screen: the start of a drawing, to be moved from there. Pure;
 * tests/kit-auto.test.mts.
 */
const when = (days: Days, day: number): number => days.from + (day + 0.5) * DAY;
export const anchorOf = (days: Days, q: Turn): Anchor => ({ t: when(days, q.day), p: q.p });
/** The days in view that have a price. */
export function inView(env: KitEnv, t0: number, t1: number): { a: number; b: number } | null {
  const d = env.days; if (!d || d.n < 10) return null; const a = Math.max(0, Math.ceil((t0 - d.from) / DAY - 0.5)), b = Math.min(d.n - 1, Math.floor((t1 - d.from) / DAY - 0.5)); return b - a >= 8 ? { a, b } : null;
}
const STEPS = [1.6, 1.1, 0.8, 0.55, 0.4, 0.3, 0.22, 0.16, 0.12, 0.09, 0.07, 0.05];
/** The last `n` turns in view, one up and one down, as large as they can be and still be `n`; the first of them on `side` when it matters. */
export function lastTurns(env: KitEnv, t0: number, t1: number, n: number, side?: Turn['side']): Turn[] | null {
  const v = inView(env, t0, t1); if (!v) return null; for (const size of STEPS) { let z = zigzag(env.turns, size, v.a, v.b); if (side) while (z.length >= n && z[z.length - n]!.side !== side) z = z.slice(0, -1); if (z.length >= n) return z.slice(-n); } return null;
}
/** The last two highs and the last two lows in view, in the order the tools of two lines take them. */
export function twoAndTwo(env: KitEnv, t0: number, t1: number): Anchor[] | null {
  const v = inView(env, t0, t1), d = env.days; if (!v || !d) return null; for (const size of STEPS) { const z = zigzag(env.turns, size, v.a, v.b), h = z.filter(q => q.side === 'high').slice(-2), l = z.filter(q => q.side === 'low').slice(-2); if (h.length === 2 && l.length === 2) return [...h, ...l].map(q => anchorOf(d, q)); } return null;
}
/** The largest move in view between two neighbouring turns, the later one where two are alike. */
export function largestSwing(env: KitEnv, t0: number, t1: number): [Turn, Turn] | null {
  const v = inView(env, t0, t1); if (!v) return null;
  for (const size of STEPS) { const z = zigzag(env.turns, size, v.a, v.b); if (z.length < 2) continue; let best: [Turn, Turn] = [z[0]!, z[1]!], most = 0; for (let i = 1; i < z.length; i++) { const g = Math.abs(Math.log(z[i]!.p / z[i - 1]!.p)); if (g >= most * 0.9) { best = [z[i - 1]!, z[i]!]; most = Math.max(most, g); } } return best; } return null;
}

export function placeFor(tool: Pick<Tool, 'auto' | 'points'>, env: KitEnv, t0: number, t1: number): Anchor[] | null {
  const how = tool.auto, d = env.days; if (!how || !d) return null; if (typeof how === 'function') return how(env, t0, t1); const v = inView(env, t0, t1); if (!v) return null;
  if (how === 'range') { const n = Math.max(20, Math.round((v.b - v.a) * 0.4)), a = Math.max(v.a, v.b - n); return [{ t: when(d, a), p: d.c[a]! }, { t: when(d, v.b), p: d.c[v.b]! }]; }
  if (how === 'swing') return largestSwing(env, t0, t1)?.map(q => anchorOf(d, q)) ?? null;
  if (how === 'point') { let best: Turn | null = null; for (const q of env.turns) if (q.day >= v.a && q.day <= v.b && q.day < v.b - 3 && (!best || q.size > best.size)) best = q; return best ? [anchorOf(d, best)] : null; }
  return lastTurns(env, t0, t1, least(tool as Tool))?.map(q => anchorOf(d, q)) ?? null;
}
