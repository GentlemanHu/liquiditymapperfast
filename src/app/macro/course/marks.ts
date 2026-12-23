import { t } from '../../i18n.ts';
import type { Palette } from '../../theme.ts';
import { LOSS, PROFIT } from '../scale.ts';
import type { Coin, Truth } from './truth.ts';
import type { Mark, Tone } from './types.ts';

/**
 * What a scene of the course draws on the chart: lines, rings, coins with their stickers, a hundred coins where they last moved, a strip of the coins at a
 * loss. Each is drawn anew with every picture, so it stays on its day and price while the window moves. Words keep clear of one another and of the price:
 * each looks for the place beside its point where it covers least, and keeps it.
 */
export interface Box { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number; /** A line: words may stand on it where all other places are worse. */ readonly thin?: boolean }
export interface Room {
  readonly g: CanvasRenderingContext2D; readonly p: Palette; readonly T: Truth;
  /** The plot, and whether it is a phone's. */
  readonly w: number; readonly h: number; readonly narrow: boolean;
  x(day: number): number; y(price: number): number;
  /** Where the price's part of the plot ends: at the top of a strip under it, or at the plot's foot. The price axis: where it begins, and how wide it is. */
  readonly foot: number; readonly axisX: number; readonly axisW: number;
  /** The last day on the chart: it moves on while a stretch is uncovered. */
  readonly last: number;
  /** The words there are already, and which place each has, so that none jumps while the chart moves. */
  readonly taken: Box[]; readonly sides: Map<string, number>; readonly moving: boolean;
  /** Where the price runs, in every column of px. */
  readonly run: Run;
}
/** How high and how low a line reaches in each column of px. */
export interface Run { readonly top: Float32Array; readonly foot: Float32Array }
export function runOf(w: number, n: number, at: (i: number) => readonly [number, number]): Run {
  const run: Run = { top: new Float32Array(Math.max(0, Math.ceil(w)) + 1).fill(Infinity), foot: new Float32Array(Math.max(0, Math.ceil(w)) + 1).fill(-Infinity) }; let [x0, y0] = n ? at(0) : [0, 0];
  for (let i = 1; i < n; i++) {
    const [x1, y1] = at(i); if (x1 >= 0 && x0 <= w) for (let c = Math.max(0, Math.floor(x0)); c <= Math.min(w, x1); c++) { const a = y0 + (y1 - y0) * clamp((c - x0) / (x1 - x0 || 1), 0, 1), b = y0 + (y1 - y0) * clamp((c + 1 - x0) / (x1 - x0 || 1), 0, 1); run.top[c] = Math.min(run.top[c]!, a, b); run.foot[c] = Math.max(run.foot[c]!, a, b); }
    x0 = x1; y0 = y1;
  } return run;
}
type Of<K extends Mark['k']> = Extract<Mark, { k: K }>;

