import { ownMarks } from '../infobox.ts';
import type { Palette } from '../theme.ts';

/**
 * Skiron's mark (Karl, 2026-12-24: "maybe we could give Skiron there also a logo"). Skiron is the Greek north-west wind, shown on the Tower of the Winds
 * tipping a pot of hot ashes: the gust is an S, and the two embers it throws are the page's sign for a forced trade, the diamond, one above the price in the
 * colour of forced buying and one below it in the colour of forced selling, which is what its map tells apart. On a square of 24.
 */
const GUST = 'M17.6 6.3C16.2 4 12.9 3.2 10.1 4.2 6.8 5.4 6.6 9 9.7 10.6l4.6 2.3c3.2 1.6 3 5.3-.4 6.6-2.8 1.1-6.2.3-7.7-2.2';
const SIDE = 24, WIDE = 2.7, EMBER = 2.8, UP = { x: 19.8, y: 10.2 }, DOWN = { x: 4.2, y: 13.5 };
const diamond = ({ x, y }: { x: number; y: number }): string => `M${x} ${y - EMBER}L${x + EMBER} ${y}L${x} ${y + EMBER}L${x - EMBER} ${y}Z`;

let paths: { gust: Path2D; up: Path2D; down: Path2D } | null = null;
/** The mark on a canvas, `size` px, its middle at (x, y). */
export function paintSkironMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, p: Pick<Palette, 'text' | 'bid' | 'ask'>): void {
  paths ??= { gust: new Path2D(GUST), up: new Path2D(diamond(UP)), down: new Path2D(diamond(DOWN)) };
  ctx.save(); ctx.translate(x - size / 2, y - size / 2); ctx.scale(size / SIDE, size / SIDE);
  ctx.strokeStyle = p.text; ctx.lineWidth = WIDE; ctx.lineCap = 'round'; ctx.setLineDash([]); ctx.stroke(paths.gust);
  ctx.fillStyle = p.bid; ctx.fill(paths.up); ctx.fillStyle = p.ask; ctx.fill(paths.down);
  ctx.restore();
}
/** The same in the page, in the text's colour and the theme's two sides. */
export const skironMark = (size: number): string => `<svg class="skiron-mark" viewBox="0 0 ${SIDE} ${SIDE}" width="${size}" height="${size}" aria-hidden="true"><path d="${GUST}" fill="none" stroke="currentColor" stroke-width="${WIDE}" stroke-linecap="round"/><path class="up" d="${diamond(UP)}" fill="var(--bid)"/><path class="down" d="${diamond(DOWN)}" fill="var(--ask)"/></svg>`;

/** The name it goes by on a card's line (`InfoLine.mark`). */
export const SKIRON_MARK = 'skiron';
ownMarks.set(SKIRON_MARK, paintSkironMark);
