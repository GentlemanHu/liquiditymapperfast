import { t, tn } from '../i18n.ts';
import { textOn, type Palette } from '../theme.ts';
import { niceStep } from '../view.ts';
import { DAY, type Days } from './candles.ts';
import type { Turn } from './turns.ts';
import { priceTicks } from './scale.ts';
import { heatInks } from './together-map.ts';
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

/** A reading on the ruler: where it stands, its year, and how many rows out the year is written (none where there is no room for it). */
export interface TagPlace { readonly tag: Tag; readonly x: number; readonly year: string; readonly row: number | null }
export interface RulerLabel { readonly v: number; readonly x: number; readonly text: string }
/**
 * The picture's plan: the indicator's own scale from left to right, with round numbers along it, the lines its author drew and today's reading, and
 * on it the readings of the great highs and lows. A number stands only where nothing more telling does: today's reading first, then the author's lines.
 */
export interface Ruler { readonly numbers: readonly RulerLabel[]; readonly marks: readonly RulerLabel[]; readonly now: RulerLabel | null; readonly tags: readonly TagPlace[] }
export function rulerOf(tags: readonly Tag[], from: number, now: number, marks: readonly number[], w: number, log: boolean, wide: (text: string) => number, say: (v: number) => string): Ruler | null {
  const on = (v: number): boolean => Number.isFinite(v) && (!log || v > 0), f = (v: number): number => log ? Math.log(v) : v, own = tags.filter(q => on(q.v)), seen = [...own.map(q => q.v), ...(on(now) ? [now] : [])]; if (!own.length || !(w > 60)) return null;
  // The author's lines belong on it unless one lies so far out that it would push all the readings together.
  let lo = Math.min(...seen.map(f)), hi = Math.max(...seen.map(f)); const span = hi - lo || Math.abs(hi) || 1; const lines = marks.filter(m => on(m) && f(m) > lo - span * 0.4 && f(m) < hi + span * 0.4); for (const m of lines) { lo = Math.min(lo, f(m)); hi = Math.max(hi, f(m)); } if (!(hi > lo)) { lo -= span / 2; hi += span / 2; }
  const room = 26, x = (v: number): number => room + (f(v) - lo) / (hi - lo) * (w - 2 * room), taken: [number, number][] = [];
  const put = (v: number, text: string): RulerLabel | null => { const half = wide(text) / 2 + 3, at = x(v), mid = Math.max(half, Math.min(w - half, at)); if (Math.abs(mid - at) > half || taken.some(([a, b]) => mid - half < b && mid + half > a)) return null; taken.push([mid - half, mid + half]); return { v, x: at, text }; };
  const today = on(now) ? put(now, t('now {v}', { v: say(now) })) : null, drawn = lines.map(v => put(v, say(v)) ?? { v, x: x(v), text: '' }), step = niceStep(hi - lo, Math.max(3, Math.round(w / 74)));
  const round = log ? priceTicks(Math.exp(lo), Math.exp(hi), w - 2 * room, 'log', 44) : Array.from({ length: 60 }, (_, k) => Number(((Math.ceil(lo / step) + k) * step).toPrecision(10))).filter(v => v <= hi);
  const places: TagPlace[] = []; for (const side of ['high', 'low'] as const) { const rows: number[] = []; for (const tag of own.filter(q => q.side === side).sort((a, b) => a.v - b.v)) { const at = x(tag.v); let row = 0; while (rows[row] !== undefined && at - rows[row]! < 17) row++; if (row < 2) rows[row] = at; places.push({ tag, x: at, year: `’${String(new Date(from + tag.day * DAY).getUTCFullYear()).slice(2)}`, row: row < 2 ? row : null }); } }
  return { now: today, marks: drawn, numbers: round.filter((v, i) => !drawn.some(m => m.v === v) && (!i || say(v) !== say(round[i - 1]!))).map(v => put(v, say(v))).filter(q => q !== null), tags: places };
}

/** How tall the picture is, and where in it the ruler runs (px). */
export const RULER_H = 124, BAND: readonly [number, number] = [54, 70];
/** The reading under the pointer: on its own side of the ruler, the nearest one within a finger's reach. */
export const tagAt = (r: Ruler, x: number, y: number, reach = 12): TagPlace | null => { const side = y < (BAND[0] + BAND[1]) / 2 ? 'high' : 'low'; let best: TagPlace | null = null; for (const q of r.tags) if (q.tag.side === side && Math.abs(q.x - x) <= reach && (!best || Math.abs(q.x - x) < Math.abs(best.x - x))) best = q; return best; };