const BOLD = '600 12px ui-sans-serif, system-ui, sans-serif', SMALL = '600 11px ui-sans-serif, system-ui, sans-serif', PLATE = 22, ROW = 16;
/** The share of the plot a strip under the price takes, with its caption. */
export const STRIP = 0.27;
/** What a tone is written in, and what it is filled with. The person's own things and what is asked about wear the colour of the page's controls. */
export const ink = (p: Palette, tone: Tone = 'plain'): string => tone === 'loss' ? (p.dark ? '#c084fc' : '#7e22ce') : tone === 'profit' ? (p.dark ? '#2dd4bf' : '#0f766e') : tone === 'accent' ? p.ui : p.text;
export const fill = (p: Palette, tone: Tone = 'plain'): string => tone === 'loss' ? LOSS : tone === 'profit' ? PROFIT : tone === 'accent' ? p.ui : p.text;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export type Side = 'up' | 'down' | 'right' | 'left';
/** Words on a plate beside a point (or beside the first of several that will do), on the side where they cover least of other words and of the price; further away where no side is free, and then with a line to their point (`tie`). `rings`: how far out they may go. */
export function words(r: Room, text: string, x: number | readonly (number | Spot)[], y: number, o: { readonly tone?: Tone | undefined; readonly off?: number; readonly sides?: readonly Side[]; readonly key?: string; readonly tie?: boolean; readonly rings?: number } = {}): Box {
  const { g } = r, off = o.off ?? 12, sides = o.sides ?? ['up', 'down', 'right', 'left'], key = o.key ?? text; g.save(); g.font = BOLD; const rows = wrapped(g, text, r.w - 24), w = Math.ceil(Math.max(...rows.map(q => g.measureText(q).width))) + 14, h = PLATE + ROW * (rows.length - 1);
  const places: readonly Spot[] = typeof x === 'number' ? [{ x, y }] : x.map(q => typeof q === 'number' ? { x: q, y } : q), each = sides.length * places.length, most = each * (o.rings ?? 5);
  const spot = (i: number): Box => {
    const side = sides[i % sides.length]!, { x, y } = places[Math.floor(i % each / sides.length)]!, far = off + Math.floor(i / each) * (h + 3), up = side === 'up' || side === 'down';
    const x0 = clamp(up ? x - w / 2 : side === 'right' ? x + far : x - far - w, 3, Math.max(3, r.w - w - 3)), y0 = clamp(up ? (side === 'up' ? y - far - h : y + far) : y - h / 2, 3, Math.max(3, r.h - h - 3)); return { x0, y0, x1: x0 + w, y1: y0 + h };
  };
  const over = (b: Box): number => r.taken.reduce((sum, q) => sum + Math.max(0, Math.min(b.x1, q.x1) - Math.max(b.x0, q.x0)) * Math.max(0, Math.min(b.y1, q.y1) - Math.max(b.y0, q.y0)) * (q.thin ? 0.5 : 4), 0);
  // Another word is never covered while there is any other way; then the price; and of the places that are left the nearest one, in the order of the sides.
  const cost = (i: number): number => { const b = spot(i); let run = 0; for (let c = Math.max(0, Math.floor(b.x0)); c <= Math.min(r.w, b.x1); c++) { const tall = Math.min(r.run.foot[c]!, b.y1) - Math.max(r.run.top[c]!, b.y0); if (tall >= -2) run += 1 + 0.5 * Math.max(0, tall); } return over(b) + run + 45 * Math.floor(i / each) + 20 * Math.floor(i % each / sides.length) + 14 * (i % sides.length); };
  const was = r.sides.get(key); let best = was ?? 0; if (was === undefined || !r.moving) { let least = was === undefined ? Infinity : cost(was) - 30; for (let i = 0; i < most; i++) { const k = cost(i); if (k < least) { best = i; least = k; } } r.sides.set(key, best); } const b = spot(best); r.taken.push({ x0: b.x0 - 2, y0: b.y0 - 2, x1: b.x1 + 2, y1: b.y1 + 2 });
  if (o.tie && best >= each) { const from = places[Math.floor(best % each / sides.length)]!, to = { x: clamp(from.x, b.x0 + 4, b.x1 - 4), y: clamp(from.y, b.y0, b.y1) }, long = Math.hypot(to.x - from.x, to.y - from.y); if (long > 12) { const whole = g.globalAlpha; g.globalAlpha = whole * 0.7; g.strokeStyle = ink(r.p, o.tone); g.lineWidth = 1; g.beginPath(); g.moveTo(from.x + (to.x - from.x) * 8 / long, from.y + (to.y - from.y) * 8 / long); g.lineTo(to.x, to.y); g.stroke(); g.globalAlpha = whole; } }
  plate(r, b, rows, o.tone); g.restore(); return b;
}
/** Words that are longer than the plot is wide, in several rows. */
function wrapped(g: CanvasRenderingContext2D, text: string, most: number): string[] { if (g.measureText(text).width <= most) return [text]; const rows: string[] = []; for (const word of text.split(' ')) { const last = rows[rows.length - 1]; if (last !== undefined && g.measureText(`${last} ${word}`).width <= most) rows[rows.length - 1] = `${last} ${word}`; else rows.push(word); } return rows; }
function plate(r: Room, b: Box, rows: readonly string[], tone?: Tone): void {
  const { g, p } = r, x = Math.round(b.x0) + 0.5, y = Math.round(b.y0) + 0.5, whole = g.globalAlpha; g.font = BOLD;
  g.globalAlpha = whole * 0.95; g.fillStyle = p.panel; g.beginPath(); g.roundRect(x, y, b.x1 - b.x0, b.y1 - b.y0, 4); g.fill(); g.globalAlpha = whole; g.lineWidth = tone && tone !== 'plain' ? 1.5 : 1; g.strokeStyle = tone && tone !== 'plain' ? ink(p, tone) : p.line; g.stroke();
  g.fillStyle = p.text; g.textAlign = 'left'; g.textBaseline = 'middle'; rows.forEach((q, i) => g.fillText(q, x + 6.5, y + PLATE / 2 + ROW * i + 0.5));
}
/** Words without a plate, in a halo of the page's ground. */
export function caption(r: Pick<Room, 'g' | 'p'>, text: string, x: number, y: number, o: { readonly tone?: Tone | undefined; readonly align?: CanvasTextAlign; readonly muted?: boolean } = {}): void {
  const { g, p } = r; g.save(); g.font = SMALL; g.textAlign = o.align ?? 'left'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = p.bg; g.strokeText(text, x, y); g.fillStyle = o.muted ? p.muted : ink(p, o.tone); g.fillText(text, x, y); g.restore();
}
/** A ring on the price line. */
export function ring(r: Room, x: number, y: number, tone: Tone = 'plain', size = 5.5): void { const { g, p } = r; g.beginPath(); g.arc(x, y, size, 0, 2 * Math.PI); g.fillStyle = p.bg; g.fill(); g.lineWidth = 2.4; g.strokeStyle = ink(p, tone); g.stroke(); }
/** A coin: a disc in its colour, with a rim so that two that touch are two. */
export function disc(g: CanvasRenderingContext2D, p: Palette, x: number, y: number, size: number, loss: boolean): void { g.beginPath(); g.arc(x, y, size, 0, 2 * Math.PI); g.fillStyle = loss ? LOSS : PROFIT; g.fill(); g.lineWidth = 1; g.strokeStyle = p.bg; g.stroke(); }

