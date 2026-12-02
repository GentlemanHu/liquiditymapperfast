/**
 * The +PnL positions on the map: a dot per position still open at its day's end (today: at the latest snapshot), at its opening time and
 * average entry price, its area in proportion to its value (a square-root scale whose full size is the largest in view, never under `R_MIN`),
 * longs in the buy colour and shorts in the sell colour (new longs buy, new shorts sell), translucent, drawn first on the map's overlay so the
 * candles and everything else stay crisp in front.
 *
 * A week holds some 40,000 dots, and the map is drawn several times a second, following the market every frame while live. So:
 * - the dots are culled to the view and merged where they overlap (`mergeDots`, cells of 1 to 3 px as the columns of moments close up);
 * - drawn in batches by colour: one path a batch, filled and ringed once (side, size class, and how many positions a merged dot holds, which
 *   sets its strength, so a dense cloud still reads denser), not a draw a dot (9,000 separate draws took 50 to 80 ms in Chrome, 2026-12-02);
 * - into a picture of the plot with a margin round it, which is placed again, moved, while the scales stay the same and the view has not moved
 *   past half its margin: following the market costs one image a frame, a zoom draws it again.
 *
 * A block chosen in the pane (hovered or pinned) lights its own dots over the rest, dimmed, with its time faintly across the plot.
 */
import type { Bounds } from '../view.ts';
import type { Palette } from '../theme.ts';
import type { PositionsDots } from './format.ts';
import { cellFor, largestInPlot, mergeDots, radiusOf, type Merged, type PlotMap, type PositionsGroup } from './model.ts';

/** The margin round the plot that the picture holds, in CSS px: the view may move half this far before it is drawn again. */
const MARGIN = 96;
/** The least radius: the many small positions stay visible, a soft cloud round the candles (as the owner's 7-day images and the mock draw them). */
const R_MIN = 3;
/** The full size, from the plot's height (a tall map draws larger dots), within 12 to 20 px. */
const rMaxFor = (ph: number): number => Math.max(12, Math.min(20, ph / 32));
/** The share of their strength the other dots keep while a block is lit. */
const DIMMED = 0.2;
/**
 * A veil of the page's ground over the heatmap while the dots are drawn: the approved look (the 7-day images, the mock) is the dots on a plain
 * ground, and over the heatmap's colours translucent dots of the buy and sell colours did not read (checked in Chrome, 2026-12-02). The heatmap
 * stays visible through it; the candles and everything else are drawn over both.
 */
const VEIL = { dark: 0.68, light: 0.72 } as const;
/** The dots' strength over the mock's (drawn there on a plain ground; here over a veiled heatmap). */
const STRONGER = 1.5;
/** A merged dot's strength by how many positions it holds (1, 2 or 3, 4 to 7, 8 and more): the overlap a batch's single fill does not add up. */
const DENSITY = [1, 1.45, 1.9, 2.4] as const;
const densityOf = (count: number): number => count >= 8 ? 3 : count >= 4 ? 2 : count >= 2 ? 1 : 0;
/** The size classes a dot's look is chosen by: small (a soft disc), middle and large (a rim, so the size reads). */
const classOf = (r: number): 0 | 1 | 2 => r >= 9 ? 2 : r >= 4.2 ? 1 : 0;

interface Picture {
  canvas: HTMLCanvasElement; key: string; t0: number; p1: number; msPerPx: number; pricePerPx: number;
  /** The value drawn at full size, kept for the lit dots of a block (the same scale as the rest). */
  max: number;
}

const rgba = (hex: string, a: number): string => {
  const h = hex.replace('#', ''), full = h.length === 3 ? [...h].map(c => c + c).join('') : h.slice(0, 6);
  const n = parseInt(full, 16);
  return Number.isFinite(n) ? `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})` : hex;
};

/**
 * A batch's look (the mock's, stronger): small dots a soft disc, larger ones with a rim; on a dark page the sell colour a little stronger (the
 * buy colours of the dark themes are far lighter), on a light one the other way round. Lit: stronger, with a halo round the larger ones.
 */
