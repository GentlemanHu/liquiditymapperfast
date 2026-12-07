/**
 * Where the +PnL positions stand on the page, as one rule for the Chart deck's button, its panel, the pane and the map (owner's go-ahead,
 * 2026-12-02: Plus under the tiers opens with them).
 *
 * - `hidden`: without the tiers (`PLUS_TIERS` off: the page is as it was), without a levels service to read them from, and on a phone, which
 *   has no room for the pane (its layout leaves the layer out).
 * - `locked`: under the tiers without a pass of Plus's level (`plusEnt() < 10`): the button wears the Plus mark, and a press, the visitor's own,
 *   opens the Plus panel. Nothing opens Plus by itself.
 * - `off`, `on`: a member's switch.
 */
import { PLUS_ENT } from '../plus/config.ts';

export type PositionsSwitch = 'hidden' | 'locked' | 'off' | 'on';

export function positionsSwitch(o: { tiers: boolean; service: boolean; phone: boolean; ent: number; on: boolean }): PositionsSwitch {
  if (!o.tiers || !o.service || o.phone) return 'hidden';
  if (!(o.ent >= PLUS_ENT)) return 'locked';
  return o.on ? 'on' : 'off';
}

/** What a press on the button does: switch the layer (a member), open the Plus panel (locked), or nothing (hidden). */
export function pressPositions(state: PositionsSwitch): 'switch' | 'plus' | 'none' {
  return state === 'locked' ? 'plus' : state === 'hidden' ? 'none' : 'switch';
}

/**
 * Why the pane, switched on, draws no positions, or null when it draws them: another coin (the files are BTC's), a replay (the counts are as
 * of each day's end, after the replay's moment), or Plus gone since it was switched on.
 */
export type PositionsAbsent = 'other-coin' | 'replay' | 'locked' | null;
export function positionsAbsent(o: { coin: string; replay: boolean; ent: number }): PositionsAbsent {
  if (o.coin !== 'BTC') return 'other-coin';
  if (o.replay) return 'replay';
  return o.ent >= PLUS_ENT ? null : 'locked';
}
