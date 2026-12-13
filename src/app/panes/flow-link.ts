import type { Liquidation } from '../../shared/liquidations.ts';
import type { Print } from '../prints.ts';
import { FLOW_HOVER_MAX, FLOW_MORE_MAX, isLiquidationOf, isOrderOf, type FlowLit, type FlowPick } from '../size-history/chart-link.ts';

/** A market order or a liquidation where the map drew it, or would: its centre and its radius (a diamond's half-diagonal), in plot pixels. */
export type LinkedMark = { x: number; y: number; r: number } & ({ print: Print; liq?: undefined } | { liq: Liquidation; print?: undefined });

/** What the map knows as it draws its pointer's layer: the marks it drew, and where one it did not draw would stand. */
export interface LinkScene {
  pick: FlowPick | null;
  /** The marks drawn at rest of the kind the pick is of: a new list each time the map is drawn, the same one between. */
  drawn(pick: FlowPick): readonly LinkedMark[];
  /** Every one the page holds of that kind, in time order. */
  held(pick: FlowPick): readonly (Print | Liquidation)[];
  /** Whether the layer's settings and the venues let one through, and all that answer depends on as a key. Those they leave out are not counted either. */
  allows(pick: FlowPick, item: Print | Liquidation): boolean;
  rule(pick: FlowPick): string;
  /** Where one stands on the map as drawn now, or null: out of view. */
  place(pick: FlowPick, item: Print | Liquidation): { x: number; y: number; r: number } | null;
  hidden(pick: FlowPick): FlowLit['hidden'];
}

/** How long the other marks take to step back, and to come forward again. */
const EASE_MS = 110;
/** How long nothing to light is waited for before the others come forward: a pointer passing an empty bar, or the gap between two rows, changes nothing. */
const GRACE_MS = 130;
/** How long a pointer rests on a bar the page holds no order of before the recording is asked for its largest, once, and the longest candle it is asked for. */
const REST_MS = 300, REST_SPAN_MS = 4 * 3_600_000;
/** How many candles' orders read are kept, and how many of one are gone through for those to draw. */
const READS_MAX = 12, TOP_MAX = 2_000;
/** A reading that failed is tried again after this while its bar is still the one read. */
const RETRY_MS = 15_000;

/** Whether a mark is a market order, rather than a liquidation. */
export const isPrint = (item: Print | Liquidation): item is Print => item.side === 'buy' || item.side === 'sell';

/** The first of `items` (in time order) at or after `t`. */
function firstAt(items: readonly { t: number }[], t: number): number {
  let lo = 0, hi = items.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (items[mid]!.t < t) lo = mid + 1; else hi = mid; }
  return lo;
}

interface Read { orders: readonly Print[]; state: 'reading' | 'failed' | 'part' | 'ready'; whole: boolean; /** When the last of them was. */ last: number }
interface BarList { pick: FlowPick; rule: string; first: number; end: number; /** Its first and last held: another load of the window can hold as many. */ ends: readonly unknown[]; read: Read | null; state: string; top: readonly (Print | Liquidation)[]; of: number | null }
interface Found { marks: LinkedMark[]; of: number | null }

/**
 * The marks of the Flow history bar pointed at or clicked, found among what the map has drawn and what the page holds, and drawn again in the pointer's
 * layer, so a pointer moving from bar to bar never draws the map: the map itself is drawn again only while the other marks step back or come
 * forward (`back`), which stays as it is from one bar to the next. A frame in which nothing of this changed works nothing out. No mark moves or changes
 * its size; with reduced motion the step is at once. Pure but for the clock and the timers it is given (tests/app-flow-link.test.mts).
 */
export class FlowLink {
  #marks: LinkedMark[] = [];
  /** The bar the marks are of, the last that had any, with what was read of it: drawn on while the others come forward. */
  #of: { pick: FlowPick; read: Read | null } | null = null;
  #ease = { from: 0, to: 0, at: -Infinity };
  #emptySince: number | null = null;
  #rest: { pick: FlowPick; at: number } | null = null;
  #reads = new Map<string, Read>();
  #list: BarList | null = null;
  #memo: { drawn: unknown; list: unknown; found: Found } | null = null;
  #said = '';
  #told: FlowPick | null = null;

  constructor(private readonly host: {
    /** The market orders of a stretch from a size up: all of them (`whole`), or its largest in one question. */
    read(from: number, to: number, minUsd: number, whole: boolean): Promise<{ prints: Print[]; whole: boolean }>;
    /** The smallest order the bubbles show. */
    floor(): number;
    coin(): string;
    /** The whole map has to be drawn again, or the pointer's layer alone, at the next frame or after `ms`. */
    redraw(): void;
    again(ms?: number): void;
    told(pick: FlowPick | null, lit: FlowLit): void;
    still(): boolean;
    now(): number;
  }) {}

