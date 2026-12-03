/**
 * The +PnL positions as one thing the page holds under the tiers (`PLUS_TIERS`): the visitor's setting, the files read for it, the dots drawn
 * on the map and the block lit in the pane. Made only under the tiers (main.ts), so a page without them builds, asks and draws nothing of it.
 */
import { paletteOf, type Palette } from '../theme.ts';
import type { Bounds } from '../view.ts';
import { blockBars, unlabelledShare, type BlockBar } from './model.ts';
import { PositionsLayer } from './layer.ts';
import { PositionsPrefs } from './settings.ts';
import { PositionsSource } from './source.ts';
import { positionsAbsent, positionsSwitch, type PositionsAbsent, type PositionsSwitch } from './switch.ts';
import { DAY_MS, type PositionsDots } from './format.ts';
import { positionsLegend, type LegendBlock } from './legend.ts';

export interface PositionsEnv {
  /** Whether the tiers are in force (`plusTiers`), whether a levels service is there to read from, whether the page is laid out as a phone's. */
  tiers: () => boolean; service: () => boolean; phone: () => boolean;
  /** The level of the pass in force (`plusEnt`), the coin on screen, whether a replay is on. */
  ent: () => number; coin: () => string; replay: () => boolean;
}

/** A day's bars and how much of it the record did not see, for the pane. */
export interface DayBars { day: string; dayStart: number; bars: BlockBar[]; provisional: boolean; unlabelled: number }

export class Positions {
  readonly layer = new PositionsLayer();
  #palette: Palette = paletteOf('light');
  /** The block lit in the pane (hovered or pinned): its time span, for the map's dots. */
  #active: { from: number; to: number } | null = null;
  readonly #listeners = new Set<() => void>();
  #barsKey = '';
  #barsHeld: DayBars[] = [];

  constructor(readonly env: PositionsEnv, readonly prefs: PositionsPrefs, readonly source: PositionsSource) {
    source.listen(() => { this.layer.clear(); });
  }

  get switchState(): PositionsSwitch { return positionsSwitch({ tiers: this.env.tiers(), service: this.env.service(), phone: this.env.phone(), ent: this.env.ent(), on: this.prefs.value.on }); }
  /** Whether the pane stands under the map: switched on, wherever the button is offered (a locked one says why it draws nothing). */
  get shown(): boolean { return this.switchState !== 'hidden' && this.prefs.value.on; }
  /** Why nothing is drawn although shown, or null. */
  get absent(): PositionsAbsent { return positionsAbsent({ coin: this.env.coin(), replay: this.env.replay(), ent: this.env.ent() }); }
  /** Whether the dots and the bars are drawn. */
  get drawn(): boolean { return this.shown && this.absent === null; }

  setPalette(name: string): void { this.#palette = paletteOf(name); this.layer.clear(); this.#told(); }
  get palette(): Palette { return this.#palette; }

  get active(): { from: number; to: number } | null { return this.#active; }
  /** The block the pane lights: the map draws again (its dots lit, the rest dimmed) only when it changes. */
  setActive(next: { from: number; to: number } | null): void {
    if (next?.from === this.#active?.from && next?.to === this.#active?.to) return;
    this.#active = next;
    this.#told();
  }
  /** Something the map draws changed: the block lit, the palette. */
  listen(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  #told(): void { for (const listener of this.#listeners) listener(); }

  /** Today's pair as drawn: held, and not replaced by its day's sealed pair (at the rollover the two can both be held for a while). */
  #todayDrawn(): PositionsDots | null {
    const today = this.source.today;
    return today && !this.source.days().some(d => d.totals.day === today.totals.day) ? today.dots : null;
  }

  /** The dots held: the sealed days', then today's. */
  sets(): PositionsDots[] {
    const out = this.source.days().map(d => d.dots), today = this.#todayDrawn();
    if (today) out.push(today);
    return out;
  }

  /** Every held day's bars for the chosen traders, oldest first, today's provisional; kept while neither the files nor the choice change. */
  days(): DayBars[] {
    const group = this.prefs.value.group, key = `${this.source.version}|${group}`;
    if (key === this.#barsKey) return this.#barsHeld;
    const held: DayBars[] = this.source.days().map(d => ({ day: d.totals.day, dayStart: d.totals.dayStart, bars: blockBars(d.totals, group, false), provisional: false, unlabelled: unlabelledShare(d.totals) }));
    const today = this.source.today;
    if (today && !held.some(d => d.day === today.totals.day)) held.push({ day: today.totals.day, dayStart: today.totals.dayStart, bars: blockBars(today.totals, group, true), provisional: true, unlabelled: unlabelledShare(today.totals) });
    this.#barsKey = key; this.#barsHeld = held;
    return held;
  }

  /**
   * The map legend's hook (HeatPane `positionsLegend`): the rows while dots are drawn, in the legend's `room`, with today's words where the
   * `view` reaches today's dots.
   */
  legend(ctx: CanvasRenderingContext2D, room: number, view: Bounds): LegendBlock | null {
    if (!this.drawn || !this.sets().length) return null;
    // Today's words follow the pair drawn: none once its day's sealed pair has replaced it, though it may still be held.
    const today = this.#todayDrawn(), todayIn = !!today && view.t1 > today.dayStart && view.t0 < today.dayStart + DAY_MS;
    return positionsLegend(ctx, { room, palette: this.#palette, group: this.prefs.value.group, today: todayIn });
  }

  /** The map's hook (HeatPane `positionsLayer`): the dots of the chosen traders, before the candles, and what the view needs asked for. */
  paintOnMap(ctx: CanvasRenderingContext2D, view: Bounds, pw: number, ph: number, dpr: number): void {
    if (!this.drawn) return;
    // The graphics card's program is built beside the page while the files come (gl-build.ts): asked now, it is ready by the first picture.
    this.layer.prepare();
    this.source.want(view.t0, view.t1);
    const sets = this.sets();
    if (!sets.length) return;
    this.layer.paint(ctx, { view, pw, ph, palette: this.#palette, dpr, sets, group: this.prefs.value.group, version: this.source.version, active: this.#active });
  }
}
