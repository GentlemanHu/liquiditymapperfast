import type { Store } from '../store.ts';
import type { View } from '../view.ts';
import { el } from '../dom.ts';
import { HoverCard } from '../hovercard.ts';
import { addTune } from '../pane-tune.ts';
import { helpButton } from '../help.ts';
import { t } from '../i18n.ts';
import { setTip } from '../tip.ts';
import { segmented, sizeControl } from '../ui.ts';
import { SIZE_MAX_USD } from '../sizes.ts';
import { togglePlus } from '../plus/panel.ts';
import { pageNow, replaying } from '../replay/clock.ts';
import { inCoins } from '../units.ts';
import { wrapText } from '../text-fit.ts';
import { DAY_MS, dayText } from '../positions/format.ts';
import { MIN_SIZES, UNLABELLED_SAID, blockAt, countScale, entryHistogram, leadOf, shownEnd, type BlockBar, type PositionsGroup } from '../positions/model.ts';
import { PositionsInspector, blockCard, blockLines, blockTable, blockTime, countText } from '../positions/inspector.ts';
import { GroupsPanel, groupsButtonText } from '../positions/groups-panel.ts';
import { groupChoices, minSizeTip } from '../positions/toggle.ts';
import type { Positions } from '../positions/positions.ts';
import type { GroupFlows } from '../group-flows.ts';
import { TimePane, setText } from './lower-panes.ts';
import { PaneTable, type TablePlace } from './pane-table.ts';
import { AXIS_W, leftGutter, type HeatPane } from './heat-pane.ts';

