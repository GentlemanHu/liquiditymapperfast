/**
 * Which of the map's position circles Market orders lights (Plus, BTC on Hyperliquid): while a lane is pointed at (its bars, its name, its line or row
 * in the table), shown alone, or holds the bar clicked, the circles of that group's positions stand out on the map, whichever traders' circles it
 * draws at rest, and the trade bubbles and other marks step back (HeatPane `circlesLit`).
 *
 * Never a trade bubble (Karl, 2026-12-13: "I think it has been a mistake connecting the two"): a bubble is an order of every exchange's, with
 * nobody's name on it, and until then this pane lit those of Hyperliquid's that its group could have placed, worked out from what the group traded
 * in that minute. It could name few of them, beside the circles of the same groups, which stayed as they were.
 *
 * A circle knows whether its trader was in profit or at a loss when its position was first seen, or neither (`DOT_GROUP`): not which of the four
 * groups of either, and nothing of the size of the account. So only the four lanes light any (`circlesOf`). One of the eight groups lights nothing,
 * rather than all of +PnL's, which would say the same of four groups apart.
 *
 * Circles are positions still open; the lanes are what was bought and sold, closing included. So every side of a group's circles is lit whatever its
 * bar did, those of every time whatever the bar's, and the map's legend says whose they are and that they are not the orders (legend.ts).
 */
import type { LiveFlowPick } from '../live-flows.ts';
import type { CircleGroup } from './model.ts';

/** The circles of a group of Market orders, or null where the circles do not tell it apart (one of the eight, by profit or by account size). */
export function circlesOf(pick: LiveFlowPick | null | undefined): CircleGroup | null {
  if (!pick || pick.kind === 'band') return null;
  if (pick.kind === 'preset') return pick.group;
  // The takers in none of the groups by profit: with +PnL and −PnL they add up to Everyone, in the lanes and among the circles.
  return pick.split === 'pnl' ? 'unlabelled' : null;
}

/** What Market orders points at, or holds (a lane shown alone, a group locked, a bar clicked): a group, and the bar read; `held` the bar was clicked. */
export interface LitAt { pick: LiveFlowPick | null; bar?: { from: number; to: number } | null; held?: boolean }

/** What Market orders says is lit on the map. */
export class GroupCircles {
  #group: CircleGroup | null = null;
  #bar: { from: number; to: number; held: boolean } | null = null;
  /** Told when the bar shaded on the map is another one while the circles stay: the map's pointer layer alone draws it. */
  onBar: (() => void) | null = null;

  /**
   * What is pointed at, and what is held meanwhile. Pointed at goes first; where it has no circles of its own (one of the eight groups) those held
   * stay lit. True when other circles are lit than before.
   */
  say(at: LitAt | null, held: LitAt | null = null): boolean {
    const bar = at?.bar ?? held?.bar ?? null, pinned = (at?.bar ? at.held : held?.held) === true, was = this.#bar;
    if (bar?.from !== was?.from || bar?.to !== was?.to || (bar !== null && pinned !== was?.held)) { this.#bar = bar && { from: bar.from, to: bar.to, held: pinned }; this.onBar?.(); }
    const group = circlesOf(at?.pick) ?? circlesOf(held?.pick);
    if (group === this.#group) return false;
    this.#group = group;
    return true;
  }
  /** Whose circles are lit; null: none, the map draws its own. */
  get group(): CircleGroup | null { return this.#group; }
  /** The bar shaded across the map, with its edges where it was `held` by a click. */
  get bar(): { from: number; to: number; held: boolean } | null { return this.#bar; }
}
