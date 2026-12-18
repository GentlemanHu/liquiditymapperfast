/**
 * The Liquidations layer's own settings (the map's, apart from the levels column's; settings design of 2026-12-18 with Astra 6.3, Neon and
 * Fable over three rounds, HyperLiquidMap notes levels-full-resolution-2026-12-17.md): how the history is shaded and its Contrast. More
 * follow it (what is shown, the scale's reach, the looks) as they are built.
 */
import { t } from './i18n.ts';
import { LANE_SHADINGS, type LaneShading } from './liq-math.ts';
import { LIQ_CONTRAST, type HeatScaleUsed } from './liq-heat.ts';
import { curveOf, groupName, kindName, type LiqView } from './liq-view.ts';

export interface LiqMapSettings {
  /** Balanced, Steps or Local, the same rules as the column's lanes, chosen for the map alone. */
  shading: LaneShading;
  /** The layer's Contrast, -100 to 100, 0 as drawn (liq-heat.ts `contrastBend`). */
  contrast: number;
  /**
   * Colour range: false, Auto (the amounts the shades stand for follow the view, held while the chart is dragged); true, Hold (they stay as
   * they were when it was pressed). Let go when what is drawn changes: kinds, traders, unit or the 4-hour rollups (heat-pane.ts).
   */
  hold: boolean;
}
export const LIQ_MAP_DEFAULTS: LiqMapSettings = { shading: 'balanced', contrast: LIQ_CONTRAST.neutral, hold: false };

/** A saved or linked value, every field checked; anything else gets its default. */
export function readLiqMap(saved: unknown): LiqMapSettings {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<Record<keyof LiqMapSettings, unknown>>;
  const shading = LANE_SHADINGS.includes(s.shading as LaneShading) ? s.shading as LaneShading : LIQ_MAP_DEFAULTS.shading;
  const c = typeof s.contrast === 'number' && Number.isFinite(s.contrast) ? Math.round(s.contrast) : LIQ_MAP_DEFAULTS.contrast;
  return { shading, contrast: Math.max(LIQ_CONTRAST.min, Math.min(LIQ_CONTRAST.max, c)), hold: s.hold === true };
}

/** What the layer was last drawn with (heat-pane.ts), for the deck's key: the scale, the shading drawn (and the one chosen), the view, the unit. */
export interface LiqScaleDrawn extends HeatScaleUsed {
  /** The shading drawn: Balanced where Local was chosen on the 4-hour rollups (`wide`). */
  shading: LaneShading; chosen: LaneShading;
  view: LiqView; coins: boolean; wide: boolean; takesAlone: boolean; contrast: number;
  /** Drawn on the scale Hold keeps (not the view's own). */
  held: boolean;
}

/** What the map draws, named the way the levels control names it ("Liquidations · Everyone"): the pointer's first line, the key's tip. */
export const liqMapName = (view: LiqView): string => t('{kind} · {who}', { kind: kindName(curveOf(view)), who: groupName(view.group) });