  /** How far the other marks have stepped back: 0 not at all, 1 all the way. */
  get back(): number {
    const { from, to, at } = this.#ease, k = Math.max(0, Math.min(1, (this.host.now() - at) / EASE_MS));
    return from + (to - from) * k * (2 - k);
  }
  get marks(): readonly LinkedMark[] { return this.#marks; }

  #aim(to: number): void {
    if (this.#ease.to === to) return;
    const still = this.host.still();
    this.#ease = { from: still ? to : this.back, to, at: still ? -Infinity : this.host.now() };
    this.host.redraw();
  }

  /** The marks of the pick as the map stands now. Called as the pointer's layer is drawn, after the map where both are. */
  find(scene: LinkScene): void {
    const { pick } = scene, now = this.host.now(), hidden = pick ? scene.hidden(pick) : null, orders = pick?.kind === 'orders' && hidden === null;
    let read = pick && orders ? pick.held ? this.#read(pick, true) : this.#known(pick) : null, found: Found = pick ? this.#marksOf(scene, pick, read) : { marks: [], of: null }, waiting = false;
    // Pointed at, and the page holds none of its orders: a pointer that rests there asks the recording once.
    if (pick && orders && !pick.held && !read && !found.marks.length && pick.to - pick.from <= REST_SPAN_MS) {
      if (this.#rest?.pick !== pick) { this.#rest = { pick, at: now }; this.host.again(REST_MS); }
      if (now - this.#rest.at >= REST_MS) read = this.#read(pick, false); else waiting = true;
    } else if (this.#rest?.pick !== pick) this.#rest = null;
    if (found.marks.length) {
      this.#marks = found.marks; this.#of = { pick: pick!, read }; this.#emptySince = null;
      this.#aim(1);
    } else if (this.#of) {
      // Nothing to light here: the last bar's stay as the others come forward, unless another bar's take their place meanwhile. A bar clicked waits for its reading.
      this.#marks = this.#marksOf(scene, this.#of.pick, this.#of.read).marks;
      if (pick?.held && read?.state === 'reading') this.#emptySince = null;
      else if ((this.#emptySince ??= now) + GRACE_MS > now && !this.host.still()) this.host.again(this.#emptySince + GRACE_MS - now);
      else this.#aim(0);
      if (this.#ease.to === 0 && this.back <= 0) { this.#of = null; this.#marks = []; this.#emptySince = null; }
    }
    if (this.back !== this.#ease.to) this.host.redraw();
    const unread = pick !== null && orders && !pick.held && !read && !waiting && !found.marks.length;
    const lit: FlowLit = { shown: found.marks.length, of: found.of, hidden, state: waiting ? 'reading' : unread ? 'part' : read?.state ?? 'ready' };
    const said = `${lit.shown}|${lit.of}|${lit.hidden}|${lit.state}`;
    if (pick !== this.#told || said !== this.#said) { this.#told = pick; this.#said = said; this.host.told(pick, lit); }
  }

  /** A bar's own that the page knows of, the largest first: in its books, and in the candle's own reading; and how many a clicked bar has in all. */
  #listOf(scene: LinkScene, pick: FlowPick, read: Read | null): BarList {
    const items = scene.held(pick), first = firstAt(items, pick.from), end = firstAt(items, pick.to), state = read?.state ?? '', rule = scene.rule(pick), was = this.#list;
    if (was && was.pick === pick && was.rule === rule && was.first === first && was.end === end && was.ends[0] === items[first] && was.ends[1] === items[end - 1] && was.read === read && was.state === state) return was;
    const mine = (item: Print | Liquidation): boolean => (isPrint(item) ? isOrderOf(pick, item) : isLiquidationOf(pick, item)) && scene.allows(pick, item), top: (Print | Liquidation)[] = [];
    let later = 0, all = 0;
    for (let i = first; i < end; i++) { const item = items[i]!; if (mine(item)) { top.push(item); if (read && item.t > read.last) later++; } }
    const book = top.length;
    for (const order of read?.orders ?? []) if (mine(order)) { all++; top.push(order); }
    top.sort((a, b) => b.usd - a.usd);
    // The liquidations' book holds every one of them; the orders are counted only where the whole candle was read, with what came after.
    const of = !pick.held ? null : pick.kind === 'liquidations' ? book : state === 'ready' ? all + later : null;
    return this.#list = { pick, rule, first, end, ends: [items[first], items[end - 1]], read, state, top: top.slice(0, TOP_MAX), of };
  }

  #marksOf(scene: LinkScene, pick: FlowPick, read: Read | null): Found {
    if ((pick.kind !== 'orders' && pick.kind !== 'liquidations') || scene.hidden(pick) !== null) return { marks: [], of: null };
    const drawn = scene.drawn(pick), list = this.#listOf(scene, pick, read);
    if (this.#memo && this.#memo.drawn === drawn && this.#memo.list === list) return this.#memo.found;
    const key = (item: Print | Liquidation): string => `${item.t}|${item.id}|${item.price}|${item.usd}`;
    const marks = drawn.filter(m => m.print ? isOrderOf(pick, m.print) : isLiquidationOf(pick, m.liq)), has = new Set(marks.map(m => key(m.print ?? m.liq))), most = marks.length + (pick.held ? FLOW_MORE_MAX : FLOW_HOVER_MAX);
    for (const item of list.top) {
      if (marks.length >= most) break;
      const k = key(item);
      if (has.has(k)) continue;
      has.add(k);
      const at = scene.place(pick, item);
      if (at) marks.push(isPrint(item) ? { ...at, print: item } : { ...at, liq: item });
    }
    const found = { marks, of: list.of };
    this.#memo = { drawn, list, found };
    return found;
  }

  #key(pick: FlowPick): string { return `${this.host.coin()}|${pick.from}|${pick.to}|${Math.max(pick.min, this.host.floor())}`; }
  /** What was read of a bar before, if anything. */
  #known(pick: FlowPick): Read | null { return this.#reads.get(this.#key(pick)) ?? null; }
  /** A candle's orders from the bar's smallest up, read once and kept: the page holds only the largest of a wide window. A click asks for all of them. */
  #read(pick: FlowPick, whole: boolean): Read {
    const key = this.#key(pick), held = this.#reads.get(key);
    if (held && (held.whole || !whole || held.state === 'ready')) return held;
    const mine: Read = { orders: held?.orders ?? [], state: 'reading', whole, last: held?.last ?? 0 };
    this.#reads.delete(key); this.#reads.set(key, mine);
    for (const old of this.#reads.keys()) { if (this.#reads.size <= READS_MAX) break; this.#reads.delete(old); }
    this.host.read(pick.from, pick.to, Math.max(pick.min, this.host.floor()), whole).then(r => { mine.orders = r.prints; mine.last = r.prints.reduce((t, p) => Math.max(t, p.t), 0); mine.state = r.whole ? 'ready' : 'part'; this.host.again(); }, () => {
      mine.state = 'failed'; this.host.again();
      setTimeout(() => { if (this.#reads.get(key) === mine) { this.#reads.delete(key); this.host.again(); } }, RETRY_MS);
    });
    return mine;
  }

  /** The lit mark nearest a point, if the point is on it. */
  at(x: number, y: number): LinkedMark | null {
    if (this.#ease.to === 0) return null;
    let best: LinkedMark | null = null, near = Infinity;
    for (const m of this.#marks) {
      const d = m.liq ? Math.abs(m.x - x) + Math.abs(m.y - y) : Math.hypot(m.x - x, m.y - y);
      if (d <= m.r + 3 && d < near) { best = m; near = d; }
    }
    return best;
  }
}

/**
 * Draw the lit marks: the orders of one candle stand almost on top of each other, and a ring around each would make one blot over their colours, so
 * there is one outline around them all, the smaller drawn over the larger. `mark` draws what a mark carries (its exchange's sign, its size).
 */
export function paintLinked(ctx: CanvasRenderingContext2D, marks: readonly LinkedMark[], k: number, p: { text: string; panel: string; bid: string; ask: string }, mark: (m: LinkedMark) => void): void {
  if (!marks.length || k <= 0) return;
  const path = (m: LinkedMark, r: number): void => {
    ctx.beginPath();
    if (m.liq) { ctx.moveTo(m.x, m.y - r); ctx.lineTo(m.x + r, m.y); ctx.lineTo(m.x, m.y + r); ctx.lineTo(m.x - r, m.y); ctx.closePath(); } else ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
  };
  const order = [...marks].sort((a, b) => b.r - a.r);
  ctx.save();
  ctx.globalAlpha = k; ctx.fillStyle = p.text;
  for (const m of order) { path(m, m.r + (m.liq ? 3 : 2)); ctx.fill(); }
  ctx.strokeStyle = p.panel; ctx.lineWidth = 1;
  for (const m of order) {
    const buys = m.liq ? m.liq.side === 'short' : m.print.side === 'buy';
    ctx.globalAlpha = k; ctx.fillStyle = buys ? p.bid : p.ask; path(m, m.r); ctx.fill();
    ctx.globalAlpha = 0.8 * k; ctx.stroke();
    ctx.globalAlpha = k; mark(m);
  }
  ctx.restore();
}