// ---- under the price line ----------------------------------------------------------------------------------------------------------

/** What lies behind the price: stretches of days and bands of prices. `k`: how far it has come, 0 to 1. */
export function behind(r: Room, m: Mark, k: number): void {
  const { g, p } = r; if (k <= 0) return; g.save(); g.globalAlpha = k;
  if (m.k === 'days') { const x0 = r.x(m.from - 0.5), x1 = Math.max(x0 + 2, r.x(m.to + 0.5)); g.globalAlpha = k * (m.tone === 'plain' || !m.tone ? 0.1 : p.dark ? 0.26 : 0.16); g.fillStyle = fill(p, m.tone); g.fillRect(x0, 0, x1 - x0, r.h); }
  if (m.k === 'band') { const [x0, x1, y0, y1] = bandBox(r, m); g.globalAlpha = k * (m.tone === 'plain' || !m.tone ? 0.13 : p.dark ? 0.3 : 0.2); g.fillStyle = fill(p, m.tone); g.fillRect(x0, y0, x1 - x0, y1 - y0); }
  g.restore();
}
const bandBox = (r: Room, m: Of<'band'>): [number, number, number, number] => { const x0 = m.from === undefined ? 0 : r.x(m.from), x1 = m.to === undefined ? r.w : Math.max(x0 + 3, r.x(m.to)), y0 = r.y(m.hi); return [x0, x1, y0, Math.max(y0 + 2, r.y(m.lo))]; };

