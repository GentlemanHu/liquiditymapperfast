/**
 * The lines of an area, drawn (traces.ts says which and where; `Positions.paintOver` lays a light veil and lights the box's circles first). Thin
 * lines a path for each side and strength (`alphaOf`), so a box of thousands is a dozen strokes; each one's end a small cross in its side's colour
 * where it closed at a known price, a hollow dot where it was last seen (closed between checks hours apart, or no longer followed); the largest in
 * full over them, as one circle's line (`paintLifeRun`); and for those still open one ring at the price now, with how many of each side and their
 * size. It gives back where each line lies, for the pointer (`traceAt`, pure).
 */
import type { Palette } from '../theme.ts';
import type { Bounds } from '../view.ts';
import { placeOf } from './format.ts';
import { lifeRun, paintLifeRun, type Ringed } from './life-path.ts';
import { dotRadius } from './model.ts';
import { alphaOf, levelsOf, type Trace } from './traces.ts';

type Pt = readonly [number, number];
/** Where a line lies on the plot: its circle, its runs as polylines in px, and its end mark (null: none, an open one ends in the shared ring). */
export interface TraceGeom { tr: Trace; ring: Ringed; px: Pt[][]; end: Pt | null }
/** A piece of the words by the ring, and its tone. */
export interface Seg { text: string; tone: 'text' | 'buy' | 'sell' }

export interface TracesDraw { view: Bounds; pw: number; ph: number; palette: Palette; now: number; mark: number | null; added: string; open: readonly Seg[] | null }

const FONT = '600 11px ui-sans-serif, system-ui, sans-serif';

/** The circle a line runs from. */
export const ringOf = (tr: Trace, v: Bounds, pw: number, ph: number, p: Palette): Ringed => ({
  x: (tr.m.dots.t[tr.m.i]! - v.t0) / (v.t1 - v.t0) * pw, y: (v.p1 - placeOf(tr.m.dots, tr.m.i)) / (v.p1 - v.p0) * ph, r: dotRadius(tr.m.dots.usd[tr.m.i]!), ink: tr.side > 0 ? p.bid : p.ask,
});

