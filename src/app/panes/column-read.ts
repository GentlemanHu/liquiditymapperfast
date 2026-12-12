/**
 * The column a pane is reading, shaded (Karl, 2026-12-12: "it should be highlighted which column I'm currently hovering over", not the table
 * alone changing). The rule for every pane whose figures are of a stretch of time drawn as a column (a candle's bar, a window, a settlement's
 * interval): while a pointer is on the shared time axis, the column the readout, the card and the table speak of is shaded from top to bottom,
 * the same shade in every pane, so the eye finds what the figures are of without measuring from the dashed line. What is shaded is what is
 * read: past the newest column the newest, at a gap the one the figures stand for (`TimePane.reads`).
 *
 * A column drawn narrower than `COLUMN_MIN_PX` (the Depth pane's, one to a pixel) has the dashed line alone: a shade that thin says nothing more.
 * A pin is stronger than this (its edges drawn too): the pane that has one paints it itself.
 */
export const COLUMN_MIN_PX = 3;
/** How strong the shade is at a width: a narrow column needs more of it to be seen at all. */
export function columnAlpha(width: number, dark: boolean): number {
  const wide = dark ? 0.1 : 0.07, narrow = dark ? 0.2 : 0.14;
  return narrow + (wide - narrow) * Math.max(0, Math.min(1, (width - 6) / 18));
}
/** Shade the column from `x0` to `x1` (plot pixels), cut to a plot `plotW` wide, between two heights; false where there is nothing to shade. */
export function paintColumn(ctx: CanvasRenderingContext2D, p: { text: string; dark: boolean }, x0: number, x1: number, plotW: number, top: number, bottom: number): boolean {
  if (!(x1 - x0 >= COLUMN_MIN_PX)) return false;
  const a = Math.max(0, Math.round(x0)), b = Math.min(plotW, Math.round(x1));
  if (b <= a || bottom <= top) return false;
  ctx.save();
  ctx.fillStyle = p.text; ctx.globalAlpha = columnAlpha(x1 - x0, p.dark); ctx.fillRect(a, top, b - a, bottom - top);
  ctx.restore();
  return true;
}