// ---- over it -----------------------------------------------------------------------------------------------------------------------

/** The ground a mark needs for itself once it stands: known before any words get their place, so that none is written where a later mark will lie. */
export function ground(r: Room, m: Mark): Box | null {
  const { T } = r, about = (x: number, y: number, by: number): Box => ({ x0: x - by, y0: y - by, x1: x + by, y1: y + by });
  switch (m.k) {
    case 'line': { const y = r.y(m.price); return { x0: 0, y0: y - 1.5, x1: r.w, y1: y + 1.5, thin: true }; }
    case 'flag': return m.day > r.last ? null : about(r.x(m.day), r.y(T.close(m.day)), 7);
    case 'coin': return about(r.x(m.day), r.y(T.close(m.day)), r.narrow ? 7 : 8.5);
    case 'drop': { const x = r.x(m.day), a = r.y(m.from), b = r.y(m.to); return { x0: x - 7, y0: Math.min(a, b) - 1, x1: x + 7, y1: Math.max(a, b) + 1 }; }
    default: return null;
  }
}

export function over(r: Room, m: Mark, k: number): void {
  if (k <= 0) return; const { g, p, T } = r; g.save(); g.globalAlpha = k;
  switch (m.k) {
    case 'line': {
      const y = Math.round(r.y(m.price)) + 0.5; if (y < -20 || y > r.h + 20) break; g.strokeStyle = ink(p, m.tone); g.lineWidth = m.dashed ? 1.4 : 1.8; if (m.dashed) g.setLineDash([5, 4]); g.beginPath(); g.moveTo(0, y); g.lineTo(r.w * Math.min(1, k * 1.2), y); g.stroke(); g.setLineDash([]);
      if (m.words) words(r, m.words, [8, r.w * 0.3, r.w * 0.52, r.w * 0.74, r.w - 8], y, { tone: m.tone, off: 4, sides: ['up', 'down'], key: `line ${m.words}`, rings: 1 }); break;
    }
    case 'flag': {
      if (m.day > r.last) break; const x = r.x(m.day), y = r.y(T.close(m.day)); if (x < -4 || x > r.w + 4) break;
      ring(r, x, y, m.tone); if (m.words) words(r, m.words, x, y, { tone: m.tone, sides: m.under ? ['down', 'up', 'right', 'left'] : ['up', 'down', 'right', 'left'], key: `flag ${m.day}`, tie: true }); break;
    }
    case 'coin': {
      const x = r.x(m.day), y = r.y(T.close(m.day)), size = r.narrow ? 7 : 8.5; disc(g, p, x, y, size * Math.min(1, 0.4 + 0.6 * k), !!m.loss);
      if (m.words) words(r, m.words, x, y, { tone: m.loss ? 'loss' : 'profit', off: 13, key: `coin ${m.day}`, tie: true }); break;
    }
    case 'band': {
      const [x0, x1, y0, y1] = bandBox(r, m); g.strokeStyle = ink(p, m.tone); g.globalAlpha = k * 0.9; g.lineWidth = 1.4; g.beginPath(); for (const y of [y0, y1]) { g.moveTo(x0, Math.round(y) + 0.5); g.lineTo(x1, Math.round(y) + 0.5); } g.stroke(); g.globalAlpha = k;
      // Inside a tall band near its upper edge, inside a lower one in its middle, over one that has no room for them.
      const mid = (x0 + x1) / 2, tall = y1 - y0; if (m.words) words(r, m.words, tall > 60 ? [mid, x0 + (x1 - x0) * 0.25, x0 + (x1 - x0) * 0.75] : mid, tall > 60 ? Math.max(0, y0) : (y0 + y1) / 2, { tone: m.tone, off: tall > 60 ? 6 : tall > 30 ? -PLATE / 2 : tall / 2 + 4, sides: tall > 60 ? ['down'] : ['up', 'down'], key: `band ${m.words}` }); break;
    }
    case 'days': if (m.words) words(r, m.words, (Math.max(0, r.x(m.from)) + Math.min(r.w, r.x(m.to))) / 2, 6, { tone: m.tone, off: 2, sides: ['down'], key: `days ${m.from}` }); break;
    case 'paint': painted(r, m); break;
    case 'drop': {
      const x = r.x(m.day), y0 = r.y(m.from), y1 = y0 + (r.y(m.to) - y0) * k, way = Math.sign(y1 - y0) || 1; g.strokeStyle = p.bg; g.lineCap = 'round';
      for (const [width, color] of [[5.5, p.bg], [2.2, ink(p, m.tone)]] as const) { g.lineWidth = width; g.strokeStyle = color; g.beginPath(); g.moveTo(x - 7, y0); g.lineTo(x + 7, y0); g.moveTo(x, y0); g.lineTo(x, y1); g.moveTo(x - 5, y1 - way * 7); g.lineTo(x, y1); g.lineTo(x + 5, y1 - way * 7); g.stroke(); }
      if (m.words) words(r, m.words, x, (y0 + r.y(m.to)) / 2, { tone: m.tone, sides: ['right', 'left', 'up', 'down'], key: `drop ${m.day}`, tie: true }); break;
    }
    case 'bars': bars(r, m, k); break;
    case 'strip': strip(r, m); break;
    case 'stickers': stickers(r, m, k); break;
    // In a corner that is free: over the price, or under it.
    case 'note': words(r, m.words, [{ x: 8, y: 8 }, { x: r.w - 8, y: r.foot - 8 }, { x: r.w - 8, y: 8 }], 0, { off: 0, sides: ['down', 'up'], key: 'note', rings: 1 }); break;
    case 'hundred': case 'lamps': break;
  }
  g.restore();
}