function batchStyle(p: Palette, long: boolean, size: 0 | 1 | 2, density: number, lit: boolean): { fill: string; ring: string; halo: string | null } {
  const col = long ? p.bid : p.ask, small = size === 0, big = size === 2, d = DENSITY[density] ?? 1;
  if (lit) return { fill: rgba(col, (small ? 0.62 : big ? 0.2 : 0.34) * Math.min(1.4, d)), ring: rgba(col, small ? 0.9 : 1), halo: small ? null : rgba(col, 0.3) };
  const k = (p.dark ? (long ? 1 : 1.3) : (long ? 1 : 1.2)) * STRONGER;
  if (p.dark) return { fill: rgba(col, (small ? 0.17 : big ? 0.055 : 0.1) * k * d), ring: rgba(col, (small ? 0.1 : big ? 0.42 : 0.38) * k * Math.min(1.5, d)), halo: null };
  return { fill: rgba(col, (small ? 0.24 : big ? 0.07 : 0.13) * k * d), ring: rgba(col, (small ? 0.2 : 0.55) * k * Math.min(1.5, d)), halo: null };
}

export class PositionsLayer {
  #picture: Picture | null = null;
  /** How long the last drawing of the picture took (ms), for a probe of the cost. */
  lastDrawMs = 0;
  /** How many dots the last picture drew (after merging), and in how many batches, for a probe. */
  lastDrawn = 0;
  lastBatches = 0;
  /** How many times the picture was drawn anew (a probe: following the market should place it again, not draw it). */
  renders = 0;

  /** Forget the picture (a theme, a pixel ratio or the data changed: the next frame draws it again). */
  clear(): void { this.#picture = null; }

  /**
   * Merged dots onto `c` in device pixels (the plot's (0, 0) at `origin` CSS px), in batches by colour: the large first, so the small stay on
   * top, then by strength. Returns the number of batches drawn.
   */
  #drawDots(c: CanvasRenderingContext2D, d: Merged, max: number, rMax: number, p: Palette, dpr: number, origin: number, lit: boolean): number {
    const batches = new Map<number, Path2D>(), halos = new Map<number, Path2D>();
    for (let k = 0; k < d.n; k++) {
      const r = radiusOf(d.usd[k]!, max, R_MIN, rMax), size = classOf(r), long = d.side[k]! > 0;
      // Key: size class (large first), then strength, then side.
      const key = (2 - size) * 100 + densityOf(d.count[k]!) * 10 + (long ? 0 : 1);
      let path = batches.get(key);
      if (!path) { path = new Path2D(); batches.set(key, path); }
      const x = (d.x[k]! + origin) * dpr, y = (d.y[k]! + origin) * dpr, rr = r * dpr;
      path.moveTo(x + rr, y); path.arc(x, y, rr, 0, Math.PI * 2);
      if (lit && size > 0) {
        let halo = halos.get(key);
        if (!halo) { halo = new Path2D(); halos.set(key, halo); }
        halo.moveTo(x + rr + 2 * dpr, y); halo.arc(x, y, rr + 2 * dpr, 0, Math.PI * 2);
      }
    }
    c.lineWidth = Math.max(1, Math.round(dpr));
    for (const key of [...batches.keys()].sort((a, b) => a - b)) {
      const size = (2 - Math.floor(key / 100)) as 0 | 1 | 2, density = Math.floor(key / 10) % 10, long = key % 10 === 0, st = batchStyle(p, long, size, density, lit), path = batches.get(key)!;
      c.fillStyle = st.fill; c.fill(path);
      c.strokeStyle = st.ring; c.stroke(path);
      const halo = halos.get(key);
      if (halo && st.halo) { c.lineWidth = 1.2 * dpr; c.strokeStyle = st.halo; c.stroke(halo); c.lineWidth = Math.max(1, Math.round(dpr)); }
    }
    return batches.size;
  }