/** The pane's title for each group: whose new positions it counts. */
function titleOf(group: PositionsGroup): string {
  return group === 'profitable' ? t('+PnL traders\' new positions, per 6 hours') : group === 'losing' ? t('−PnL traders\' new positions, per 6 hours') : t('Everyone\'s new positions, per 6 hours');
}
const two = (n: number): string => String(n).padStart(2, '0');
const utcClock = (t: number): string => { const d = new Date(t); return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`; };

/**
 * The +PnL positions' pane (under the tiers; owner's go-ahead, 2026-12-02), under the map on its time axis: for each 6-hour UTC block, a pair
 * of bars from a zero line, the longs' rising in the buy colour and the shorts' falling in the sell colour (new longs buy, new shorts sell).
 * A bar's outline counts the positions first seen open in the block, its fill those still open at the day's end, on one count scale for the
 * view; today's blocks are provisional (still open at the latest snapshot: dashed and lighter, said beside them with the snapshot's time).
 * A day without files is a gap; a day the record saw only in part says so quietly.
 *
 * Hovering a block lights its dots on the map and dims the rest; a click pins it, Esc lets it go, and the arrow keys step through the blocks
 * while one is pinned. With Table on (the default) the pane says a block's figures in a table (pane-table.ts): the pinned block's, else the one
 * under the pointer, here or on the map, else the newest in view. Pointing at its Longs or Shorts lights that side's bars here and its dots
 * on the map (the pinned block's, else every one), as the Depth pane's rows light their band (Karl, 2026-12-07). With Table off, or where no
 * table fits, the hovered block has the pop-up every pane has at the pointer, and a pinned one its inspector (inspector.ts). Shown while the
 * Chart deck's "+PnL positions" is on, on a desktop.
 */
export class PositionsPane extends TimePane {
  protected override crossY = false;
  readonly #inspector = new PositionsInspector();
  readonly #card = new HoverCard();
  readonly #tableBox = el('input', { type: 'checkbox' });
  /** A block's figures on the pane. Its rows are pointed at (lit, with their side on the map) and not pressed. */
  readonly #table = new PaneTable({ canvas: this.canvas, left: () => leftGutter(this.store.state), rangeGesture: () => this.rangeGesture, invalidate: () => this.invalidate(), defer: fn => this.deferOverlay(fn), holdTap: true }, () => {});
  /** Where the table was last drawn (a click on any of it, its lines too, is not one on the blocks under it), and when a finger last tapped a row. */
  #place: TablePlace | null = null;
  #tappedAt = -Infinity;
  /** The page's reading as a finger's tap on a row found it: another (a tap on the map, or on another pane) lets the row go. */
  #tapHover: Store['state']['hover'] | undefined;
  readonly #title = el('strong', { class: 'pos-title' });
  readonly #legend = el('span', { class: 'readout pos-legend' });
  readonly #seg = el('span', { class: 'pos-groups' });
  readonly #plusLink = el('button', { type: 'button', class: 'pos-plus-link', textContent: t('See what Plus adds'), hidden: true });
  readonly #groupsBtn = el('button', { type: 'button', class: 'pos-groups-btn', textContent: t('Groups'), hidden: true });
  readonly #groupsPanel: GroupsPanel | null;
  #group: PositionsGroup | null = null;
  /** The blocks of the days last painted: the one list the hover's hit test and the click's both read. */
  #bars: BlockBar[] = [];
  /** The block pinned by a click (its start), or null. */
  #pinned: number | null = null;
  /** The block the pointer rests on from a drag just made: not lit until it leaves it. */
  #quiet: number | null = null;

  constructor(host: HTMLElement, store: Store, view: View, private readonly heat: HeatPane, private readonly positions: Positions, private readonly groupFlows: GroupFlows | null = null) {
    super(host, store, view, 'positions');
    this.#groupsPanel = groupFlows ? new GroupsPanel(positions, groupFlows) : null;
    setTip(this.#title, t('Per 6-hour UTC block: the outline counts the positions first seen open in the block, the fill those still open when the day ended (today: at the latest snapshot), longs up and shorts down. Hover a block to light its positions on the chart.'));
    this.#plusLink.addEventListener('click', () => { togglePlus(this.#plusLink); });
    this.#groupsBtn.addEventListener('click', () => { this.#groupsPanel?.toggle(this.#groupsBtn); });
    // The "?" after the title, as every pane has it; the legend gives way first (its own style), the choice and the "?" stay.
    const table = el('label', { class: 'ctl', tip: t('The block\'s figures in a table on the pane: the positions seen open, those still open and the share still open (Held). Point at Longs or Shorts to light that side.') }, this.#tableBox, t('Table'));
    this.#tableBox.checked = positions.prefs.value.table;
    this.#tableBox.onchange = () => { positions.prefs.set({ table: this.#tableBox.checked }); };
    // The smallest position the chart's dots show: the button's panel holds the same.
    const size = sizeControl(t('Smallest position'), { sign: '≥', value: positions.prefs.value.minUsd, presets: MIN_SIZES, min: 1, max: SIZE_MAX_USD, none: t('any') }, minUsd => { positions.prefs.set({ minUsd }); });
    const sizes = el('label', { class: 'ctl', tip: minSizeTip() }, t('Size'), size.root);
    positions.prefs.subscribe(() => { size.set(positions.prefs.value.minUsd); });
    this.head.append(this.#title, helpButton('positions'), this.#seg, this.#legend, this.#plusLink, sizes, this.#groupsBtn, table);
    addTune(this.head, [sizes, this.#groupsBtn, table], t('+PnL positions'), { fold: true });
    this.#inspector.onClose = () => { this.#pin(null); };
    // Other traders, or the layer switched: the block pinned goes; the Table switch leaves it.
    let shown = `${positions.prefs.value.on}|${positions.prefs.value.group}`;
    positions.prefs.subscribe(() => { const v = positions.prefs.value, next = `${v.on}|${v.group}`; if (next !== shown) { shown = next; this.#pinned = null; } this.invalidate(); });
    // A click on a block pins it (another click, or one beside the blocks, lets it go); not the end of a drag that moved the axis. The same
    // hit test as the hover's (`blockAt`: half-open at the 6-hour boundaries, today's clipped to its shown part), so both pick one block.
    this.canvas.addEventListener('click', e => {
      if (this.rangeGesture) return;
      const x = e.clientX - this.canvas.getBoundingClientRect().left - leftGutter(this.store.state);
      const tapped = performance.now() - this.#tappedAt < 800; // the click a tap on a row ends in
      this.#tappedAt = -Infinity;
      if (tapped || this.#onTable(x, e.clientY - this.canvas.getBoundingClientRect().top)) return;
      // The pointer read as the hover reads it (TimePane): nothing left of the plot, the plot's right edge over the count axis.
      const hit = x < 0 ? null : blockAt(this.#bars, this.view.tOf(Math.min(x, this.plotW), this.plotW), pageNow());
      this.#pin(hit && hit.start !== this.#pinned ? hit.start : null);
    });
    // Left of the plot the panes read nothing and ask no pane (TimePane): a row lit a moment before goes dark there too.
    this.canvas.addEventListener('pointermove', e => { if (e.pointerType !== 'touch' && e.clientX - this.canvas.getBoundingClientRect().left < leftGutter(this.store.state)) this.#table.release(); });
    document.addEventListener('keydown', e => {
      const at = document.activeElement; // a checkbox just ticked keeps the focus and has no use for these keys
      const field = (at instanceof HTMLInputElement && at.type !== 'checkbox') || at instanceof HTMLSelectElement || at instanceof HTMLTextAreaElement;
      if (this.#pinned === null || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || field || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') { this.#pin(null); e.preventDefault(); return; }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const bars = this.positions.days().flatMap(d => d.bars), i = bars.findIndex(b => b.start === this.#pinned), next = bars[i + (e.key === 'ArrowLeft' ? -1 : 1)];
      if (i >= 0 && next) { this.#pin(next.start); e.preventDefault(); }
    });
    // Today's files are read again every five minutes while the pane is drawn: drawn again each minute while shown, so a quiet page asks too.
    window.setInterval(() => { if (this.positions.shown && document.visibilityState === 'visible') this.invalidate(); }, 60_000);
  }

  /** Whether a point (plot coordinates) is on the table as drawn: its rows, its foot and the lines under them. */
  #onTable(x: number, y: number): boolean {
    const at = this.#place;
    return at !== null && x >= at.left && x <= at.left + Math.max(at.width, at.summaryW) && y >= at.y0 && y <= at.y0 + at.height + at.summaryH;
  }
  #pin(start: number | null): void { this.#pinned = start; this.invalidate(); }

  /** Let go of the inspector and the lit block (the pane is hidden, or covered by a maximized one). */
  protected override undrawn(): void { this.#table.clear(); this.#table.release(); this.#card.hide(); this.#inspector.hide(); this.#groupsPanel?.close(); this.positions.setActive(null); }
  protected override pinChanged(): void { this.#table.release(); }
  /** A finger on Longs or Shorts lights that side until a tap elsewhere, as pointing at it does. */
  protected override claimTap(p: { x: number; y: number }): boolean {
    const on = this.#table.tap(p) || this.#onTable(p.x, p.y); // its titles, foot and lines too: not the block under them
    if (on) { this.#tappedAt = performance.now(); this.#tapHover = this.store.state.hover; this.invalidate(); }
    return on;
  }
  protected override ownsPoint(x: number): boolean {
    const owns = this.#table.owns(x, this.pointer);
    if (owns) this.canvas.style.cursor = ''; // its rows are only pointed at
    return owns;
  }

  /** The header for the chosen group: its title, the choice of traders, the legend. */
  #header(group: PositionsGroup): void {
    if (this.#group === group) return;
    this.#group = group;
    setText(this.#title, titleOf(group));
    this.#seg.replaceChildren(segmented(groupChoices(), group, g => { this.positions.prefs.set({ group: g as PositionsGroup }); }));
  }
  /**
   * The header's line: the legend (`trouble` null; with a smallest size set, that the bars count every one), a reading's trouble in its place, or nothing (false: the pane says why it draws nothing);
   * then today's note where the plot had no room for it. Written only when it changes.
   */
  #legendOf(trouble: string | null | false, today: string | null = null): void {
    const every = this.positions.prefs.value.minUsd > 0 ? t('the bars count every size') : null;
    const key = `${trouble === false ? '\u0000' : trouble ?? ''}|${today ?? ''}|${every ?? ''}|${t('longs')}`;
    if (this.#legend.dataset.key === key) return;
    this.#legend.dataset.key = key;
    // The mock's key: the sides by their marks and colours, then an outline's swatch and a fill's, each with what it counts.
    const legend = trouble === false ? [] : trouble ? [trouble] : [el('span', { class: 'c-buy', textContent: `▲ ${t('longs')}` }), ' ', el('span', { class: 'c-sell', textContent: `▼ ${t('shorts')}` }),
      el('i', { class: 'pos-sw outline' }), t('outline: seen open in the block'), el('i', { class: 'pos-sw fill' }), t('fill: still open when the day ended'), ...(every ? [` · ${every}`] : [])];
    this.#legend.replaceChildren(...legend, ...(today && trouble !== false ? [el('i', { class: 'pos-sw today' }), today] : []));
  }

  #message(text: string): void {
    const { ctx } = this, lines = wrapText(line => ctx.measureText(line).width, text, Math.max(40, this.plotW - 24), this.h >= 56 ? 3 : 2);
    ctx.save(); ctx.fillStyle = this.palette.muted; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    lines.forEach((line, i) => ctx.fillText(line, 12, this.h / 2 + (i - (lines.length - 1) / 2) * 14)); ctx.restore();
  }

  protected draw(): void {
    const pos = this.positions, prefs = pos.prefs.value;
    this.#header(prefs.group);
    this.#table.clear(); this.#place = null;
    if (this.#tapHover !== undefined && this.#tapHover !== this.store.state.hover) { this.#tapHover = undefined; this.#table.release(); }
    if (this.#tableBox.checked !== prefs.table) this.#tableBox.checked = prefs.table;
    this.#bars = [];
    const noLink = pos.absent !== 'locked' && pos.source.load() !== 'refused';
    if (this.#plusLink.hidden !== noLink) this.#plusLink.hidden = noLink;
    this.#syncGroupsButton();
    const absent = pos.absent;
    if (absent || !pos.shown) {
      this.#legendOf(false);
      this.#message(absent === 'replay' ? t('+PnL positions show the live market only.')
        : t('The +PnL positions are part of Plus.'));
      this.#settle(null);
      return;
    }
    const v = this.view, pw = this.plotW;
    pos.source.want(v.t0, v.t1);
    const load = pos.source.load(), days = pos.days();
    if (load === 'refused') { this.#legendOf(false); this.#message(t('The server did not accept this browser\'s Plus. Plus is checked again shortly.')); this.#settle(null); return; }
    const inView = days.filter(d => d.dayStart + DAY_MS > v.t0 && d.dayStart < v.t1);
    if (!inView.length) {
      this.#legendOf(false);
      this.#message(load === 'loading' || load === 'idle' ? t('Loading…') : load === 'not-ready' ? t('The positions are not ready yet on the server. They are asked for again shortly.')
        : load === 'failed' ? t('The positions could not be read. They are asked for again in a minute.') : t('No positions in this view.'));
      this.#settle(null);
      return;
    }
    // One line a frame: a reading's trouble in the legend's place, then today's note where the plot had no room for it.
    const todayNote = this.#paint(inView, pw);
    this.#legendOf(load === 'not-ready' ? t('Some days are not ready yet on the server.') : load === 'failed' ? t('Some days could not be read. They are asked for again in a minute.') : null, todayNote);
  }

  /** The blocks in view, the scale and the notes on the plot; today's note when the plot had no room for it (for the header's line), else null. */
  #paint(days: ReturnType<Positions['days']>, pw: number): string | null {
    const { ctx, palette: p, view: v, h } = this, now = pageNow();
    const bars = days.flatMap(d => d.bars), scale = countScale(bars, v.t0, v.t1);
    this.#bars = bars;
    const top = 4, zeroY = Math.round(h / 2) + 0.5, half = Math.max(4, h / 2 - top), k = half / scale;
    // The block under this pane's pointer, else the pinned one. None while a stretch is being selected here, nor the one the drag ended on until
    // the pointer leaves it: the Range panel speaks of them all.
    const hv = this.store.state.hover, sel = this.store.state.range, under = hv && hv.source === 'positions' ? blockAt(bars, hv.t, now) : null;
    if (sel?.pane === 'positions' && sel.draft) this.#quiet = under?.start ?? null; else if (under && under.start !== this.#quiet) this.#quiet = null;
    const hovered = under && under.start === this.#quiet ? null : under;
    const pinned = this.#pinned !== null ? bars.find(b => b.start === this.#pinned) ?? null : null, active = pinned ?? hovered;
    // The table, and the side of it under the pointer (as the last frame placed it): that side is lit here and on the map.
    const at = this.#place = this.positions.prefs.value.table ? this.#drawTable(days, pinned, now) : null;
    const row = at ? this.#table.hovered : -1, side = row === 0 ? 1 : row === 1 ? -1 : 0;
    const blockPx = pw / Math.max(1, v.t1 - v.t0) * (6 * 3_600_000), gap = Math.max(1, Math.min(5, blockPx * 0.06));
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, pw, h); ctx.clip();
    // The zero line where there are days, and "no data" where the index has a gap.
    ctx.fillStyle = p.muted; ctx.globalAlpha = 0.55;
    for (const d of days) { const a = Math.max(0, v.xOf(d.dayStart, pw)), b = Math.min(pw, v.xOf(d.dayStart + DAY_MS, pw)); if (b > a) ctx.fillRect(a, zeroY - 0.5, b - a, 1); }
    ctx.globalAlpha = 1;
    this.#gaps(days, pw, zeroY);
    for (const d of days) for (const bar of d.bars) {
      const end = shownEnd(bar, now);
      const x0 = v.xOf(bar.start, pw) + gap, x1 = v.xOf(end, pw) - (end === bar.end ? gap : 0);
      if (x1 < 0 || x0 > pw || x1 - x0 < 1) continue;
      const lit = active?.start === bar.start, dim = active && !lit ? 0.45 : 1;
      if (lit) { ctx.fillStyle = p.text; ctx.globalAlpha = p.dark ? 0.08 : 0.06; ctx.fillRect(x0 - gap, 0, x1 - x0 + 2 * gap, h); ctx.globalAlpha = 1; }
      for (const long of [true, false]) {
        const s = long ? bar.long : bar.short, col = long ? p.bid : p.ask, fillH = s.open * k, lineH = s.seen * k, faint = side && long !== side > 0 ? dim * 0.3 : dim;
        ctx.fillStyle = col; ctx.globalAlpha = (bar.provisional ? 0.42 : 0.86) * faint;
        if (fillH > 0) ctx.fillRect(x0, long ? zeroY - 0.5 - fillH : zeroY + 0.5, x1 - x0, fillH);
        if (lineH >= 1) {
          ctx.save(); ctx.strokeStyle = col; ctx.globalAlpha = (bar.provisional ? 0.85 : 0.78) * faint; ctx.lineWidth = 1;
          if (bar.provisional) ctx.setLineDash([3, 2]);
          const y = long ? zeroY - 0.5 - lineH : zeroY + 0.5;
          ctx.strokeRect(Math.round(x0) + 0.5, Math.round(y) + 0.5, Math.max(0, Math.round(x1 - x0) - 1), Math.max(0, Math.round(lineH) - 1));
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
    }
    this.#unlabelled(days, pw);
    // A table over the plot stands where the note would: the header says it then.
    const todayNote = this.#todayNote(days, pw, zeroY, at?.plate !== true);
    ctx.restore();
    // The count scale on the pane's axis: the longs' at the top, the shorts' at the foot, zero between.
    ctx.save(); ctx.fillStyle = p.muted; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
    const ax = this.w - AXIS_W + 6;
    ctx.fillText(countText(scale), ax, Math.max(7, zeroY - half)); ctx.fillText('0', ax, zeroY); ctx.fillText(countText(scale), ax, Math.min(h - 7, zeroY + half));
    ctx.restore();
    this.#settle(active, side, at !== null);
    return todayNote;
  }

  /** Days of the view the index has no files for (before today, after the record's first day): a gap, named where there is room. */
  #gaps(days: ReturnType<Positions['days']>, pw: number, zeroY: number): void {
    const index = this.positions.source.index;
    if (!index?.days.length) return;
    const { ctx, palette: p, view: v } = this, held = new Set(days.map(d => d.day)), first = Date.parse(`${index.days[0]}T00:00:00Z`);
    const todayStart = index.today ? Date.parse(`${index.today}T00:00:00Z`) : Math.floor(pageNow() / DAY_MS) * DAY_MS;
    ctx.save(); ctx.fillStyle = p.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
    for (let d = Math.max(first, Math.floor(v.t0 / DAY_MS) * DAY_MS); d < Math.min(v.t1, todayStart); d += DAY_MS) {
      const name = dayText(d);
      if (held.has(name) || (index.days.includes(name) && !this.positions.source.missing(name))) continue;
      const a = Math.max(0, v.xOf(d, pw)), b = Math.min(pw, v.xOf(d + DAY_MS, pw));
      if (b - a >= 60) ctx.fillText(t('no data'), (a + b) / 2, zeroY);
    }
    ctx.restore();
  }

  /** A day whose positions the record saw only in part (many unlabelled): said quietly at the day's top left, where there is room. */
  #unlabelled(days: ReturnType<Positions['days']>, pw: number): void {
    const { ctx, palette: p, view: v } = this;
    ctx.save(); ctx.font = '9px ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    for (const d of days) {
      if (d.unlabelled < UNLABELLED_SAID) continue;
      const a = Math.max(0, v.xOf(d.dayStart, pw)) + 3, b = Math.min(pw, v.xOf(d.dayStart + DAY_MS, pw)), text = t('{share} with no group', { share: `${Math.round(d.unlabelled * 100)}%` }), w = ctx.measureText(text).width;
      if (b - a < w + 8) continue;
      ctx.globalAlpha = 0.85; ctx.fillStyle = p.panel; ctx.fillRect(a - 2, 1, w + 4, 11); ctx.globalAlpha = 1; ctx.fillStyle = p.muted; ctx.fillText(text, a, 2);
    }
    ctx.restore();
  }

  /** Today's blocks are provisional: said beside the last of them, with the snapshot's time, where the view has room after it; else given back for the header. */
  #todayNote(days: ReturnType<Positions['days']>, pw: number, zeroY: number, room: boolean): string | null {
    const today = days.find(d => d.provisional), last = today?.bars[today.bars.length - 1];
    if (!today || !last) return null;
    const { ctx, palette: p, view: v } = this, note = t('today: still open at the latest snapshot, {time} UTC', { time: utcClock(last.anchor.asOf) });
    if (!room) return note;
    ctx.save(); ctx.font = '10.5px ui-sans-serif, system-ui, sans-serif';
    // Two lines beside the last block (the words wrapped where the language puts its spaces), as wide as the longer.
    const measure = (line: string): number => ctx.measureText(line).width, lines = wrapText(measure, note, Math.max(120, measure(note) / 2 + 24), 2);
    const x = v.xOf(Math.min(last.end, Math.max(pageNow(), last.start)), pw) + 10, w = Math.max(...lines.map(measure)) + 16;
    if (x + w <= pw - 4 && x > 0 && lines.length <= 2) {
      ctx.strokeStyle = p.muted; ctx.globalAlpha = 0.9; ctx.setLineDash([3, 2]); ctx.lineWidth = 1; ctx.strokeRect(Math.round(x) + 0.5, Math.round(zeroY - 12) + 0.5, 10, 8); ctx.setLineDash([]);
      ctx.globalAlpha = 1; ctx.fillStyle = p.muted; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      lines.forEach((line, i) => ctx.fillText(line, x + 16, zeroY + (lines.length === 1 ? -7.5 : i ? 7.5 : -7.5)));
      ctx.restore();
      return null;
    }
    ctx.restore();
    return note;
  }

  /**
   * The table (pane-table.ts) for the pinned block, else the one under the pointer (any pane's or the map's, the time being shared; past the newest
   * it reads the newest), else the newest in view; a moment with no block (a day without files) has dashes. Null where it does not fit.
   */
  #drawTable(days: ReturnType<Positions['days']>, pinned: BlockBar | null, now: number): TablePlace | null {
    const { ctx, palette: p, view: v } = this, hv = this.store.state.hover, prefs = this.positions.prefs.value;
    const inView = days.flatMap(d => d.bars).filter(b => b.start <= now && b.end > v.t0 && b.start < v.t1), last = inView[inView.length - 1];
    if (!last && !pinned) return null;
    const read = pinned ?? (hv && hv.t < now ? blockAt(inView, hv.t, now) : last ?? null), { heads, rows } = blockTable(read, p);
    const foot = read ? `${blockTime(read)}${pinned ? ` · ${t('pinned')}` : ''}` : t('no data');
    return this.#table.draw(ctx, p, { w: this.w, h: this.h, plotW: this.plotW, axisW: AXIS_W, pointing: this.pointer !== null, rest: !hv }, {
      heads, rows, minCols: 4, plateMin: 4, cardCols: 4, focus: -1, foot, briefRoom: true, restKey: `${this.store.state.marketId}|${prefs.group}`, ...blockLines(read),
    });
  }

  /** Sync the Groups button and open Groups panel (e.g. when entering or leaving replay). */
  syncGroups(): void { this.#syncGroupsButton(); }

  /** Show the Groups button to Plus members on BTC outside replay, refresh its unusual badge, and keep an open panel in sync. */
  #syncGroupsButton(): void {
    const pos = this.positions, flows = this.groupFlows;
    const show = flows !== null && pos.offered && pos.env.coin() === 'BTC' && !pos.env.replay() && !replaying();
    if (this.#groupsBtn.hidden === show) this.#groupsBtn.hidden = !show;
    if (!show) { this.#groupsPanel?.close(); return; }
    const now = Date.now();
    if (pos.drawn || this.#groupsPanel?.open) flows.ensureRecent(now, () => { this.invalidate(); this.#groupsPanel?.sync(); });
    const res = flows.unusual(now, pos.prefs.value.groupsSplit);
    setText(this.#groupsBtn, groupsButtonText(res, inCoins()));
    this.#groupsPanel?.sync();
  }

  /**
   * What is lit: a block (the map's dots follow it), a side of the table's, or nothing; and where no table says the block's figures (`told`), the
   * pop-up at the pointer for a hovered one, the inspector for a pinned one.
   */
  #settle(active: BlockBar | null, side: 1 | -1 | 0 = 0, told = false): void {
    this.positions.setActive(active ? { from: active.start, to: active.end, ...(side ? { side } : {}) } : side ? { from: -Infinity, to: Infinity, side } : null);
    if (!told) this.#table.release(); // a row a finger lit goes with the table
    const pinned = active !== null && this.#pinned === active.start, pointer = this.pointer, plot = this.heat.plotRect();
    if (!active || told || pinned || !pointer) this.#card.hide(); else this.#card.show(blockCard(active), pointer.x, pointer.y);
    if (!active || told || !pinned || !plot) { this.#inspector.hide(); return; }
    const v = this.view, x = (time: number): number => plot.x + (time - v.t0) / (v.t1 - v.t0) * plot.w;
    const hist = entryHistogram(this.positions.sets(), this.positions.prefs.value.group, active.start, active.end);
    this.#inspector.show({ bar: active, lead: leadOf(active.long.open, active.short.open), hist, price: this.store.state.mark.price, unlabelled: active.unlabelled },
      x(active.start), x(active.end), plot, { top: this.root.getBoundingClientRect().top, canvas: this.canvas.getBoundingClientRect().top }, this.positions.palette);
  }
}