/** A turn's mark: its point on `y`, over it for a high and under it for a low; hollow where the rule was not yet published. */
export function paintTurn(g: CanvasRenderingContext2D, x: number, y: number, side: Turn['side'], known: boolean, ink: string, p: Palette, size = 5): void {
  const out = side === 'high' ? -1 : 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x - size, y + out * size * 1.5); g.lineTo(x + size, y + out * size * 1.5); g.closePath(); g.fillStyle = known ? ink : p.panel; g.strokeStyle = ink; g.lineWidth = 1.3; g.lineJoin = 'round'; g.fill(); g.stroke();
}
/** The picture: what it read on the great highs stands on the ruler, what it read on the great lows hangs from it. `ink` is the indicator's own colour, for today. */
export function paintRuler(canvas: HTMLCanvasElement, r: Ruler, since: number, ink: string, p: Palette, lit: number | null): void {
  const box = canvas.getBoundingClientRect(), ratio = pixelRatio(), w = box.width, h = box.height; canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
  const g = canvas.getContext('2d')!, inks = heatInks(p), [top, foot] = BAND, mid = (top + foot) / 2, face = 'ui-sans-serif, system-ui, sans-serif'; g.scale(ratio, ratio); g.clearRect(0, 0, w, h); g.textBaseline = 'middle';
  // The two rows by name, each with its mark; what a hollow mark means, where there is one.
  g.font = `600 11px ${face}`; for (const [side, y, text] of [['high', 7, t('On the great highs')], ['low', h - 7, t('On the great lows')]] as const) { paintTurn(g, 7, y + (side === 'high' ? 4 : -4), side, true, side === 'high' ? inks.high : inks.low, p, 4.5); g.fillStyle = p.text; g.textAlign = 'left'; g.fillText(text, 17, y); }
  if (r.tags.some(q => q.tag.day < since)) { g.font = `11px ${face}`; g.fillStyle = p.muted; g.textAlign = 'right'; const text = t('hollow: before its rule was published'); g.fillText(text, w - 2, h - 7); }
  g.fillStyle = p.panel; g.fillRect(0, top, w, foot - top); g.fillStyle = p.muted; g.globalAlpha = 0.12; g.fillRect(0, top, w, foot - top); g.globalAlpha = 1; g.strokeStyle = p.line; g.lineWidth = 1; g.beginPath(); for (const y of [top + 0.5, foot - 0.5]) { g.moveTo(0, y); g.lineTo(w, y); } g.stroke();
  g.textAlign = 'center'; g.font = `10px ${face}`; g.fillStyle = p.muted; for (const q of r.numbers) { g.fillRect(Math.round(q.x), top, 1, 3); g.fillRect(Math.round(q.x), foot - 3, 1, 3); g.fillText(q.text, q.x, mid + 0.5); }
  for (const q of r.marks) { g.strokeStyle = p.muted; g.globalAlpha = 0.7; g.setLineDash([3, 3]); g.beginPath(); for (const [a, b] of [[17, top], [foot, h - 17]] as const) { g.moveTo(Math.round(q.x) + 0.5, a); g.lineTo(Math.round(q.x) + 0.5, b); } g.stroke(); g.setLineDash([]); g.globalAlpha = 1; g.font = `600 10px ${face}`; g.fillStyle = p.text; if (q.text) g.fillText(q.text, q.x, mid + 0.5); }
  if (r.now) {
    const { x, text } = r.now; g.font = `600 10px ${face}`; const half = g.measureText(text).width / 2 + 5, at = Math.max(half, Math.min(w - half, x)); g.strokeStyle = ink; g.lineWidth = 2; g.beginPath(); g.moveTo(x, 17); g.lineTo(x, h - 17); g.stroke();
    g.fillStyle = ink; g.beginPath(); g.roundRect(at - half, top, 2 * half, foot - top, 3); g.fill(); g.fillStyle = textOn(ink, 1, p); g.fillText(text, at, mid + 0.5);
  }
  for (const q of r.tags) {
    const up = q.tag.side === 'high', own = up ? inks.high : inks.low, on = q.tag.day === lit, tip = up ? top - 1 : foot + 1; if (on) { g.fillStyle = own; g.globalAlpha = 0.25; g.beginPath(); g.arc(q.x, tip + (up ? -5 : 5), 10, 0, 2 * Math.PI); g.fill(); g.globalAlpha = 1; }
    paintTurn(g, q.x, tip, q.tag.side, q.tag.day >= since, own, p); if (q.row === null) continue; g.font = `${on ? '600 ' : ''}10px ${face}`; g.fillStyle = on ? p.text : p.muted; g.strokeStyle = p.panel; g.lineWidth = 3; const at = tip + (up ? -1 : 1) * (15 + q.row * 12); g.strokeText(q.year, q.x, at); g.fillText(q.year, q.x, at);
  }
}
