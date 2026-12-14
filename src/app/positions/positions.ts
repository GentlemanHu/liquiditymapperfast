/**
 * The +PnL positions as one thing the page holds under the tiers (`PLUS_TIERS`): the visitor's setting, the files read for it, the dots drawn
 * on the map and the block lit in the pane. Made only under the tiers (main.ts), so a page without them builds, asks and draws nothing of it.
 */
import { price as priceText } from '../format.ts';
import { language, t } from '../i18n.ts';
import { paletteOf, type Palette } from '../theme.ts';
import type { Bounds } from '../view.ts';
import type { Box } from '../placement.ts';
import { bandOf, bandedDay, blockBars, dotShown, dotsFrom, halfOf, lowerBound, unlabelledShare, type BlockBar, type PositionsGroup } from './model.ts';
import { PositionsLayer, type LitPick, type LitSpan } from './layer.ts';
import { PositionsPrefs } from './settings.ts';
import { PositionsSource } from './source.ts';
import { positionsAbsent, positionsStand, positionsSwitch, type PositionsAbsent, type PositionsSwitch } from './switch.ts';
import { DAY_MS, dayText, type PositionsDay, type PositionsDots } from './format.ts';
import { groupLabel, unreadWords } from './group-words.ts';
import { pastDays, sizeRows, slotOf, usualOf, type SizeRows, type Usual } from './detail.ts';
import { positionsLegend, type BarCircles, type LegendBlock } from './legend.ts';
import { paintGroupStrip, type GroupStrip } from './group-strip.ts';
import { GroupCircles, checksOf, type LitAt } from './group-circles.ts';
import { DotRun, RUN_MS, RUN_WAIT_MS, dotAt, dotLines, paintDotRun, runAt, type DotHit } from './hover.ts';
import type { InfoLine } from '../infobox.ts';

export interface PositionsEnv {
  /** Whether the tiers are in force (`plusTiers`), whether a levels service is there to read from, whether the page is laid out as a phone's. */
  tiers: () => boolean; service: () => boolean; phone: () => boolean;
  /** The level of the pass in force (`plusEnt`), the coin on screen, whether a replay is on. */
  ent: () => number; coin: () => string; replay: () => boolean;
}

/** The longs' and the shorts' average entry over a stretch (null: that side has none). */
export interface RangeAverages { t0: number; t1: number; long: number | null; short: number | null }
/** The averages as dashed lines across the stretch, the longs' named at its left end and the shorts' at its right (their prices alone where it is narrow), so the two never meet. */
function paintAverages(ctx: CanvasRenderingContext2D, a: RangeAverages, v: Bounds, pw: number, ph: number, p: Palette): void {
  const x = (t: number): number => (t - v.t0) / (v.t1 - v.t0) * pw, x0 = Math.max(0, x(a.t0)), x1 = Math.min(pw, x(a.t1));
  if (!(x1 - x0 > 8)) return;
  ctx.save();
  ctx.beginPath(); ctx.rect(x0, 0, x1 - x0, ph); ctx.clip();
  ctx.font = '600 10.5px ui-sans-serif, system-ui, sans-serif'; ctx.textBaseline = 'middle'; ctx.lineWidth = 1.5;
  const words = (long: boolean, at: number): string => { const price = priceText(Math.round(at), 1); return long ? t('Longs\' average entry {price}', { price }) : t('Shorts\' average entry {price}', { price }); };
  const named = [a.long === null ? '' : words(true, a.long), a.short === null ? '' : words(false, a.short)].reduce((sum, s) => sum + (s ? ctx.measureText(s).width : 0), 60) <= x1 - x0;
  for (const long of [true, false]) {
    const at = long ? a.long : a.short;
    if (at === null) continue;
    const y = Math.round((v.p1 - at) / (v.p1 - v.p0) * ph) + 0.5;
    if (y < 0 || y > ph) continue;
    const text = named ? words(long, at) : priceText(Math.round(at), 1), w = ctx.measureText(text).width, left = long ? x0 + 4 : x1 - w - 12;
    ctx.strokeStyle = ctx.fillStyle = long ? p.bid : p.ask;
    ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]);
    if (!named && x1 - x0 < 2 * w + 40) continue;
    ctx.fillStyle = p.panel; ctx.fillRect(left, y - 8, w + 8, 16); ctx.lineWidth = 1; ctx.strokeRect(Math.round(left) + 0.5, Math.round(y - 8) + 0.5, Math.round(w + 8) - 1, 15); ctx.lineWidth = 1.5;
    ctx.fillStyle = p.text; ctx.textAlign = 'left'; ctx.fillText(text, left + 4, y);
  }
  ctx.restore();
}

