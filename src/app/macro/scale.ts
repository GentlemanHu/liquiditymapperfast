import { View } from '../view.ts';

/**
 * The Macro chart's window. On its log scale a step up the screen is a growth, not a number of dollars: a doubling is as tall at $1 as at
 * $50,000, which is what makes Bitcoin's sixteen years one picture. Everything that asks a view where a price lies (the drawing tools too)
 * works on either scale. Pure; tests/macro-scale.test.mts.
 */
/** The coins' cost in two hues told apart by every eye (checked in both modes): in profit under the price, at a loss above it. */
export const PROFIT = '#0d9488', LOSS = '#9333ea';
export type Scale = 'log' | 'linear';
export const SCALES: readonly Scale[] = ['log', 'linear'];

export class MacroView extends View {
  scale: Scale = 'log';

  override yOf(p: number, height: number): number {
    if (this.scale === 'linear') return super.yOf(p, height);
    // A price at or below nothing has no place on a log scale: far below the plot.
    if (!(p > 0)) return height * 1e4;
    const a = Math.log(this.p0), b = Math.log(this.p1);
    return (1 - (Math.log(p) - a) / (b - a)) * height;
  }
  override pOf(y: number, height: number): number {
    if (this.scale === 'linear') return super.pOf(y, height);
    const a = Math.log(this.p0), b = Math.log(this.p1);
    return Math.exp(a + (1 - y / height) * (b - a));
  }
  override pan(dx: number, dy: number, width: number, height: number): void {
    if (this.scale === 'linear') { super.pan(dx, dy, width, height); return; }
    const dt = -dx / width * (this.t1 - this.t0), k = Math.exp(dy / height * Math.log(this.p1 / this.p0));
    this.t0 += dt; this.t1 += dt; this.p0 *= k; this.p1 *= k;
  }
  override zoomPrice(factor: number, y: number, height: number): void {
    if (this.scale === 'linear') { super.zoomPrice(factor, y, height); return; }
    const anchor = Math.log(this.pOf(y, height)), f = y / height, span = Math.log(this.p1 / this.p0) * factor;
    const top = anchor + f * span; this.p1 = Math.exp(top); this.p0 = Math.exp(top - span);
  }
}

/** The prices of a window around `lo` to `hi` with room above and below (shares of the plot's height), on this scale. */
export function withRoom(lo: number, hi: number, scale: Scale, above = 0.08, below = 0.08): { p0: number; p1: number } {
  if (!(hi > 0) || !(lo > 0)) return { p0: 1, p1: 2 };
  if (hi <= lo * 1.0001) { hi = lo * 1.01; lo = lo * 0.99; }
  const inner = 1 - above - below;
  if (scale === 'linear') { const span = (hi - lo) / inner; return { p0: Math.max(lo * 0.02, lo - below * span), p1: hi + above * span }; }
  const span = Math.log(hi / lo) / inner;
  return { p0: lo * Math.exp(-below * span), p1: hi * Math.exp(above * span) };
}

/** Prices for the axis' lines: 1, 2 and 5 of each tenfold on a log scale while it spans enough of them, evenly spaced round numbers otherwise. */
export function priceTicks(p0: number, p1: number, height: number, scale: Scale, minPx = 34): number[] {
  if (!(p1 > p0) || !(height > 0)) return [];
  if (scale === 'log' && p0 > 0) {
    const tenfolds = Math.log10(p1 / p0), perTenfold = height / tenfolds;
    // Which steps of a tenfold have room: 1-2-5 where the closest two (2 to 5 is wider than 1 to 2 and 5 to 10) are `minPx` apart, else 1 alone.
    const steps = perTenfold * Math.log10(2) >= minPx ? (perTenfold * Math.log10(10 / 9) >= minPx ? null : perTenfold * Math.log10(1.25) >= minPx ? [1, 1.5, 2, 3, 4, 5, 6, 8] : perTenfold * Math.log10(4 / 3) >= minPx ? [1, 1.5, 2, 3, 4, 6, 8] : [1, 2, 5]) : [1];
    if (steps) {
      const out: number[] = [], every = steps.length === 1 ? Math.max(1, Math.ceil(minPx / perTenfold)) : 1;
      for (let e = Math.floor(Math.log10(p0)); e <= Math.ceil(Math.log10(p1)); e++) {
        if (((e % every) + every) % every) continue;
        for (const s of steps) { const p = Number((s * 10 ** e).toPrecision(3)); if (p >= p0 && p <= p1) out.push(p); }
      }
      if (out.length >= 3) return out;
    }
  }
  // Even steps in dollars; on a log scale the step is judged where the lines stand closest, at the top.
  const need = scale === 'log' && p0 > 0 ? p1 * (1 - Math.exp(-minPx / height * Math.log(p1 / p0))) : (p1 - p0) * minPx / height;
  const e = 10 ** Math.floor(Math.log10(need)), step = [1, 2, 5, 10].find(s => s * e >= need)! * e, out: number[] = [];
  for (let i = Math.ceil(p0 / step); i * step <= p1 && out.length < 200; i++) out.push(Number((i * step).toPrecision(12)));
  return out.filter(p => p > 0);
}
