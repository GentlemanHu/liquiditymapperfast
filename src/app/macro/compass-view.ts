import { t, tn } from '../i18n.ts';
import { HoverCard } from '../hovercard.ts';
import type { InfoLine } from '../infobox.ts';
import type { Indicator } from './catalog.ts';
import { DAY } from './candles.ts';
import type { ChartGuest, ChartStrip, GuestRoom, Pointer, StripArt, StripRoom } from './chart.ts';
import { ENTERS, SIGNALS, closeDoes, compassOn, crestsOf, directionOn, doorsToday, edgesAhead, edgesOn, followedBy, heldOf, holdingOn, isLow, openDay, priceAhead, railsOn, standingsOn, stayOn, toldDay, wayTo, zoneOf, type Compass, type Direction, type Signal, type Standing, type Step, type Zone } from './compass-file.ts';
import { DOOR, RULER_ROOM, bayOf, paintDoor, paintRails, paintRows, paintRuler, paintStrip, paintStripOver, paintStripes, paintWay, pegY, readingText, rowsY, stripY, type DoorRow, type StripNow, type StripWords } from './compass-paint.ts';
import { CompassSource, type CompassAccess, type CompassState } from './compass-source.ts';
import { directionName, zoneName } from './compass-words.ts';
import { axisPrice, changeText, dayWords, macroPrice, nearDay } from './dates.ts';
import { HALVINGS } from './fold.ts';
import type { MacroPage, Ready } from './page.ts';

/** What a membership opens in this view, and how the page around it shows what that is. */
export interface Members extends CompassAccess {
  /** Told when a pass comes or goes. */
  listen(told: () => void): void;
  /** Open the sheet that says what Plus adds: from a press alone (tests/plus-tiers.test.mts). */
  seePlus(at: HTMLElement): void;
}
/** The id its strip, its line over the price and its settings go by, beside the indicators' own. */
export const COMPASS = 'compass';
/** Room after today while it is drawn, in days: there a price of a day to come can be supposed. How long the pointer rests there before it is. */
const ROOM_DAYS = 500, DWELL_MS = 150;

/** A signal is an entry into a zone and has its name. */
export const signalName = (s: Signal): string => zoneName(ENTERS[s]);

/** A close supposed on a day: the start of that day, and the price. */
interface Place { readonly at: number; readonly price: number }
/** A price as a hand means it: three figures. */
const round = (p: number): number => Number(p.toPrecision(3));
/** What is shown: the reading of a day, or of a close supposed `days` after the last finished one, with the prices the zones meet at there. */
export interface Shown { readonly c: Compass; readonly day: number; readonly m: number; readonly price: number; readonly days: number; readonly supposed: boolean; readonly edges: readonly number[]; readonly balance: number; readonly way: readonly Step[] | null }

/** The line over the price at which the reading is ×1: an indicator like the others to the legend, the axis and the hands that pull a line. */
const BALANCE: Indicator = {
  id: COMPASS, group: 'curves', over: true, chain: [], btc: true, name: () => t('Compass balance'), short: () => t('Balance'), asks: () => t('At which price is the reading ×1?'), how: () => '',
  since: { at: null, by: '', sure: 'none' }, color: ['#4a5263', '#c6cddb'], say: readingText, make: () => ({ lines: [], read: new Float64Array(0) }),
};

/**
 * The Compass on the chart, for members: how far the price is from a balance of its own, as one reading a day. Its strip under the price, its balance
 * line over it, the ruler beside the axis and the dial in the bar are the same seven zones on the same scale, and they move together: over a day of
 * the past they say that day; over a price of the axis, or a row beside the strip, what a close there tonight would read; in the room right of today
 * what any price of a day to come would, where the strip's line runs on until then as if the price stood still. Without a pass nothing of it is asked for, held or drawn.
 */