  /**
   * Draw the dots of `sets` (`group`'s) on the map's overlay `ctx`, whose transform puts the plot's (0, 0) at its origin at `dpr`: a veil over the
   * heatmap, the picture placed again where the scales are unchanged (else drawn anew), then, for a lit block (`active`: its time span), its dots
   * over the rest, dimmed.
   */
  paint(ctx: CanvasRenderingContext2D, o: { view: Bounds; pw: number; ph: number; palette: Palette; dpr: number; sets: readonly PositionsDots[]; group: PositionsGroup; version: number; active: { from: number; to: number } | null }): void {
    const { view: v, pw, ph, palette: p, dpr } = o;
    if (!(v.t1 > v.t0) || !(v.p1 > v.p0) || pw < 2 || ph < 2) return;
    const msPerPx = (v.t1 - v.t0) / pw, pricePerPx = (v.p1 - v.p0) / ph, rMax = rMaxFor(ph);
    const key = `${o.version}|${o.group}|${p.bid}|${p.ask}|${p.dark}|${dpr}|${pw}|${ph}`;
    const xOf = (t: number): number => (t - v.t0) / msPerPx, yOf = (price: number): number => (v.p1 - price) / pricePerPx;
    let pic = this.#picture;
    const same = (a: number, b: number): boolean => Math.abs(a - b) <= Math.abs(b) * 1e-9;
    let dx = 0, dy = 0;
    if (pic && pic.key === key && same(pic.msPerPx, msPerPx) && same(pic.pricePerPx, pricePerPx)) { dx = xOf(pic.t0); dy = yOf(pic.p1); }
    if (!pic || pic.key !== key || !same(pic.msPerPx, msPerPx) || !same(pic.pricePerPx, pricePerPx) || Math.abs(dx) > MARGIN / 2 || Math.abs(dy) > MARGIN / 2) {
      pic = this.#render(o, key, msPerPx, pricePerPx, rMax);
      dx = 0; dy = 0;
    }
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();
    ctx.fillStyle = p.bg; ctx.globalAlpha = p.dark ? VEIL.dark : VEIL.light; ctx.fillRect(0, 0, pw, ph); ctx.globalAlpha = 1;
    const active = o.active;
    if (active) {
      // The lit block's time, faintly across the plot, under its dots.
      const x0 = xOf(active.from), x1 = xOf(active.to);
      ctx.fillStyle = p.text; ctx.globalAlpha = p.dark ? 0.04 : 0.035; ctx.fillRect(x0, 0, x1 - x0, ph);
      ctx.globalAlpha = p.dark ? 0.16 : 0.13; ctx.fillRect(Math.round(x0), 0, 1, ph); ctx.fillRect(Math.round(x1), 0, 1, ph);
    }
    ctx.globalAlpha = active ? DIMMED : 1;
    // Placed on whole device pixels, so a picture moved by a fraction of one is not resampled soft.
    const ox = Math.round((dx - MARGIN) * dpr) / dpr, oy = Math.round((dy - MARGIN) * dpr) / dpr;
    ctx.drawImage(pic.canvas, ox, oy, pic.canvas.width / dpr, pic.canvas.height / dpr);
    ctx.globalAlpha = 1;
    if (active) {
      const m: PlotMap = { t0: v.t0, t1: v.t1, p0: v.p0, p1: v.p1, pw, ph };
      const lit = mergeDots(o.sets, m, { cell: 1, margin: rMax, group: o.group, from: active.from, to: active.to });
      // Drawn in device pixels from the plot's origin, as the picture is, on the picture's scale.
      ctx.save(); ctx.scale(1 / dpr, 1 / dpr);
      this.#drawDots(ctx, lit, pic.max, rMax, p, dpr, 0, true);
      ctx.restore();
    }
    ctx.restore();
  }

  #render(o: { view: Bounds; pw: number; ph: number; palette: Palette; dpr: number; sets: readonly PositionsDots[]; group: PositionsGroup }, key: string, msPerPx: number, pricePerPx: number, rMax: number): Picture {
    const started = typeof performance === 'undefined' ? Date.now() : performance.now();
    const { view: v, pw, ph, palette: p, dpr } = o;
    const canvas = this.#picture?.canvas ?? document.createElement('canvas');
    const w = Math.ceil((pw + 2 * MARGIN) * dpr), h = Math.ceil((ph + 2 * MARGIN) * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const c = canvas.getContext('2d')!;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, w, h);
    const m: PlotMap = { t0: v.t0, t1: v.t1, p0: v.p0, p1: v.p1, pw, ph };
    const merged = mergeDots(o.sets, m, { cell: cellFor(m), margin: MARGIN, group: o.group });
    const max = largestInPlot(merged, pw, ph) || Math.max(0, ...merged.usd);
    this.lastBatches = this.#drawDots(c, merged, max, rMax, p, dpr, MARGIN, false);
    this.renders++;
    this.lastDrawn = merged.n;
    this.lastDrawMs = (typeof performance === 'undefined' ? Date.now() : performance.now()) - started;
    const pic: Picture = { canvas, key, t0: v.t0, p1: v.p1, msPerPx, pricePerPx, max };
    this.#picture = pic;
    return pic;
  }
}