/** A day's bars and how much of it the record did not see, for the pane; `unread`: its file does not tell the group chosen, one of the eight, apart. */
export interface DayBars { day: string; dayStart: number; bars: BlockBar[]; provisional: boolean; unlabelled: number; unread: boolean }

export class Positions {
  readonly layer = new PositionsLayer();
  #palette: Palette = paletteOf('light');
  /** What the pane lights (a block hovered or pinned, a side of its table): for the map's dots. */
  #active: LitSpan | null = null;
  /** What the Range panel lights (range-card.ts): over what the pane does, which sets its own at every drawing. */
  #pick: LitPick | null = null;
  /** The averages the Range panel draws across its selection. */
  #averages: RangeAverages | null = null;
  #strip: GroupStrip | null = null;
  /** The strip of a group by account size read in Market orders: over the Groups pop-up's while it is. */
  #laneStrip: GroupStrip | null = null;
  /** Where the map draws a stretch's strip, in window pixels, or null where it does not show (main.ts): the Groups pop-up opens beside it. */
  stripBox: ((from: number, to: number) => Box | null) | null = null;
  /** Whose circles the pane lights on the map, and the bar it shades there (group-circles.ts). */
  readonly circles = new GroupCircles();
  readonly #run = new DotRun();
  /** The price at a day's snapshot (main.ts: the Range panel's reader), null while it is being read: the dots' box says what a position had made by it. */
  priceAt: (at: number) => number | null = () => null;
  readonly #listeners = new Set<() => void>();
  #sizes = new WeakMap<PositionsDots, { minUsd: number; dots: PositionsDots }>();
  #barsKey = '';
  #barsHeld: DayBars[] = [];
  #sizesHeld: { key: string; rows: SizeRows | null } = { key: '', rows: null };
  #usualHeld: { key: string; usual: Usual | null } = { key: '', usual: null };

  constructor(readonly env: PositionsEnv, readonly prefs: PositionsPrefs, readonly source: PositionsSource) {
    source.listen(() => { this.layer.clear(); });
  }

  #bands: { version: number; seen: boolean; any: boolean } = { version: -1, seen: false, any: false };
  /**
   * Whether the files tell the eight groups by all-time profit apart (the service writes them since 2026-12-13): any day read that does, from then
   * on. Before a day is read, one of the eight chosen earlier is taken at its word, so a page opened on it never shows its half first.
   */
  get banded(): boolean {
    if (this.#bands.version !== this.source.version) {
      const today = this.source.today, days = this.source.days();
      this.#bands = { version: this.source.version, any: this.#bands.any || today !== null || days.length > 0, seen: this.#bands.seen || (today !== null && bandedDay(today.totals)) || days.some(d => bandedDay(d.totals)) };
    }
    return this.#bands.seen || (!this.#bands.any && bandOf(this.prefs.value.group) >= 0);
  }
  /** Whose positions are shown: the group chosen, or for one of the eight its half of the traders while no file read tells the eight apart. */
  get group(): PositionsGroup { const chosen = this.prefs.value.group; return bandOf(chosen) < 0 || this.banded ? chosen : halfOf(chosen); }
  /** The days drawn that touch [t0, t1) and whose files do not tell `group`, one of the eight, apart, by their starts. */
  unreadDays(group: PositionsGroup, t0: number, t1: number): number[] {
    return bandOf(group) < 0 ? [] : this.sets().filter(d => !d.banded && d.dayStart < t1 && d.dayStart + DAY_MS > t0).map(d => d.dayStart);
  }

