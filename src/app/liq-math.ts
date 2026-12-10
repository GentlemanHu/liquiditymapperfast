/**
 * How the liquidation levels turn dollars into length and colour (Karl's picks of 2026-12-09, from side-by-side pictures of today's look and
 * each proposal on the same snapshots; Research_Findings.md "Signal channels"). Pure: the liquidation column, its sub-columns and the map's
 * lanes read their scales from here.
 *
 * - Bars stay linear, on a steady ruler (`levelRuler`): a full-width bar stands for the largest row of the view and half a view either side,
 *   over `RULER_SHARE`. Nothing looks cut off, a bar twice as long is twice the dollars, and a small pan moves no bar.
 * - Lanes are as strong as `laneHeat` says: by the logarithm against the median row, bent by a power, full only at the largest row of the view
 *   and half a view either side, so small rows stay faint but seen and only the largest few stand out.
 * - What the running totals leave out above and below the view is said at their ends (liq-levels.ts `beyondView`).
 */
/** The share of the width the steady ruler gives the largest row it holds. */
export const RULER_SHARE = 0.8;
/** The most rows the ruler reads (twice a view of 3 px rows on the tallest screens is under 2,000). */
export const RULER_ROWS = 10_000;

/** The view and half a view either side of it: where the steady ruler and the lanes' strength look for their largest row. */
export function rulerSpan(p0: number, p1: number): { lo: number; hi: number } {
  const half = Math.max(0, p1 - p0) / 2;
  return { lo: p0 - half, hi: p1 + half };
}

/**
 * The dollars a full-width bar stands for on the steady ruler: the largest row near the view (liq-levels.ts `rulerMax`, at least `inView`, the largest row in
 * the view itself) over `RULER_SHARE`, never below 1. A row in view is at most four fifths of the width; where a larger row stands just out of
 * view the bars in view are shorter, and they do not change as the view moves until such a row comes within half a view.
 */
export const steadyScale = (near: number, inView: number): number => Math.max(1, Math.max(near, inView) / RULER_SHARE);

/**
 * The dollars a full-width bar stands for under Fit view (the Levels control's Scales): the largest row in view at `RULER_SHARE` of the
 * width, so zoomed in the bars use the room; never below 1. The bars change as the view moves, as a larger row comes into it or leaves.
 */
export const fitScale = (inView: number): number => Math.max(1, inView / RULER_SHARE);

/** Dollars under which a lane's row is not coloured. */
export const LANE_FLOOR = 1e4;

/**
 * The colour strength of a lane's rows (Karl's pick of 2026-12-09, Neon's log-power): 0.04 + 0.84 × (ln(1 + u / m) / ln(1 + top / m))^1.4,
 * where `m` is the median of `values` (the rows in view, each side apart) and `top` the largest row of the view and half a view either side
 * (`rulerSpan`; never under the largest in view). The smallest rows are a faint 0.04, the median about 0.08, only the largest reach 0.88, and
 * a pan changes no row's strength until a larger row comes near. Nothing under `LANE_FLOOR`. Measured on 60 snapshots at ±20 %: dollars left
 * invisible in both the column's bars and the lanes fell from 6.0 % to 1.4 % against the old rule (linear to the 97th percentile, cut at
 * 6 %), and rows at the strongest value from 3.1 % to 0.2 %.
 */
export function laneHeat(values: readonly number[], top: number): (usd: number) => number {
  const sorted = values.filter(v => v > 0).sort((a, b) => a - b);
  if (!sorted.length) return () => 0;
  const med = sorted[sorted.length >> 1]!, max = Math.max(top, sorted[sorted.length - 1]!), den = Math.log1p(max / med);
  // One row, or rows all alike: each is the largest.
  if (!(den > 0)) return usd => usd < LANE_FLOOR ? 0 : 0.88;
  return usd => usd < LANE_FLOOR ? 0 : 0.04 + 0.84 * Math.min(1, Math.log1p(usd / med) / den) ** 1.4;
}

/**
 * The lanes' shading under Find gaps (the Levels control's Scales): every row holding anything at least 0.08 strong, rising by the logarithm
 * against the median row (`values`, as `laneHeat` reads them) to 0.82 at `top` (the largest row of the view and half a view either side, never
 * under the largest in view), so a blank row is an empty one. Nothing at zero. Against Balanced: no power bend and no $10K cut, so the middle
 * rows are stronger and every one shows. Measured against the median row because a row's dollars follow the zoom: a rule from a fixed $1M
 * (as first built, judged only at ±20 %, where the median row is near $1M) put a ±2.5 % view's rows (a median of $111K) within 0.03
 * of 0.08 for three in four of them, an even tint where the stripes could not be told apart (Karl, 2026-12-09). Now a zoom that scales every
 * row alike changes no strength.
 */
export function gapsHeat(values: readonly number[], top: number): (usd: number) => number {
  const sorted = values.filter(v => v > 0).sort((a, b) => a - b);
  const max = Math.max(top, 0, sorted.length ? sorted[sorted.length - 1]! : 0);
  if (!(max > 0)) return () => 0;
  const med = sorted.length ? sorted[sorted.length >> 1]! : max, den = Math.log1p(max / med);
  return usd => usd <= 0 ? 0 : Math.min(0.9, 0.08 + 0.74 * (den > 0 ? Math.min(1, Math.log1p(usd / med) / den) : 1));
}

/** The lanes' shading chosen (`LiqLevelSettings.laneShading`): balanced (`laneHeat`) or Find gaps (`gapsHeat`). */
export type LaneShading = 'balanced' | 'gaps';
/** The strength rule of a shading. */
export const shadingHeat = (shading: LaneShading): typeof laneHeat => shading === 'gaps' ? gapsHeat : laneHeat;
