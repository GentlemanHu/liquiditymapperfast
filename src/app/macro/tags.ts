import { t, tn } from '../i18n.ts';
import type { Palette } from '../theme.ts';
import { DAY, type Days } from './candles.ts';
import type { Turn } from './turns.ts';
import { pixelRatio } from '../pixel-ratio.ts';

/**
 * What an indicator read on the days of the great highs and lows: the turns with a move to three times the price, or to a third of it, on both
 * sides. They are found with hindsight and say so; what they show is whether highs and lows read apart at all, and whether the highs read
 * lower from one to the next. Pure but for the painting; tests/macro-tags.test.mts.
 */
export const GREAT = Math.log(3);
export interface Tag { readonly day: number; readonly v: number; readonly side: Turn['side'] }

export function tagsOf(turns: readonly Turn[], read: ArrayLike<number>, n: number): Tag[] { return turns.filter(q => q.day < n && Number.isFinite(read[q.day]!)).map(q => ({ day: q.day, v: read[q.day]!, side: q.side })); }

export interface TagWords { readonly highs: readonly [number, number] | null; readonly lows: readonly [number, number] | null; /** Whether every high read above every low (1), every one under (-1), or they overlap (0). */ readonly apart: -1 | 0 | 1; /** How many of the last highs each read lower (or higher) than the one before: 0 where fewer than three did. */ readonly falling: number; readonly rising: number }
const spanOf = (v: readonly number[]): readonly [number, number] | null => v.length ? [Math.min(...v), Math.max(...v)] : null;
export function wordsOf(tags: readonly Tag[]): TagWords {
  const h = tags.filter(q => q.side === 'high').map(q => q.v), l = tags.filter(q => q.side === 'low').map(q => q.v), highs = spanOf(h), lows = spanOf(l), apart = !highs || !lows ? 0 : highs[0] > lows[1] ? 1 : highs[1] < lows[0] ? -1 : 0;
  const run = (better: (a: number, b: number) => boolean): number => { let k = 1; while (k < h.length && better(h[h.length - k]!, h[h.length - k - 1]!)) k++; return k >= 3 ? k : 0; }; return { highs, lows, apart, falling: run((a, b) => a < b), rising: run((a, b) => a > b) };
}

/** The sentence under the picture. */
export function tagsSaid(tags: readonly Tag[], now: number, say: (v: number) => string): string {
  const w = wordsOf(tags), h = tags.filter(q => q.side === 'high').length, l = tags.length - h, range = (r: readonly [number, number]): string => r[0] === r[1] ? say(r[0]) : `${say(r[0])} – ${say(r[1])}`, out: string[] = [];
  if (w.highs) out.push(tn(h, 'On {n} great high it read {range}.', 'On {n} great highs it read {range}.', { range: range(w.highs) })); if (w.lows) out.push(tn(l, 'On {n} great low {range}.', 'On {n} great lows {range}.', { range: range(w.lows) }));
  if (h > 1 && l > 1) out.push(w.apart ? t('The two never overlapped.') : t('The two overlap.'));
  if (w.falling) out.push(tn(w.falling, 'The last {n} high read lower than the one before.', 'Each of the last {n} highs read lower than the one before.')); else if (w.rising) out.push(tn(w.rising, 'The last {n} high read higher than the one before.', 'Each of the last {n} highs read higher than the one before.'));
  if (Number.isFinite(now)) out.push(t('Now {v}.', { v: say(now) })); return out.join(' ');
}

/** The picture: the readings along a line, highs above it and lows under it, each with its year; hollow where the rule was not yet published. */
export function paintTags(canvas: HTMLCanvasElement, tags: readonly Tag[], days: Days, now: number, since: number, log: boolean, p: Palette, say: (v: number) => string): void {
  const box = canvas.getBoundingClientRect(), ratio = pixelRatio(), w = box.width, h = box.height; if (w < 10) return; canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
  const g = canvas.getContext('2d')!; g.scale(ratio, ratio); g.clearRect(0, 0, w, h); const all = [...tags.map(q => q.v), ...(Number.isFinite(now) ? [now] : [])].filter(v => !log || v > 0); if (!all.length) return;
  const f = (v: number): number => log ? Math.log(v) : v, lo = Math.min(...all.map(f)), hi = Math.max(...all.map(f)), room = 26, x = (v: number): number => hi > lo ? room + (f(v) - lo) / (hi - lo) * (w - 2 * room) : w / 2, mid = Math.round(h / 2) + 0.5;
  g.font = '10px ui-sans-serif, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.strokeStyle = p.line; g.lineWidth = 1; g.beginPath(); g.moveTo(4, mid); g.lineTo(w - 4, mid); g.stroke();
  for (const side of ['high', 'low'] as const) {
    const up = side === 'high', own = tags.filter(q => q.side === side && (!log || q.v > 0)).map(q => ({ ...q, x: x(q.v) })).sort((a, b) => a.x - b.x), rows: number[] = [];
    for (const q of own) {
      const tip = mid + (up ? -5 : 5), foot = tip + (up ? -7 : 7); g.beginPath(); g.moveTo(q.x, tip); g.lineTo(q.x - 5, foot); g.lineTo(q.x + 5, foot); g.closePath(); const known = q.day >= since; g.strokeStyle = g.fillStyle = p.text; g.lineWidth = 1.2; if (known) g.fill(); else { g.fillStyle = p.bg; g.fill(); g.stroke(); }
      // The year over its mark; a mark's year goes a row further out where its neighbour's stands.
      const year = `’${String(new Date(days.from + q.day * DAY).getUTCFullYear()).slice(2)}`; let row = 0; while (rows[row] !== undefined && q.x - rows[row]! < 16) row++; if (row > 1) continue; rows[row] = q.x; g.fillStyle = p.muted; g.fillText(year, q.x, foot + (up ? -7 : 8) * (1 + row * 1.45));
    }
  }
  if (Number.isFinite(now) && (!log || now > 0)) { const at = x(now), text = t('now {v}', { v: say(now) }), wide = g.measureText(text).width / 2; g.strokeStyle = p.accent; g.lineWidth = 2; g.beginPath(); g.moveTo(at, 15); g.lineTo(at, h - 3); g.stroke(); g.fillStyle = p.accent; g.font = '600 10px ui-sans-serif, system-ui, sans-serif'; g.fillText(text, Math.max(wide + 2, Math.min(w - wide - 2, at)), 7); }
}