export class CompassView implements StripArt, ChartGuest {
  readonly source: CompassSource | null;
  ahead = 0;
  get edge(): number { return this.drawn ? RULER_ROOM : 0; }
  /** Told when something else is shown: the dial in the bar, and the card while it is open. */
  readonly #listeners = new Set<() => void>();
  tell(f: () => void): () => void { this.#listeners.add(f); return () => { this.#listeners.delete(f); }; }
  #laid: Compass | null = null; #words: StripWords | null = null; #line: Ready | null = null; #rails: Float64Array[] | null = null;
  #row: Signal | null = null; #price: number | null = null; #aim: Place | null = null; #kept: Place | null = null;
  #rested = 0; #wait = 0; #still: { c: Compass; price: number; way: readonly Step[] } | null = null; #ring: ReturnType<typeof paintWay> | null = null; #grip: { x: number; y: number } | null = null; #strip: StripRoom | null = null; #card: HoverCard | null = null; #carded = false; #told = '';
  constructor(private page: MacroPage, private members: Members | null) {
    this.source = members ? new CompassSource(members) : null; const again = (): void => { if (page.shown) page.refresh(); else this.source?.want(); };
    this.source?.listen(again); members?.listen(again);
  }

  // ---- what there is ---------------------------------------------------------------------------------------------------------------

  /** Whether the coin has one and this page offers it: its dial stands in the bar, locked or not. */
  get offered(): boolean { return this.source !== null && this.page.coin === 'BTC'; }
  get state(): CompassState { return this.source?.state ?? 'locked'; }
  /** The Compass on the chart's days, cut where they are; null without a pass or a file. */
  get held(): Compass | null {
    const file = this.offered ? this.source!.file : null, { days } = this.page; if (!file || !days.n) return null;
    if (this.#laid?.file !== file || this.#laid.days !== days) { this.#laid = compassOn(file, days); this.#words = this.#line = this.#rails = null; }
    return this.#laid.last >= 0 ? this.#laid : null;
  }
  get on(): boolean { return this.offered && this.source!.open && this.page.settings.state.compass.on; }
  get drawn(): Compass | null { return this.on ? this.held : null; }
  /** Its balance line, for all that draws, names, measures by and pulls a line over the price. */
  get line(): Ready | null {
    const c = this.page.settings.state.compass.line ? this.drawn : null; if (!c) return null;
    return this.#line ??= { i: BALANCE, made: { lines: [{ key: 'compass|balance', name: t('Compass balance'), data: c.balance }], read: c.reading }, place: new Float64Array(0), since: c.curveSince };
  }
  strip(): ChartStrip | null { const c = this.drawn; return c ? { id: COMPASS, name: t('Compass'), color: '', data: c.reading, log: true, place: new Float64Array(0), marks: [], since: 0, say: readingText, art: this } : null; }
  set(patch: Partial<{ on: boolean; line: boolean; rails: boolean; stripes: boolean }>): void { const { settings } = this.page; settings.set({ compass: { ...settings.state.compass, ...patch } }); }

  /** The page draws again: what is due is asked for, and the chart keeps its room after today. */
  refresh(): void {
    this.source?.want(); if (!this.on || this.page.asOf !== null) { this.#kept = this.#aim = null; this.#row = null; }
    const to = this.on && this.page.asOf === null ? ROOM_DAYS : 0; if (to === this.ahead) return;
    // Where the chart stood at one of its spans it stands at it still, with the other room.
    const was = this.page.days.n ? this.page.spanNow() : null; this.ahead = to; if (was) this.page.span(was);
  }
  want(): void { this.source?.want(); }
  quiet(): void { this.#hush(); this.#aim = null; this.#row = null; this.#price = null; window.clearTimeout(this.#wait); this.#rested = 0; }
  /** Escape: the close supposed goes. */
  letGo(): boolean { if (!this.#kept) return false; this.#kept = null; this.page.chart.invalidateOver(); return true; }
  seePlus(at: HTMLElement): void { this.members?.seePlus(at); }

  // ---- what is shown ---------------------------------------------------------------------------------------------------------------

  /** Whether a close can be supposed: the chart ends today, in dollars. */
  #supposes(c: Compass): boolean { return this.on && this.page.asOf === null && c.last >= c.asOf && this.page.chart.flat === 0; }
  shown(): Shown | null {
    const c = this.held; if (!c) return null; const { file } = c, can = this.#supposes(c), price = this.#row ? this.#priceOf(c, this.#row) : this.#price;
    const here = this.page.day >= c.days.n - 1, place = price === null ? this.#aim ?? (here ? this.#kept : null) : null;
    if (can && (price !== null || place)) {
      const way = wayTo(c, place ? (place.at - file.asOf) / DAY : 0, place ? place.price : price!), end = way[way.length - 1];
      if (end) return { c, day: c.last, m: end.m, price: end.price, days: end.days, supposed: true, edges: edgesAhead(c, end.days), balance: end.days <= 1 ? file.tonight.balance : priceAhead(file.ahead, end.days, 1), way };
    }
    const day = toldDay(c, this.page.day), edges = day < 0 ? null : edgesOn(c, day); if (!edges) return null;
    return { c, day, m: c.reading[day]!, price: c.days.c[day]!, days: 0, supposed: false, edges, balance: day === c.asOf + 1 ? file.tonight.balance : c.balance[day]!, way: can && this.#kept ? wayTo(c, (this.#kept.at - file.asOf) / DAY, this.#kept.price) : null };
  }
  /** Today's price of a row, by a hair beyond it: there its signal comes, or may come again. */
  #priceOf(c: Compass, s: Signal): number | null { const k = SIGNALS.indexOf(s), { gives, again } = doorsToday(c), give = gives[k] ?? null, q = give ?? again[k] ?? null; return q === null ? null : q * (isLow(s) === (give !== null) ? 1 - 1e-7 : 1 + 1e-7); }
  /** The readings to come if the price stood still from now on. */
  #stillOf(c: Compass): readonly Step[] { const price = c.days.c[c.last]!; if (this.#still?.c !== c || this.#still.price !== price) this.#still = { c, price, way: wayTo(c, ROOM_DAYS, price) }; return this.#still.way; }

  /** The strip's heading: the day's reading, its zone and since when, or what is supposed first. */
  #head(s: Shown, narrow: boolean): StripNow['head'] {
    const { c } = s, zone = zoneName(zoneOf(s.m, c.file.levels)), read = readingText(s.m);
    if (s.supposed) {
      const later = s.days > Math.max(1, c.last - c.asOf), does = later ? null : closeDoes(c, s.price), names = (all: readonly Signal[]): string => all.map(signalName).join(', ');
      return [{ text: later ? t('If it goes evenly to {price} by {day}', { price: macroPrice(s.price), day: dayWords(c.file.asOf + s.days * DAY) }) : t('If today closed at {price}', { price: macroPrice(s.price) }), quiet: true }, { text: read }, { text: zone },
        ...(narrow || !does ? [] : does.gives.length ? [{ text: t('a new signal: {names}', { names: names(does.gives) }), quiet: true }] : does.frees.length ? [{ text: t('after it could come again: {names}', { names: names(does.frees) }), quiet: true }] : [])];
    }
    const stay = stayOn(c, s.day)!, way = directionOn(c, s.day), held = narrow ? null : holdingOn(c, s.day), then = held ? { day: dayWords(c.days.from + held.day * DAY), price: macroPrice(c.days.c[held.day]!), change: changeText(s.price / c.days.c[held.day]! - 1) } : null;
    return [{ text: `${t('Compass')} ${read}` }, { text: narrow ? zone : t('{zone}, day {n}', { zone, n: stay.days }) }, ...(way && !narrow ? [{ text: directionName(way), quiet: true }] : []), ...(then && held!.day < s.day ? [{ text: t('· signal {day} at {price}, {change} since', then), quiet: true }] : []), ...(s.day < c.curveSince && !narrow ? [{ text: t('worked out later: its curve was not public yet'), quiet: true }] : [])];
  }
  /** The four rows beside the strip, as they stood after the day shown or would after a close tonight: the price a signal waits for, or since when it has held. */
  rows(s: Shown): DoorRow[] {
    const { c } = s, { levels } = c.file, doors = doorsToday(c), past = !s.supposed && s.day <= c.asOf, tonight = !past && s.days <= Math.max(1, c.last - c.asOf), { by, given } = standingsOn(c, past ? s.day : c.asOf), does = s.supposed && tonight && !this.#row ? closeDoes(c, s.price) : null, beyond = (q: Signal, price: string): string => isLow(q) ? t('under {price}', { price }) : t('over {price}', { price });
    return SIGNALS.map((signal, k): DoorRow => {
      const was = by[k]!, level = levels[DOOR[signal]]!, inside = isLow(signal) ? s.m <= level : s.m >= level, gives = does?.gives.includes(signal), frees = does?.frees.includes(signal);
      const standing: Standing = !does ? was : gives ? 'active' : was === 'ready' || frees ? 'ready' : inside ? was === 'resetting' ? 'inside' : was : 'resetting', day = given[k]! >= 0 ? nearDay(c.days.from + given[k]! * DAY, c.days.from + s.day * DAY) : '';
      const text = gives ? t('new signal') : frees ? t('can come again') : standing === 'ready' ? beyond(signal, axisPrice((tonight ? doors.gives[k] : null) ?? s.edges[DOOR[signal]]!)) : !day ? '' : standing === 'active' ? t('since {day}', { day }) : t('last {day}', { day });
      return { signal, name: signalName(signal), text, standing };
    });
  }
  /** What a close at a price tonight would read and do, for the card of that price. */
  sayAt(price: number): InfoLine[] {
    const c = this.drawn, at = c && this.#supposes(c) ? wayTo(c, 0, price)[0] : undefined; if (!c || !at) return [];
    const does = closeDoes(c, price), names = (all: readonly Signal[]): string => all.map(signalName).join(', ');
    return [{ label: t('If today closed here'), text: `${t('Compass')} ${readingText(at.m)}, ${zoneName(zoneOf(at.m, c.file.levels))}`, rule: true }, ...(does.gives.length ? [{ text: t('It would be a new signal: {names}.', { names: names(does.gives) }), wrap: true }] : []), ...(does.frees.length ? [{ text: t('After it these signals could come again: {names}.', { names: names(does.frees) }), wrap: true }] : [])];
  }
  /** The pointer rests on a price of the axis: null when it leaves. */
  suppose(price: number | null): void { if (price === this.#price) return; this.#price = price; this.page.chart.invalidateOver(); }

  // ---- the strip (StripArt) --------------------------------------------------------------------------------------------------------

  height(chart: number, narrow: boolean): number { return narrow ? 78 : Math.round(Math.max(86, Math.min(116, chart * 0.145))); }
  paint(ctx: CanvasRenderingContext2D, r: StripRoom): void { const c = this.drawn; if (c) paintStrip(ctx, r, c, this.#words ??= this.#wordsOf(c)); }
  #wordsOf(c: Compass): StripWords {
    const risk = c.marks.filter(m => m.kind === 'risk' || m.kind === 'extreme').pop();
    return { crests: crestsOf(c, HALVINGS), held: heldOf(c), quiet: risk && c.last - risk.day > 730 ? { day: risk.day, text: t('last risk signal {day}', { day: dayWords(c.days.from + risk.day * DAY) }) } : null };
  }
  /** What follows the pointer, the strip first and then the plot over it (`over`): what the pointer is on is seen here. */
  follow(ctx: CanvasRenderingContext2D, r: StripRoom, q: Pointer | null): void {
    const c = this.drawn; if (!c) return; this.#strip = r; this.#see(q, r, c); const s = this.shown(); if (!s) return;
    const bay = bayOf(r, c.last); if (bay && (bay[0] >= r.plotW || !s.way || s.way.length < 2)) paintRows(ctx, r, c.file.levels, bay, this.rows(s), this.#row);
    paintStripOver(ctx, r, c, { day: s.day, m: s.m, head: this.#head(s, r.narrow), way: s.way, supposed: s.supposed, still: this.#supposes(c) && !(bay && bay[0] < r.plotW) ? { way: this.#stillOf(c), text: t('if the price stood still') } : null });
    const told = `${s.day}|${s.m}|${s.supposed}`; if (told !== this.#told) { this.#told = told; for (const f of [...this.#listeners]) f(); }
  }
  /** What the pointer is on: a row beside the strip, a signal's mark in it, or the room right of today. */
  #see(q: Pointer | null, r: StripRoom, c: Compass): void {
    const { chart } = this.page, inside = q !== null && q.region === 'strip' && q.y >= r.top && q.y < r.top + r.h, bay = inside ? bayOf(r, c.last) : null, { levels } = c.file; let row: Signal | null = null, said: InfoLine[] | null = null;
    if (q && bay && q.x >= bay[0] && q.x < bay[1]) { const at = rowsY(r, levels); row = SIGNALS.find(s => Math.abs(at[s] - q.y) <= 7.5) ?? null; if (row) said = this.#rowSays(c, row); }
    else if (q && inside) { const m = this.#markAt(c, r, q.x, q.y); if (m) said = this.#markSays(c, m); }
    this.#row = row; if (said && q) { const box = chart.over.getBoundingClientRect(); this.#carded = true; (this.#card ??= new HoverCard()).show(said, box.left + q.x, box.top + r.top + 8); } else this.#hush();
    const at = q && !q.touch && q.region === 'plot' && this.#supposes(c) && !this.#grip ? this.#placeAt(c, q.x, q.y) : null;
    if (!at || this.#kept) { this.#aim = null; this.#rested = 0; window.clearTimeout(this.#wait); return; }
    if (!this.#rested) { this.#rested = performance.now(); this.#wait = window.setTimeout(() => chart.invalidateOver(), DWELL_MS + 12); }
    this.#aim = performance.now() - this.#rested >= DWELL_MS ? at : null;
  }
  #hush(): void { if (this.#carded) { this.#carded = false; this.#card?.hide(); } }
  /** The day and price of a point right of today, as far as the file reaches; null on the days there are. */
  #placeAt(c: Compass, x: number, y: number): Place | null {
    const { chart } = this.page, { days } = c.file.ahead, at = c.days.from + Math.floor((chart.view.tOf(x, chart.plotW) - c.days.from) / DAY) * DAY;
    return at >= c.days.from + c.days.n * DAY && x < chart.plotW && y >= 0 && y < chart.plotH ? { at: Math.min(at, c.file.asOf + days[days.length - 1]! * DAY), price: round(chart.view.pOf(y, chart.plotH)) } : null;
  }
  #markAt(c: Compass, r: StripRoom, x: number, y: number): Compass['marks'][number] | null {
    const at = stripY(r, c.file.levels); let best: Compass['marks'][number] | null = null, off = 9;
    for (const m of c.marks) { if (m.kind === 'up' || m.kind === 'down') continue; const d = Math.hypot(r.view.xOf(c.days.from + (m.day + 0.5) * DAY, r.plotW) - x, pegY(m.kind, c.file.levels, at) - y); if (d < off) { off = d; best = m; } }
    return best;
  }
  #rowSays(c: Compass, s: Signal): InfoLine[] {
    const k = SIGNALS.indexOf(s), doors = doorsToday(c), low = isLow(s), { by, given } = standingsOn(c, c.asOf), day = given[k]!, gives = doors.gives[k] ?? null, again = doors.again[k] ?? null;
    return [{ text: t('Signal: {name}', { name: signalName(s) }), bold: true }, ...(day >= 0 ? [{ label: t('Last given'), text: `${dayWords(c.days.from + day * DAY)}, ${macroPrice(c.days.c[day]!)}` }] : []),
      ...(gives !== null ? [{ text: low ? t('It comes if today closes under {price}.', { price: macroPrice(gives) }) : t('It comes if today closes over {price}.', { price: macroPrice(gives) }), rule: true, wrap: true }] : again !== null ? [{ text: low ? t('It can come again once a day has closed over {price}.', { price: macroPrice(again) }) : t('It can come again once a day has closed under {price}.', { price: macroPrice(again) }), rule: true, wrap: true }] : by[k] === 'inside' ? [{ text: t('The reading is in its zone, but the signal was not let go of before.'), rule: true, wrap: true }] : []),
      { text: t('It marks the day the reading enters the zone, not the lowest or highest day.'), color: 'muted', wrap: true }];
  }
  /** What followed a signal, as the case it is. */
  #markSays(c: Compass, m: Compass['marks'][number]): InfoLine[] {
    const { days } = c, low = isLow(m.kind as Signal), f = followedBy(days, m.day, low);
    return [{ text: `${signalName(m.kind as Signal)} · ${dayWords(days.from + m.day * DAY)}`, bold: true }, { label: t('Close that day'), text: macroPrice(f.price) }, { label: f.over ? t('A year later') : t('Now'), text: changeText(f.change), rule: true },
      ...(f.farDays > 0 ? [{ label: low ? t('Lowest close in between') : t('Highest close in between'), text: `${changeText(f.far)}, ${tn(f.farDays, '{n} day later', '{n} days later')}` }] : []), ...(m.known ? [] : [{ text: t('Worked out later: its rules were written on {day}.', { day: dayWords(c.file.rulesSince) }), color: 'muted' as const, wrap: true }])];
  }

  // ---- over the plot (ChartGuest) --------------------------------------------------------------------------------------------------

  behind(ctx: CanvasRenderingContext2D, r: GuestRoom): void { const c = this.drawn, s = this.page.settings.state.compass; if (!c) return; if (s.stripes) paintStripes(ctx, r, c); if (s.rails) paintRails(ctx, r, c, this.#rails ??= railsOn(c)); }
  over(ctx: CanvasRenderingContext2D, r: GuestRoom): void {
    const s = this.drawn ? this.shown() : null; this.#ring = null; if (!s) return; const { c } = s; paintRuler(ctx, r, s.edges, s.balance, s.supposed);
    if (this.#row && s.supposed) paintDoor(ctx, r, s.price, ENTERS[this.#row], macroPrice(s.price));
    if (!s.way || s.way.length < 2) return; const end = s.way[s.way.length - 1]!, touch = !!this.page.chart.pointer?.touch || r.narrow;
    this.#ring = paintWay(ctx, r, c, s.way, [`${readingText(end.m)} · ${zoneName(zoneOf(end.m, c.file.levels))}`, t('{price} on {day}, by an even way', { price: macroPrice(end.price), day: dayWords(c.file.asOf + end.days * DAY) })], this.#kept !== null, touch);
  }
  #onRing(x: number, y: number, touch: boolean): boolean { return this.#kept !== null && this.#ring !== null && Math.hypot(this.#ring.x - x, this.#ring.y - y) <= (touch ? 24 : 12); }
  #inLabel(x: number, y: number): 'off' | 'on' | null { const b = this.#kept ? this.#ring?.box : null; return !b || x < b.x || x > b.x + b.w || y < b.y || y > b.y + b.h ? null : x > b.x + b.w - 22 && y < b.y + 22 ? 'off' : 'on'; }
  grab(x: number, y: number, touch: boolean): boolean { if (!this.#onRing(x, y, touch)) return false; this.#grip = { x: this.#ring!.x - x, y: this.#ring!.y - y }; return true; }
  pull(x: number, y: number): void {
    const c = this.drawn, g = this.#grip, { chart } = this.page; if (!c || !g) return; const v = chart.view, first = c.days.from + c.days.n * DAY, { days } = c.file.ahead;
    const at = c.days.from + Math.floor((v.tOf(x + g.x, chart.plotW) - c.days.from) / DAY) * DAY; this.#kept = { at: Math.max(first, Math.min(at, c.file.asOf + days[days.length - 1]! * DAY)), price: round(v.pOf(Math.max(1, Math.min(chart.plotH - 1, y + g.y)), chart.plotH)) };
  }
  drop(): void { this.#grip = null; }
  click(x: number, y: number, touch: boolean): boolean {
    const c = this.drawn, { chart } = this.page, r = this.#strip; if (!c) return false;
    const label = this.#inLabel(x, y); if (label) { if (label === 'off') this.letGo(); return true; } if (this.#onRing(x, y, touch)) return true;
    if (r && y >= r.top && y < r.top + r.h) { const m = x < r.plotW ? this.#markAt(c, r, x, y) : null; if (m) { const at = c.days.from + m.day * DAY; chart.go(at - 500 * DAY, at + 700 * DAY); } return m !== null; }
    const at = this.#supposes(c) ? this.#placeAt(c, x, y) : null; if (!at) return false; this.#kept = at; this.#aim = null; chart.invalidateOver(); return true;
  }
  cursor(x: number, y: number): string { return this.#inLabel(x, y) === 'off' ? 'pointer' : this.#onRing(x, y, false) ? this.#grip ? 'grabbing' : 'grab' : ''; }
  /** Whether the reading shown is of a day not over yet. */
  open(s: Shown): boolean { return !s.supposed && openDay(s.c, s.day); }
}