/** The price line once more, in a colour on the days that answer. */
function painted(r: Room, m: Of<'paint'>): void {
  const { g, p, T } = r, from = Math.max(0, Math.floor(dayAt(r, 0))), to = Math.min(r.last, Math.ceil(dayAt(r, r.w))); g.lineWidth = 4; g.lineJoin = 'round'; g.lineCap = 'round'; g.beginPath(); g.rect(0, 0, r.w, r.h); g.clip();
  for (let i = from; i <= to; i++) {
    const tone = m.tone(i); if (!tone) continue; g.strokeStyle = ink(p, tone); g.beginPath(); g.moveTo(r.x(i - 0.5), (r.y(T.close(Math.max(0, i - 1))) + r.y(T.close(i))) / 2); g.lineTo(r.x(i), r.y(T.close(i)));
    while (i < to && m.tone(i + 1) === tone) { i++; g.lineTo(r.x(i), r.y(T.close(i))); } g.lineTo(r.x(i + 0.25), r.y(T.close(i))); g.stroke();
  }
}
const dayAt = (r: Room, x: number): number => { const a = r.x(0), b = r.x(1000); return (x - a) / (b - a) * 1000; };

/** The ground of what stands under the price: its own floor, its caption, and the plot's part it takes. */
const floorOf = (r: Room): { edge: number; top: number; foot: number } => { const edge = Math.round(r.h * (1 - STRIP)); return { edge, top: edge + 22, foot: r.h - 1 }; };
function floor(r: Room, text: string | undefined, tone?: Tone): { top: number; foot: number } {
  const { g, p } = r, { edge: top, foot } = floorOf(r); g.save(); g.globalAlpha *= 0.94; g.fillStyle = p.panel; g.fillRect(0, top, r.w, r.h - top); g.restore(); g.strokeStyle = p.line; g.lineWidth = 1; g.beginPath(); g.moveTo(0, top + 0.5); g.lineTo(r.w, top + 0.5); g.stroke();
  if (text) caption(r, text, 8, top + 11, { tone }); r.taken.push({ x0: 0, y0: top, x1: r.w, y1: r.h }); return floorOf(r);
}
type Low = Of<'strip' | 'bars'>;
const isLow = (m: Mark): m is Low => m.k === 'strip' || m.k === 'bars';
/** Where a number lies in what stands under the price, and the numbers written beside it: there is nothing down there without something to read it against. */
function scaleOf(r: Room, m: Low): { readonly y: (v: number) => number; readonly ticks: readonly (readonly [v: number, words: string])[] } {
  const { top, foot } = floorOf(r), y = (hi: number) => (v: number): number => foot - (foot - top) * v / hi; if (m.k === 'strip') return { y: y(100), ticks: [0, 50, 100].map(n => [n, String(n)]) };
  const most = Math.max(...m.of.map(q => q[1]), 1e-9); return { y: y(most), ticks: rounds(most).map(v => [v, m.says(v)]) };
}
/** Round numbers from nothing up towards the largest, three at most. */
function rounds(most: number): number[] { const ten = 10 ** Math.floor(Math.log10(most)), step = [0.5, 1, 2, 5].map(k => k * ten).find(v => most / v < 3)!; return [0, step, 2 * step].filter(v => v <= most); }
/** A hairline at each number of the scale. */
function rules(r: Room, of: ReturnType<typeof scaleOf>): void { const { g, p } = r; g.save(); g.globalAlpha *= 0.7; g.strokeStyle = p.line; g.lineWidth = 1; g.beginPath(); for (const [v] of of.ticks) { const y = Math.round(of.y(v)) - 0.5; g.moveTo(0, y); g.lineTo(r.w, y); } g.stroke(); g.restore(); }
/** What stands under the price has nothing to do with dollars, so the price axis ends where it begins, and the numbers of its own scale stand there. */
export function beside(r: Room, m: Mark, k: number): void {
  if (k <= 0 || !isLow(m)) return; const { g, p } = r, { edge } = floorOf(r), { y, ticks } = scaleOf(r, m); g.save(); g.globalAlpha = k; g.fillStyle = p.panel; g.fillRect(r.axisX + 1, edge, r.axisW - 1, r.h - edge); g.strokeStyle = p.line; g.lineWidth = 1; g.beginPath(); g.moveTo(r.axisX, edge + 0.5); g.lineTo(r.axisX + r.axisW, edge + 0.5); g.stroke();
  g.font = '11px ui-sans-serif, system-ui, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillStyle = p.muted; for (const [v, text] of ticks) g.fillText(text, r.axisX + 6, Math.min(r.h - 7, y(v))); g.restore();
}
function bars(r: Room, m: Of<'bars'>, k: number): void {
  const { g, p } = r, { foot } = floor(r, m.words, m.tone), scale = scaleOf(r, m), wide = Math.max(1.5, Math.min(26, (r.x(1) - r.x(0)) * 0.72)); rules(r, scale);
  for (const [day, value] of m.of) { const x = r.x(day), tall = (foot - scale.y(value)) * k; if (x < -wide || x > r.w + wide || day > r.last) continue; g.globalAlpha = k * (m.at === undefined || m.at === day ? 1 : 0.45); g.fillStyle = fill(p, m.tone); g.fillRect(x - wide / 2, foot - tall, wide, tall); }
}
/** The coins at a loss of a hundred, day by day, on a scale from none to all; the number a bell rings at as a line across it. */
function strip(r: Room, m: Of<'strip'>): void {
  const { g, p, T } = r, { top, foot } = floor(r, t('coins at a loss, out of 100'), 'loss'), scale = scaleOf(r, m), { y } = scale, from = Math.max(0, Math.floor(dayAt(r, 0))), to = Math.min(r.last, Math.ceil(dayAt(r, r.w))); rules(r, scale); g.save(); g.beginPath(); g.rect(0, top - 2, r.w, foot - top + 3); g.clip();
  const path = new Path2D(); let first = -1, end = -1; for (let i = from; i <= to; i++) { const n = T.seen[i]!; if (n < 0) continue; if (first < 0) { path.moveTo(r.x(i), y(n)); first = i; } else path.lineTo(r.x(i), y(n)); end = i; }
  if (first >= 0) { const area = new Path2D(path); area.lineTo(r.x(end), foot); area.lineTo(r.x(first), foot); area.closePath(); const whole = g.globalAlpha; g.globalAlpha = whole * 0.2; g.fillStyle = LOSS; g.fill(area); g.globalAlpha = whole; g.strokeStyle = ink(p, 'loss'); g.lineWidth = 1.5; g.lineJoin = 'round'; g.stroke(path); }
  g.restore();
  if (m.bell !== undefined) { const at = Math.round(y(m.bell)) + 0.5; g.strokeStyle = p.ui; g.lineWidth = 1.8; g.beginPath(); g.moveTo(0, at); g.lineTo(r.w, at); g.stroke(); caption(r, String(m.bell), r.w - 5, at - 8, { tone: 'accent', align: 'right' }); }
}
/** The coins by the price on their stickers, as bars from the chart's right edge: purple over the day's price, teal under it, a stretch of them picked out. */
function stickers(r: Room, m: Of<'stickers'>, k: number): void {
  const { g, p, T } = r, { cost } = T, at = cost.columnAt(T.time(m.day + 1)), price = T.close(m.day), room = Math.min(190, r.w * 0.26), all: { y0: number; y1: number; n: number; lo: number; hi: number }[] = [];
  // Each step of prices between its own two edges; where they are too thin to be seen, several are one bar.
  for (let i = 0; i < cost.rows; i++) {
    const lo = cost.price(i - 0.5), hi = cost.price(i + 0.5), y0 = r.y(hi), y1 = Math.min(r.foot, r.y(lo)), n = cost.coins(at, i), q = all[all.length - 1]; if (y0 >= r.foot || y1 <= 0) continue; if (q && q.y1 - q.y0 < 3) { q.y0 = y0; q.hi = hi; q.n += n; } else all.push({ y0, y1, n, lo, hi });
  }
  const most = Math.max(0, ...all.map(b => b.n)); if (!most) return;
  for (const b of all) { const on = m.lo === undefined || (b.hi > m.lo * 1.002 && b.lo < m.hi! * 0.998), wide = room * b.n / most * k; g.globalAlpha = k * (on ? 0.95 : 0.4); g.fillStyle = m.lo !== undefined && on ? p.ui : Math.sqrt(b.lo * b.hi) > price ? LOSS : PROFIT; g.fillRect(r.w - wide, b.y0 + 0.4, wide, Math.max(1, b.y1 - b.y0 - 0.8)); }
  g.globalAlpha = k; words(r, t('coins by their sticker price'), r.w - 6, 6, { off: 0, sides: ['down'], key: 'stickers' });
}

// ---- a hundred coins ---------------------------------------------------------------------------------------------------------------

export interface Spot { x: number; y: number }
/** Where a hundred coins lie: each on the price line on the day it last moved, pushed up or down until none covers another; those from before the window at its left edge. */
export function swarm(r: Pick<Room, 'w' | 'h' | 'x' | 'y'>, coins: readonly Coin[], size: number, foot: number): Spot[] {
  const put: Spot[] = [], step = 2 * size + 1, near = step * step * 0.98;
  for (const c of coins) {
    const x = clamp(c.day < 0 ? 0 : r.x(c.day), size + 3, r.w - size - 2), y0 = clamp(c.price > 0 ? r.y(c.price) : foot, size + 3, foot - size - 2); let y = y0;
    for (let i = 0; i < 120; i++) { const k = Math.ceil(i / 2) * (i % 2 ? -1 : 1); y = y0 + k * step * 0.5; if (y < size + 2 || y > foot - size - 1) continue; if (!put.some(q => (q.x - x) ** 2 + (q.y - y) ** 2 < near)) break; }
    put.push({ x, y });
  }
  return put;
}