  get switchState(): PositionsSwitch { return positionsSwitch({ tiers: this.env.tiers(), service: this.env.service(), phone: this.env.phone(), ent: this.env.ent(), on: this.prefs.value.on }); }
  /** Whether the pane stands under the map (`positionsStand`): switched on, on BTC, wherever the button is offered (a locked one says why it draws nothing). */
  get shown(): boolean { return positionsStand({ state: this.switchState, on: this.prefs.value.on, absent: this.absent }); }
  /** Whether a member could have them here or on BTC: what the coin picker says is BTC's alone. */
  get offered(): boolean { const state = this.switchState; return state === 'on' || state === 'off'; }
  /** Why nothing is drawn although shown, or null. */
  get absent(): PositionsAbsent { return positionsAbsent({ coin: this.env.coin(), replay: this.env.replay(), ent: this.env.ent() }); }
  /** Whether the dots and the bars are drawn. */
  get drawn(): boolean { return this.shown && this.absent === null; }

  setPalette(name: string): void { this.#palette = paletteOf(name); this.layer.clear(); this.#told(); }
  get palette(): Palette { return this.#palette; }

  get active(): LitSpan | null { return this.#active; }
  /** What the pane lights: the map draws again (its dots lit, the rest dimmed) only when it changes. */
  setActive(next: LitSpan | null): void {
    const was = this.#active;
    if (next?.from === was?.from && next?.to === was?.to && next?.side === was?.side && next?.lo === was?.lo && next?.hi === was?.hi) return;
    this.#active = next;
    this.#told();
  }
  /** What the Range panel lights; null: nothing. */
  setPick(next: LitPick | null): void {
    const was = this.#pick;
    if (next === was || (next && was && next.key === was.key && next.back === was.back)) return;
    this.#pick = next;
    this.#told();
  }
  /** The group the Groups pop-up has chosen, along the map's foot; null: none. */
  setStrip(next: GroupStrip | null): void {
    if (next?.key === this.#strip?.key) return;
    this.#strip = next;
    this.#told();
  }
  /** The strip of a group by account size read in Market orders; null: none. */
  setLaneStrip(next: GroupStrip | null): void {
    if (next?.key === this.#laneStrip?.key) return;
    this.#laneStrip = next;
    this.#told();
  }
  /** The group named in the pane whose circles stand out, and the bar they are of (`GroupCircles.say`): the map draws again only for another group. */
  light(at: LitAt | null, held: LitAt | null = null): void { if (this.circles.say(at, held, this.banded) || (this.#narrow !== null) !== this.#narrowed) this.#told(); }
  /** The group the pane lights, while nothing of the Range panel's is lit over it; null too where none of its circles is in view (`#blank`). */
  get #lane(): PositionsGroup | null { const group = this.#named; return group !== null && this.#anyInView(group) ? group : null; }
  /** The group named in the pane, whether or not it has a circle to light. */
  get #named(): PositionsGroup | null { return this.#pick ? null : this.circles.group; }
  /** The group named where the view holds none of its circles: the map stays as at rest and the legend says it, never all else dimmed with nothing lit. */
  get #blank(): PositionsGroup | null { const group = this.#named; return group !== null && !this.#anyInView(group) ? group : null; }
  /** The bar of the pane shaded across the map (HeatPane `paneBar`): none while the Range panel's are lit over it. */
  get bar(): GroupCircles['bar'] { return this.#pick ? null : this.circles.bar; }
  /** Every time a circle stands at, whatever its group and size (the checks that first saw them): read once per version of the files. */
  #checks: { version: number; times: Float64Array } | null = null;
  get checks(): Float64Array {
    if (this.#checks?.version === this.source.version) return this.#checks.times;
    const seen = new Set<number>(), today = this.#todayDrawn();
    for (const d of [...this.source.days().map(day => day.dots), ...(today ? [today] : [])]) for (let i = 0, last = NaN; i < d.n; i++) if (d.t[i] !== last) seen.add(last = d.t[i]!);
    this.#checks = { version: this.source.version, times: Float64Array.from(seen).sort() };
    return this.#checks.times;
  }
  #ownHeld: { key: string; circles: BarCircles } | null = null;
  /** The view the map last drew the circles in: what the legend counts as in view. */
  #view: Bounds | null = null;
  /** How many circles of `group` stand within [from, to) and the view's times and prices, counted up to `most`. */
  #inView(group: PositionsGroup, from: number, to: number, most = Infinity): number {
    const v = this.#view;
    let n = 0;
    if (v) for (const d of this.sets()) for (let i = lowerBound(d.t, d.n, Math.max(from, v.t0)); i < d.n && d.t[i]! < to && d.t[i]! <= v.t1; i++) if (d.price[i]! >= v.p0 && d.price[i]! <= v.p1 && dotShown(d, i, group) && ++n >= most) return n;
    return n;
  }
  #anyHeld: { key: string; any: boolean } | null = null;
  /** Whether the view holds a circle of `group`; before the map has drawn once, taken as so. */
  #anyInView(group: PositionsGroup): boolean {
    const v = this.#view;
    if (!v) return true;
    const key = `${this.source.version}|${this.prefs.value.minUsd}|${group}|${v.t0}|${v.t1}|${v.p0}|${v.p1}`;
    if (this.#anyHeld?.key !== key) this.#anyHeld = { key, any: this.#inView(group, -Infinity, Infinity, 1) > 0 };
    return this.#anyHeld.any;
  }
  /** The circles of the bar of Market orders clicked there, or null where the lane's are all lit: those of the checks that cover it, and how many of the group's there are and are in view. */
  get #own(): BarCircles | null {
    const lane = this.#lane, bar = lane && this.circles.own;
    if (!bar) return null;
    const v = this.#view, key = `${this.source.version}|${this.prefs.value.minUsd}|${lane}|${bar.from}|${bar.to}|${v ? `${v.t0}|${v.t1}|${v.p0}|${v.p1}` : ''}`;
    if (this.#ownHeld?.key === key) return this.#ownHeld.circles;
    const found = checksOf(this.checks, bar), checks = found === 'ahead' && !this.source.today ? 'reading' as const : found; // without today's file: not read yet, which is not "not seen yet"
    let n = 0, shown = 0, unread: number | undefined;
    if (checks && typeof checks === 'object') {
      for (const d of this.sets()) for (let i = lowerBound(d.t, d.n, checks.from); i < d.n && d.t[i]! < checks.to; i++) if (dotShown(d, i, lane)) n++;
      shown = n && this.#inView(lane, checks.from, checks.to);
      if (!n) unread = this.unreadDays(lane, checks.first, checks.last + 1)[0];
    }
    this.#ownHeld = { key, circles: { checks, n, shown, ...(unread === undefined ? {} : { unread }) } };
    return this.#ownHeld.circles;
  }
  /**
   * The clicked bar's circles where there are any in view to light; null: the group stays lit whole, and the legend says why (its newest bar, whose
   * positions no check has seen yet, or one in which none was opened). The chart is never dimmed with nothing lit on it.
   */
  get #narrow(): BarCircles | null { const own = this.#own; return own && own.shown > 0 ? own : null; }
  /** Whether the map's last drawing dimmed the group for one bar's. */
  #narrowed = false;
  /** Whether the map's last drawing lit any circle, of a lane or of a New positions block: what is drawn over them steps back then (HeatPane `circlesLit`). The Range panel's groups have a veil of their own (`layer.spot`). */
  get circlesLit(): boolean { return this.drawn && this.layer.lit; }
  setAverages(next: RangeAverages | null): void {
    const was = this.#averages;
    if (was === next || (was && next && was.t0 === next.t0 && was.t1 === next.t1 && was.long === next.long && was.short === next.short)) return;
    this.#averages = next;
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

  /**
   * The dots held, the sealed days' and then today's, of the smallest size shown and up (`prefs.minUsd`): the one list the map, the Range panel
   * and a block's entry prices read, so they always speak of the same positions. A day's are picked out once (its object is told apart by).
   */
  sets(): PositionsDots[] {
    const out = this.source.days().map(d => this.#sized(d.dots)), today = this.#todayDrawn();
    if (today) out.push(this.#sized(today));
    return out;
  }
  #sized(dots: PositionsDots): PositionsDots {
    const minUsd = this.prefs.value.minUsd, held = this.#sizes.get(dots);
    if (held?.minUsd === minUsd) return held.dots;
    const made = dotsFrom(dots, minUsd);
    this.#sizes.set(dots, { minUsd, dots: made });
    return made;
  }

  /** Every held day's bars for the chosen traders, oldest first, today's provisional; kept while neither the files nor the choice change. */
  days(): DayBars[] {
    const group = this.group, key = `${this.source.version}|${group}`;
    if (key === this.#barsKey) return this.#barsHeld;
    const of = (totals: PositionsDay, provisional: boolean): DayBars => {
      const bars = blockBars(totals, group, provisional);
      return { day: totals.day, dayStart: totals.dayStart, bars, provisional, unlabelled: unlabelledShare(totals), unread: bars.some(b => b.unread) };
    };
    const held: DayBars[] = this.source.days().map(d => of(d.totals, false)), today = this.source.today;
    if (today && !held.some(d => d.day === today.totals.day)) held.push(of(today.totals, true));
    this.#barsKey = key; this.#barsHeld = held;
    return held;
  }

  /**
   * A block's positions still open by size (`edges`, positions/detail.ts), for the chosen traders, from its day's dots whatever the smallest size
   * the map shows; null while that day's dots are not held, or do not tell the group chosen apart. Kept while neither the files, the choice nor the block change.
   */
  sizesFor(b: BlockBar, edges: readonly number[]): SizeRows | null {
    const group = this.group, key = `${this.source.version}|${group}|${b.start}|${edges.join(',')}`;
    if (this.#sizesHeld.key === key) return this.#sizesHeld.rows;
    const today = this.source.today, dots = b.provisional ? (today?.totals.day === b.day ? today.dots : null) : this.source.days().find(d => d.totals.day === b.day)?.dots ?? null;
    const rows = dots && (bandOf(group) < 0 || dots.banded) ? sizeRows(dots, group, b.start, b.end, edges) : null;
    this.#sizesHeld = { key, rows };
    return rows;
  }

  /**
   * How a block compares with the same block of the days before (positions/detail.ts `usualOf`): the totals of the sealed days in the 28 before
   * its own are asked for where not held (`told` when one comes), and the usual is worked out again only when one did. Null before the index.
   */
  usualFor(b: BlockBar, told: () => void): { usual: Usual; asked: number; waiting: number } | null {
    const index = this.source.index;
    if (!index) return null;
    const group = this.group, want = pastDays(dayText(b.start), index.days), { held, waiting } = this.source.wantTotals(want, told);
    const key = `${this.source.version}|${this.source.totalsVersion}|${group}|${b.start}|${held}`;
    if (this.#usualHeld.key !== key || !this.#usualHeld.usual) {
      const past = want.map(d => this.source.totalsOf(d)).filter(d => d !== null);
      this.#usualHeld = { key, usual: usualOf(past, slotOf(b.start), group) };
    }
    return { usual: this.#usualHeld.usual!, asked: want.length, waiting };
  }

  /** The map legend's hook (HeatPane `positionsLegend`): the rows while dots are drawn, in the legend's `room`. */
  legend(ctx: CanvasRenderingContext2D, room: number): LegendBlock | null {
    if (!this.drawn || !this.sets().length) return null;
    const o = { room, palette: this.#palette, minUsd: this.prefs.value.minUsd }, rest = positionsLegend(ctx, { ...o, group: this.group, note: this.#noteOf(this.group) }), lane = this.#lane, blank = this.#blank;
    if (!lane && !blank) return rest;
    // As tall as at rest, so what stands under the legend keeps its place as lanes are pointed at; taller only where the words need it.
    // Named with no circle in view: the map is as at rest, so its rows are too, and the sentence says why nothing lit.
    const own = this.#own, note = !lane ? '' : !own ? this.#noteOf(lane) : this.#narrow ? '' : t('The whole group stays lit.');
    const lit = positionsLegend(ctx, lane ? { ...o, group: lane, lanes: this.prefs.value.view === 'flow', ...(own ? { bar: own } : {}), note }
      : { ...o, group: this.group, instead: [t('{group}: none of its positions is in this view.', { group: groupLabel(blank!) }), this.#unreadIn(blank!)].filter(Boolean).join(' ') });
    return { ...lit, height: Math.max(lit.height, rest.height) };
  }
  #noteHeld: { key: string; note: string } | null = null;
  /** What the view does not show of one of the eight groups: the days whose files do not name it, or that none of its circles is in view. */
  #noteOf(group: PositionsGroup): string {
    const v = this.#view;
    if (bandOf(group) < 0 || !v) return '';
    const key = `${this.source.version}|${this.prefs.value.minUsd}|${group}|${v.t0}|${v.t1}|${v.p0}|${v.p1}|${language()}`;
    if (this.#noteHeld?.key !== key) {
      this.#noteHeld = { key, note: this.#unreadIn(group) || (this.#anyInView(group) ? '' : t('None of its positions is in this view.')) };
    }
    return this.#noteHeld.note;
  }

  /** The days in view whose files do not name `group`, one of the eight, in words; '' for none. */
  #unreadIn(group: PositionsGroup): string { const v = this.#view; return v ? unreadWords(this.unreadDays(group, v.t0, v.t1)) : ''; }

  /** The map's hook (HeatPane `positionsLayer`): the dots of the chosen traders, before the candles, and what the view needs asked for. */
  paintOnMap(ctx: CanvasRenderingContext2D, view: Bounds, pw: number, ph: number, dpr: number): void {
    this.layer.lit = false; this.#narrowed = false;
    if (!this.drawn) return;
    // The graphics card's program is built beside the page while the files come (gl-build.ts): asked now, it is ready by the first picture.
    this.layer.prepare();
    this.source.want(view.t0, view.t1);
    this.#view = { t0: view.t0, t1: view.t1, p0: view.p0, p1: view.p1 };
    const sets = this.sets(), lane = this.#lane;
    if (!sets.length) return;
    // One bar's circles stand over the rest of their own group's, dimmed (`paintBar`, on the pointer's layer). One of the eight stands over the half
    // of the traders it is part of, dimmed the same, so moving along the eight keeps one ground under them (and one picture).
    const quiet = this.#narrowed = this.#narrow !== null;
    this.layer.paint(ctx, { view, pw, ph, palette: this.#palette, dpr, sets, group: lane ? halfOf(lane) : this.group, version: `${this.source.version}|${this.prefs.value.minUsd}`, quiet,
      active: this.#pick || quiet ? null : lane ? { from: -Infinity, to: Infinity, group: lane, ...(bandOf(lane) >= 0 ? { over: true as const } : {}) } : this.#active });
  }
  /** The map's hook for its pointer's layer (HeatPane `positionsBar`): the circles of the bar of Market orders clicked there. */
  paintBar(ctx: CanvasRenderingContext2D, view: Bounds, pw: number, ph: number, dpr: number): void {
    const lane = this.#lane, own = this.drawn && this.#narrowed ? this.#narrow : null;
    if (!lane || !own?.checks || typeof own.checks === 'string') return;
    const { first, last } = own.checks;
    this.layer.light(ctx, { view, pw, ph, palette: this.#palette, dpr, sets: this.sets(), group: lane, span: { from: first, to: last + 1, group: lane } });
  }
  /**
   * The dot drawn under (`x`, `y`) of the plot, or null. Those lit, drawn over the rest, answer first (`lit`: a group's, a clicked bar's, a block's); one
   * dimmed behind them answers as any dot at rest, after the trades' bubbles and marks smaller than it (HeatPane `#dotOver`).
   */
  dotAt(x: number, y: number, view: Bounds, pw: number, ph: number, touch: boolean): (DotHit & { lit: boolean }) | null {
    if (!this.drawn) return null;
    const lane = this.#lane, own = this.#narrow?.checks, plot = { t0: view.t0, t1: view.t1, p0: view.p0, p1: view.p1, pw, ph };
    const find = (group: PositionsGroup, span: LitSpan | null, lit: boolean): (DotHit & { lit: boolean }) | null => { const hit = dotAt(this.sets(), plot, group, x, y, touch ? 8 : 1, span); return hit && { ...hit, lit }; };
    const span = lane ? own && typeof own === 'object' ? { from: own.first, to: own.last + 1 } : { from: -Infinity, to: Infinity } : this.#active;
    return (span ? find(lane ?? this.group, span, true) : null) ?? find(lane ? halfOf(lane) : this.group, null, false);
  }
  /**
   * The map's pointer hook (HeatPane `positionsHover`): the dot under (`x`, `y`) as its box and its line, drawn on the pointer's layer; null where
   * there is none. `moving`: the line is still running, so the layer is to be drawn again.
   */
  hover(x: number, y: number, view: Bounds, pw: number, ph: number, touch: boolean): { lines: InfoLine[]; edge: string; y: number; r: number; over: boolean; moving: boolean; paint(ctx: CanvasRenderingContext2D): void } | null {
    const hit = this.dotAt(x, y, view, pw, ph, touch);
    if (!hit) { this.#run.off(); return null; }
    const p = this.#palette, at = this.priceAt(hit.dots.anchor.asOf), still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ms = this.#run.on(hit, performance.now()), end = { x: (hit.dots.anchor.asOf - view.t0) / (view.t1 - view.t0) * pw, y: at === null ? null : (view.p1 - at) / (view.p1 - view.p0) * ph };
    return {
      lines: dotLines(hit, at), edge: hit.dots.side[hit.i]! > 0 ? p.bid : p.ask, y: hit.y, r: hit.r, over: end.y === null || end.y >= hit.y, moving: !still && ms < RUN_WAIT_MS + RUN_MS,
      paint: ctx => { paintDotRun(ctx, hit, end, runAt(ms, still), pw, ph, p); },
    };
  }
  /**
   * The map's other hook (HeatPane `positionsOver`): what the Range panel lights and the averages it draws, over everything else on the plot,
   * and the strip of the group chosen in the Groups pop-up, or of one by account size read in Market orders.
   */
  paintOver(ctx: CanvasRenderingContext2D, view: Bounds, pw: number, ph: number, dpr: number, foot = ph): void {
    const strip = this.#laneStrip ?? this.#strip;
    if (strip) paintGroupStrip(ctx, strip, view, pw, foot, this.#palette);
    if (!this.drawn || (!this.#pick && !this.#averages)) return;
    const sets = this.sets();
    if (!sets.length) return;
    if (this.#pick) this.layer.spot(ctx, { view, pw, ph, palette: this.#palette, dpr, sets, pick: this.#pick });
    if (this.#averages) paintAverages(ctx, this.#averages, view, pw, ph, this.#palette);
  }
}