export function paintTraces(ctx: CanvasRenderingContext2D, traces: readonly Trace[], full: ReadonlySet<Trace>, o: TracesDraw): TraceGeom[] {
  const { view: v, pw, ph, palette: p } = o, geoms: TraceGeom[] = [];
  const xOf = (t: number): number => (t - v.t0) / (v.t1 - v.t0) * pw, yOf = (price: number): number => (v.p1 - price) / (v.p1 - v.p0) * ph;
  const thin = traces.filter(tr => !full.has(tr));
  let lo = Infinity, hi = 0;
  for (const tr of thin) if (tr.value > 0) { lo = Math.min(lo, tr.value); hi = Math.max(hi, tr.value); }
  const lines = new Map<string, Path2D>(), crosses: [Path2D, Path2D] = [new Path2D(), new Path2D()], hollows: [Path2D, Path2D] = [new Path2D(), new Path2D()];
  for (const tr of thin) {
    const key = `${tr.side}|${alphaOf(tr.value, lo, hi)}`, path = lines.get(key) ?? new Path2D(), segs: Pt[][] = [];
    lines.set(key, path);
    for (const l of levelsOf(tr.path)) {
      const x0 = xOf(l.t0), x1 = xOf(l.t1), y = Math.round(yOf(l.p)) + 0.5;
      if (x1 < 0 || x0 > pw || y < -1 || y > ph + 1) continue;
      const a = Math.max(-1, x0), b = Math.min(pw + 1, x1);
      path.moveTo(a, y); path.lineTo(b, y); segs.push([[a, y], [b, y]]);
    }
    const last = tr.path.points[tr.path.points.length - 1]!, end: Pt = [xOf(last.t), yOf(last.p)], k = tr.side > 0 ? 0 : 1;
    if (tr.path.end === 'closed') { const [x, y] = end; crosses[k].moveTo(x - 3, y - 3); crosses[k].lineTo(x + 3, y + 3); crosses[k].moveTo(x + 3, y - 3); crosses[k].lineTo(x - 3, y + 3); }
    else if (tr.path.end === 'known') { const [x, y] = end; hollows[k].moveTo(x + 2.5, y); hollows[k].arc(x, y, 2.5, 0, Math.PI * 2); }
    geoms.push({ tr, ring: ringOf(tr, v, pw, ph, p), px: segs, end: tr.path.end === 'open' ? null : end });
  }
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();
  ctx.setLineDash([]); ctx.lineCap = 'butt'; ctx.lineWidth = 1;
  for (const [key, path] of lines) { const [side, alpha] = key.split('|'); ctx.strokeStyle = Number(side) > 0 ? p.bid : p.ask; ctx.globalAlpha = Number(alpha); ctx.stroke(path); }
  // The ends over every line: a halo of the ground, then the side's colour.
  ctx.lineCap = 'round';
  for (const k of [0, 1] as const) {
    const ink = k === 0 ? p.bid : p.ask;
    ctx.globalAlpha = 0.8; ctx.strokeStyle = p.bg; ctx.lineWidth = 3.2; ctx.stroke(crosses[k]); ctx.stroke(hollows[k]);
    ctx.globalAlpha = 0.95; ctx.strokeStyle = ink; ctx.lineWidth = 1.4; ctx.stroke(crosses[k]);
    ctx.fillStyle = p.bg; ctx.fill(hollows[k]); ctx.lineWidth = 1.2; ctx.stroke(hollows[k]);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  // The largest in full, the smaller first so the largest lies on top.
  for (const tr of [...full].sort((a, b) => a.value - b.value)) {
    const ring = ringOf(tr, v, pw, ph, p), run = lifeRun(tr.path, ring, xOf, yOf, pw, ph), end = run.px[run.px.length - 1];
    paintLifeRun(ctx, ring, run, 1, pw, ph, p, o.added);
    geoms.push({ tr, ring, px: [run.px], end: end && tr.path.end !== 'open' ? end : null });
  }
  if (o.open && o.mark !== null) paintOpen(ctx, o.open, xOf(o.now), yOf(o.mark), pw, ph, p);
  return geoms;
}

/** One ring at the price now for every line still open, and by it how many of each side and their size: left of it, over it where there is room. */
function paintOpen(ctx: CanvasRenderingContext2D, words: readonly Seg[], x0: number, y0: number, pw: number, ph: number, p: Palette): void {
  if (x0 < 0) return;
  const x = Math.min(x0, pw - 8), y = Math.min(ph - 8, Math.max(8, y0));
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();
  ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2);
  ctx.strokeStyle = p.bg; ctx.lineWidth = 5; ctx.globalAlpha = 0.85; ctx.stroke();
  ctx.globalAlpha = 1; ctx.strokeStyle = p.text; ctx.lineWidth = 2; ctx.stroke();
  ctx.font = FONT; ctx.textBaseline = 'middle';
  const widths = words.map(s => ctx.measureText(s.text).width), w = widths.reduce((a, b) => a + b, 0) + 12, h = 18;
  const bx = Math.max(2, x - 12 - w), by = y - 14 - h >= 2 ? y - 14 - h : Math.min(ph - h - 2, y + 14);
  ctx.globalAlpha = 0.9; ctx.fillStyle = p.bg; ctx.fillRect(bx, by, w, h);
  ctx.globalAlpha = 0.55; ctx.strokeStyle = p.text; ctx.lineWidth = 1; ctx.strokeRect(Math.round(bx) + 0.5, Math.round(by) + 0.5, Math.round(w) - 1, h - 1);
  ctx.globalAlpha = 1; ctx.textAlign = 'left';
  let at = bx + 6;
  words.forEach((s, k) => { ctx.fillStyle = s.tone === 'buy' ? p.bid : s.tone === 'sell' ? p.ask : p.text; ctx.fillText(s.text, at, by + h / 2 + 0.5); at += widths[k]!; });
  ctx.restore();
}

/** The line under (`x`, `y`) within `slack` px, the nearest (the larger where two are as near), or null. */
export function traceAt(geoms: readonly TraceGeom[], x: number, y: number, slack = 4): TraceGeom | null {
  let best: TraceGeom | null = null, near = slack;
  const segment = (a: Pt, b: Pt): number => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, k = l ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0;
    return Math.hypot(x - (a[0] + k * dx), y - (a[1] + k * dy));
  };
  for (const g of geoms) {
    let d = g.end ? Math.hypot(x - g.end[0], y - g.end[1]) - 2 : Infinity;
    for (const line of g.px) for (let k = 1; k < line.length; k++) d = Math.min(d, segment(line[k - 1]!, line[k]!));
    if (d < near || (d === near && best !== null && g.tr.value > best.tr.value)) { best = g; near = d; }
  }
  return best;
}
