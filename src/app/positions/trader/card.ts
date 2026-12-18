/**
 * The trader card: a click on a followed position's circle opens a window about the trader who holds it (member's idea, Karl 2026-12-18; designed
 * over two rounds with three advisers, Research_Results/notes/trader-card-2026-12-18.md). Its parts, top to bottom: the address; the position
 * clicked; the account's all-time perpetuals' profit and equity now (Hyperliquid's, every coin); the profit curve; which way the account leans now;
 * then two tabs, the BTC record (the positions the service followed, the clicked one selected, first) and Open now (Hyperliquid's).
 *
 * - No sum of our rows, no win rate: each closed row's profit is ≈ (it closed between two checks), so a total would claim more than any row.
 * - The map rings this trader's circles in the text colour and the selected one more strongly; nothing is dimmed unless "Only this trader" is on.
 * - "Why ≈?" on a closed row runs the price between the two checks it closed between and stops on the range its profit lies in: the one fact
 *   no row or box says (reduced motion: drawn at once).
 * - A click on the empty map does not close it (as the Range panel): ×, Esc, or a click on the selected circle again.
 */
import { clock, price as priceText, usd as usdText } from '../../format.ts';
import { t, tn } from '../../i18n.ts';
import { el } from '../../dom.ts';
import { openPanel, segmented, switchRow, type Panel } from '../../ui.ts';
import type { Palette } from '../../theme.ts';
import { amount, inCoins } from '../../units.ts';
import { closedAt, type Life } from '../format.ts';
import { lastedText } from '../life-words.ts';
import { allTimePnl, closeProfit, closeRange, lifeKey, recordRows, shortAddress, stance, type Account, type Curve, type CurveSpan, type LifeKey, type RecordRow, type TraderAnswer } from './model.ts';
import { MORE_DAYS, type TraderSource } from './source.ts';

/** The rows drawn at first; the rest a press away (a trader can have hundreds). */
const ROWS_AT_FIRST = 120;
/** Hyperliquid's answers: "Waiting for Hyperliquid" after this long, and a retry offered after the longer. */
const WAIT_SAY_MS = 3_000;
const ANIMATION_MS = 2_400;
const still = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** A profit, neutral and signed: "+$1.2K", "−$350", "$0". */
const profitText = (v: number): string => { const f = usdText(Math.abs(v)); return f === '0' ? '$0' : `${v < 0 ? '−' : '+'}$${f}`; };
const sizeText = (coins: number, at: number): string => amount(inCoins() ? coins : coins * at);

/** A circle's box as a panel is placed beside it. */
const boxOf = (b: { x: number; y: number; w: number; h: number }) => ({ left: b.x, top: b.y, right: b.x + b.w, bottom: b.y + b.h, width: b.w, height: b.h });
/** What the map is told to ring: this trader's positions, the selected one, and whether the others are dimmed; null: the card is closed. */
export interface TraderRings { keys: ReadonlySet<string>; selected: string | null; only: boolean }
export interface TraderCardDeps {
  source: TraderSource;
  /** The element the window opens by, and the box (window px) of the circle clicked, beside which it is placed. */
  anchor: () => HTMLElement;
  /** The minute candles of Hyperliquid's BTC perpetual between two moments (`[t, open, high, low, close]`), null while read, false where they cannot be. */
  /** The chart market's minute bars [t, o, h, l, c] from `from` to `to`: null while they are read (`loaded` is called once they are), false where they cannot be. */
  minutes: (from: number, to: number, loaded: () => void) => readonly (readonly (number | undefined)[])[] | null | false;
  palette: () => Palette;
  /** The map is told what to ring (positions.ts), and to go to a position ("Show on map": its moment, the zoom kept). */
  rings: (r: TraderRings | null) => void;
  show: (life: Life) => void;
  /** Whether "Only this trader" was left on (kept in this browser). */
  only: { get(): boolean; set(on: boolean): void };
}
/** What a circle's click gives: the position, its group's name ('' for none) and where its circle is on the screen. */
export interface Clicked { key: LifeKey; life: Life; group: string; box: { x: number; y: number; w: number; h: number } | null }

export class TraderCard {
  #panel: Panel | null = null;
  #clicked: Clicked | null = null;
  #answer: TraderAnswer | null = null;
  #files = new Map<string, { rows: import('../lives.ts').LifeRows; asOf: number }>();
  #selected: string | null = null;
  #tab: 'record' | 'open' = 'record';
  #span: CurveSpan = 'all';
  #shown = ROWS_AT_FIRST;
  #account: Account | null | 'waiting' = 'waiting';
  #curves: Partial<Record<CurveSpan, Curve>> | null | 'waiting' = 'waiting';
  #serial = 0;
  #why: { key: string; frame: number; box: HTMLElement } | null = null;
  constructor(readonly deps: TraderCardDeps, readonly held: (k: LifeKey) => { life: Life; rows: import('../lives.ts').LifeRows; i: number } | null) {}

  get open(): boolean { return this.#panel !== null; }
  /** The selected position, as the map rings it. */
  get selected(): string | null { return this.#selected; }

  /** Open the card on a clicked circle (or move it to another one). A click on the selected circle again closes it. */
  show(c: Clicked): void {
    const key = lifeKey(c.key);
    if (this.#panel && this.#selected === key) { this.close(); return; }
    const serial = ++this.#serial;
    this.#clicked = c; this.#selected = key; this.#answer = null; this.#files.clear(); this.#tab = 'record'; this.#shown = ROWS_AT_FIRST; this.#account = 'waiting'; this.#curves = 'waiting'; this.#stopWhy();
    this.#open(c);
    this.#tell();
    void this.#load(c.key, serial);
  }
  close(): void { this.#panel?.close(); }

  #open(c: Clicked): void {
    if (this.#panel) { this.#render(); if (c.box) this.#panel.placeNear(boxOf(c.box)); return; }
    this.#panel = openPanel(this.deps.anchor(), { title: t('Trader'), width: 440, stays: true, onClose: () => { this.#panel = null; this.#serial++; this.#stopWhy(); this.#selected = null; this.deps.rings(null); } }, (tools, body) => { this.#tools = tools; this.#body = body; this.#render(); });
    if (c.box) this.#panel.placeNear(boxOf(c.box));
  }
  #tools: HTMLElement | null = null;
  #body: HTMLElement | null = null;

  async #load(key: LifeKey, serial: number): Promise<void> {
    const asked = await this.deps.source.ask(key);
    if (serial !== this.#serial) return;
    if (typeof asked === 'string') { this.#failed = asked; this.#render(); return; }
    this.#failed = null; this.#answer = asked; this.#render(); this.#tell();
    const address = asked.address;
    if (address) {
      const waitSay = setTimeout(() => { if (serial === this.#serial) this.#render(); }, WAIT_SAY_MS);
      this.#asked = performance.now();
      void this.deps.source.account(address).then(a => { if (serial !== this.#serial) return; this.#account = a; this.#render(); });
      void this.deps.source.portfolio(address).then(c => { if (serial !== this.#serial) return; clearTimeout(waitSay); this.#curves = c; this.#render(); });
    }
    // The older days, read by the page itself, newest first, a few at a time.
    for (const day of asked.more.slice(-MORE_DAYS).reverse()) {
      const file = await this.deps.source.day(day);
      if (serial !== this.#serial) return;
      if (file) { this.#files.set(day, file); this.#render(); this.#tell(); }
    }
  }
  #failed: 'refused' | 'busy' | 'failed' | null = null;
  #asked = 0;

  #rows(): RecordRow[] { return this.#answer ? recordRows(this.#answer, this.held, this.#files) : []; }
  /** Tell the map what to ring. */
  #tell(): void {
    if (!this.#panel) return;
    const keys = new Set(this.#answer?.lives.map(lifeKey) ?? (this.#selected ? [this.#selected] : []));
    this.deps.rings({ keys, selected: this.#selected, only: this.deps.only.get() && !!this.#answer?.address });
  }

  /** Filled again, then placed again: what it holds changes its height (the record and the account arrive after it opens). */
  #render(): void { this.#fill(); if (this.#tools) this.#tools.hidden = this.#tools.childElementCount === 0; this.#panel?.reposition(); }

  #fill(): void {
    const tools = this.#tools, body = this.#body, c = this.#clicked;
    if (!tools || !body || !c) return;
    tools.replaceChildren(); body.replaceChildren();
    const a = this.#answer, address = a?.address ?? null;
    // The address: its start and end, the whole in its tip; copied whole.
    if (address) {
      const copy = el('button', { type: 'button', class: 'trader-copy', textContent: t('Copy'), tip: t('Copy the whole address') });
      copy.onclick = () => { void navigator.clipboard?.writeText(address).then(() => { copy.textContent = t('Copied'); setTimeout(() => { copy.textContent = t('Copy'); }, 1500); }); };
      tools.append(el('span', { class: 'trader-address', textContent: shortAddress(address), tip: address }), copy);
    }
    const long = c.life.side > 0;
    body.append(el('div', { class: 'trader-clicked' },
      el('span', { class: long ? 'trader-long' : 'trader-short', textContent: `${long ? '▲' : '▼'} BTC ${long ? t('Long') : t('Short')}` }),
      ` · ${t('first seen {time}', { time: clock(c.life.t, true) })}${c.group ? ` · ${c.group}` : ''}`));
    if (this.#failed) { body.append(el('p', { class: 'panel-note', textContent: this.#failed === 'refused' ? t('Who holds a position is shown with PnL positions.') : this.#failed === 'busy' ? t('The server is busy; try again in a few seconds.') : t('Could not read who holds this position.') })); return; }
    if (!a) { body.append(el('p', { class: 'panel-note', textContent: t('Reading…') })); return; }
    if (!address) { body.append(el('p', { class: 'panel-note', textContent: t('Address not recorded: positions first seen before the trader card began, and some others, have none.') })); this.#appendRow(body, { key: c.key, life: c.life, rows: null, i: -1 }, true); return; }
    this.#headline(body);
    this.#curve(body);
    this.#stance(body);
    this.#tabs(body);
  }

  #headline(body: HTMLElement): void {
    const curves = this.#curves, acc = this.#account, waiting = performance.now() - this.#asked > WAIT_SAY_MS ? t('Waiting for Hyperliquid') : '…';
    const pnl = curves && curves !== 'waiting' ? allTimePnl(curves) : null;
    const cell = (label: string, value: string): HTMLElement => el('div', { class: 'trader-figure' }, el('span', { class: 'trader-label', textContent: label }), el('b', { textContent: value }));
    body.append(el('div', { class: 'trader-headline' },
      cell(t('All-time perp PnL, all coins'), curves === 'waiting' ? waiting : pnl === null ? t('not answered') : profitText(pnl)),
      cell(t('Perp equity'), acc === 'waiting' ? waiting : acc === null ? t('not answered') : `$${usdText(acc.equity)}`)));
  }

  #curve(body: HTMLElement): void {
    const curves = this.#curves;
    if (!curves || curves === 'waiting') return;
    const spans = (['all', 'month', 'week'] as const).filter(s => curves[s]);
    if (!spans.length) return;
    if (!curves[this.#span]) this.#span = spans[0]!;
    const names: Record<CurveSpan, string> = { all: t('All'), month: t('Month'), week: t('Week') };
    const canvas = el('canvas', { class: 'trader-curve' });
    body.append(segmented(spans.map(s => [s, names[s]] as [string, string]), this.#span, v => { this.#span = v as CurveSpan; this.#render(); }), canvas);
    requestAnimationFrame(() => { paintCurve(canvas, curves[this.#span]!, this.deps.palette(), this.#ticks()); });
  }
  /** Our BTC positions on the curve's time axis: small ticks. */
  #ticks(): number[] { return this.#rows().flatMap(r => r.life ? [r.life.t] : []); }

  #stance(body: HTMLElement): void {
    const acc = this.#account;
    if (!acc || acc === 'waiting' || !acc.positions.length) return;
    const s = stance(acc.positions), lead = s.net >= 0 ? t('Net long {usd}', { usd: `$${usdText(s.net)}` }) : t('Net short {usd}', { usd: `$${usdText(-s.net)}` });
    const line = el('button', { type: 'button', class: 'trader-stance', tip: t('Open now: what Hyperliquid says the account holds') },
      `${lead} · ${t('long {long}, short {short}', { long: `$${usdText(s.long)}`, short: `$${usdText(s.short)}` })} · ${tn(s.coins, '{n} coin', '{n} coins')}`);
    line.onclick = () => { this.#tab = 'open'; this.#render(); };
    body.append(line);
  }

  #tabs(body: HTMLElement): void {
    const rows = this.#rows(), acc = this.#account, open = acc && acc !== 'waiting' ? acc.positions.length : null;
    body.append(segmented([['record', t('BTC record ({n})', { n: String(this.#answer?.total ?? rows.length) })], ['open', open === null ? t('Open now') : t('Open now ({n})', { n: String(open) })]], this.#tab, v => { this.#tab = v as 'record' | 'open'; this.#render(); }));
    if (this.#tab === 'open') { this.#openNow(body); return; }
    const only = switchRow(t('Only this trader'), t('Dim every other position on the map'), this.deps.only.get(), on => { this.deps.only.set(on); this.#tell(); });
    body.append(el('p', { class: 'panel-note', textContent: t('Since our record began · seen at checks 25 to 60 minutes apart · positions held under about an hour can be missing') }), only);
    const list = el('div', { class: 'trader-rows', role: 'list' });
    for (const r of rows.slice(0, this.#shown)) this.#appendRow(list, r, false);
    body.append(list);
    if (rows.length > this.#shown) { const more = el('button', { type: 'button', class: 'trader-more', textContent: tn(rows.length - this.#shown, 'Show {n} more', 'Show {n} more') }); more.onclick = () => { this.#shown += ROWS_AT_FIRST * 2; this.#render(); }; body.append(more); }
    if (this.#answer && this.#answer.total > rows.length) body.append(el('p', { class: 'panel-note', textContent: t('The newest {n} are listed.', { n: String(rows.length) }) }));
    // The selected row in view.
    requestAnimationFrame(() => { list.querySelector('.trader-row.on')?.scrollIntoView({ block: 'nearest' }); });
  }

  #appendRow(list: HTMLElement, r: RecordRow, alone: boolean): void {
    const key = lifeKey(r.key), on = key === this.#selected, life = r.life;
    const row = el('div', { class: `trader-row${on ? ' on' : ''}`, role: 'listitem' });
    if (!life) { row.append(el('span', { class: 'trader-muted', textContent: t('{day} · not kept (closed under $10K)', { day: r.key.day }) })); list.append(row); return; }
    const long = life.side > 0, end = life.end, profit = closeProfit(life), shut = closedAt(life);
    const head = el('div', { class: 'trader-row-head' },
      el('span', { class: long ? 'trader-long' : 'trader-short', textContent: long ? t('Long') : t('Short') }),
      el('span', { textContent: clock(life.t, true) }),
      el('span', { class: 'trader-muted', textContent: sizeText(life.most, life.entry) }),
      el('b', { textContent: end ? profit === null ? t('closed') : `≈ ${profitText(profit)}` : t('Open') }));
    row.append(head);
    if (on || alone) {
      const facts: [string, string][] = [[t('Average entry'), priceText(life.entry, 1)], [t('Largest size'), sizeText(life.most, life.entry)]];
      if (life.steps.length) facts.push([t('Added'), tn(life.steps.length, 'once', '{n} times')]);
      if (end) facts.push([t('Closed between'), t('{from} and {to}', { from: clock(end.from, true), to: clock(end.to, true) })], [t('Price then'), end.price === null ? '–' : `≈ ${priceText(end.price, 1)}`]);
      if (shut !== null) facts.push([t('Held for'), lastedText(shut - life.t)]);
      const grid = el('dl', { class: 'trader-facts' });
      for (const [k, v] of facts) grid.append(el('dt', { textContent: k }), el('dd', { textContent: v }));
      row.append(grid);
      const actions = el('div', { class: 'trader-actions' });
      const go = el('button', { type: 'button', textContent: t('Show on map') }); go.onclick = () => { this.deps.show(life); };
      actions.append(go);
      if (end && end.price !== null) { const why = el('button', { type: 'button', textContent: t('Why ≈?') }); why.onclick = () => { this.#startWhy(key, life, row); }; actions.append(why); }
      row.append(actions);
    }
    if (!alone) row.onclick = e => { if ((e.target as HTMLElement).closest('button')) return; this.#selected = key; this.#stopWhy(); this.#render(); this.#tell(); };
    list.append(row);
  }

  #openNow(body: HTMLElement): void {
    const acc = this.#account;
    if (acc === 'waiting') { body.append(el('p', { class: 'panel-note', textContent: t('Waiting for Hyperliquid') })); return; }
    if (!acc) { body.append(el('p', { class: 'panel-note', textContent: t('Hyperliquid did not answer.') })); return; }
    const refresh = el('button', { type: 'button', class: 'trader-more', textContent: t('Refresh') });
    refresh.onclick = () => { const a = this.#answer?.address; if (!a) return; this.deps.source.refresh(a); this.#account = 'waiting'; this.#render(); const serial = this.#serial; void this.deps.source.account(a).then(x => { if (serial === this.#serial) { this.#account = x; this.#render(); } }); };
    body.append(el('p', { class: 'panel-note' }, t('Checked {ago}', { ago: lastedText(Math.max(0, Date.now() - acc.at)) }), ' ', refresh));
    if (!acc.positions.length) { body.append(el('p', { class: 'panel-note', textContent: t('No open positions.') })); return; }
    const table = el('table', { class: 'trader-open' });
    table.append(el('tr', {}, ...[t('Coin'), t('Side'), t('Size'), t('Leverage'), t('Unrealized'), t('Entry'), t('Liquidation')].map(h => el('th', { textContent: h }))));
    for (const p of acc.positions) {
      const long = p.side > 0;
      table.append(el('tr', {},
        el('td', { textContent: p.coin }),
        el('td', { class: long ? 'trader-long' : 'trader-short', textContent: long ? t('Long') : t('Short') }),
        el('td', { textContent: `$${usdText(p.usd)}` }),
        el('td', { textContent: Number.isFinite(p.leverage) ? `${p.leverage}× ${p.cross ? t('Cross') : t('Isolated')}` : '–' }),
        el('td', { textContent: profitText(p.pnl) }),
        el('td', { textContent: priceText(p.entry) }),
        // A position worth under a dollar has a liquidation price that means nothing (Hyperliquid gives one far off the market).
        el('td', { textContent: p.liq === null || Math.abs(p.usd) < 1 ? '–' : priceText(p.liq) })));
    }
    body.append(el('div', { class: 'trader-open-wrap' }, table));
    // Where our BTC circle says open and Hyperliquid holds no BTC position: it closed since our last check.
    const c = this.#clicked;
    if (c && !c.life.end && !acc.positions.some(p => p.coin === 'BTC')) body.append(el('p', { class: 'panel-note', textContent: t('The BTC position clicked has closed since our last check.') }));
  }

  /** "Why ≈?": the price between the two checks a position closed between, and its profit with it, ending on the range. */
  #startWhy(key: string, life: Life, row: HTMLElement): void {
    this.#stopWhy();
    const end = life.end!, box = el('div', { class: 'trader-why' }), canvas = el('canvas', { class: 'trader-why-plot' }), words = el('p', { class: 'panel-note' });
    box.append(canvas, words); row.append(box);
    this.#why = { key, frame: 0, box };
    // Asked again once the minutes are in, if it is still this drawing that waits for them.
    const bars = this.deps.minutes(end.from, end.to, () => { if (this.#why?.box === box && box.isConnected) this.#startWhy(key, life, row); });
    // The panel is as tall as its contents now make it, and the drawing in sight (the panel is the one thing that scrolls).
    this.#panel?.reposition(); box.scrollIntoView({ block: 'nearest' });
    if (bars === null) { words.textContent = t('Reading the prices of those minutes…'); return; }
    if (bars === false) { words.textContent = t('The prices of those minutes could not be read: the close lies between {from} and {to}.', { from: clock(end.from, true), to: clock(end.to, true) }); return; }
    const path = (bars || []).filter(b => b[0] !== undefined && b[0] >= Math.floor(end.from / 60_000) * 60_000 && b[0] < end.to && (b[2] ?? 0) > 0 && (b[3] ?? 0) > 0) as readonly (readonly number[])[];
    if (!path.length) { words.textContent = t('The prices of those minutes are not held: the close lies between {from} and {to}.', { from: clock(end.from, true), to: clock(end.to, true) }); return; }
    const lo = Math.min(...path.map(b => b[3]!)), hi = Math.max(...path.map(b => b[2]!)), range = closeRange(life, lo, hi)!;
    const say = (): void => { words.textContent = t('It closed between {from} and {to}; at the prices traded then, its profit was between {lo} and {hi}.', { from: clock(end.from, true), to: clock(end.to, true), lo: profitText(range.from), hi: profitText(range.to) }); };
    const start = performance.now(), draw = (now: number): void => {
      const k = still() ? 1 : Math.min(1, (now - start) / ANIMATION_MS);
      paintWhy(canvas, life, path, k, this.deps.palette());
      if (k < 1 && this.#why?.box === box) this.#why.frame = requestAnimationFrame(draw); else say();
    };
    this.#why.frame = requestAnimationFrame(draw);
  }
  #stopWhy(): void { if (this.#why) { cancelAnimationFrame(this.#why.frame); this.#why.box.remove(); } this.#why = null; }
}

/** The profit curve: one neutral line, a solid zero, the stretch below it hatched; small ticks under it where our BTC positions were first seen. */
function paintCurve(canvas: HTMLCanvasElement, c: Curve, p: Palette, ticks: readonly number[]): void {
  const dpr = devicePixelRatio || 1, w = canvas.clientWidth || 360, h = canvas.clientHeight || 96;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d'); if (!ctx) return;
  ctx.scale(dpr, dpr);
  const t0 = c.t[0]!, t1 = c.t[c.t.length - 1]!, lo = Math.min(0, ...c.v), hi = Math.max(0, ...c.v), pad = 6, foot = 8;
  const x = (t: number): number => t1 > t0 ? pad + (t - t0) / (t1 - t0) * (w - 2 * pad) : w / 2, y = (v: number): number => hi > lo ? pad + (hi - v) / (hi - lo) * (h - 2 * pad - foot) : (h - foot) / 2;
  ctx.strokeStyle = p.muted; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(pad, Math.round(y(0)) + 0.5); ctx.lineTo(w - pad, Math.round(y(0)) + 0.5); ctx.stroke();
  // Below zero: hatched, so it reads without a colour.
  ctx.save(); ctx.beginPath(); ctx.rect(0, y(0), w, h); ctx.clip();
  ctx.beginPath(); c.t.forEach((t, i) => { if (i) ctx.lineTo(x(t), y(c.v[i]!)); else ctx.moveTo(x(t), y(c.v[i]!)); }); ctx.lineTo(x(t1), y(0)); ctx.lineTo(x(t0), y(0)); ctx.closePath(); ctx.clip();
  ctx.strokeStyle = p.muted; ctx.globalAlpha = 0.5; for (let k = -h; k < w; k += 5) { ctx.beginPath(); ctx.moveTo(k, h); ctx.lineTo(k + h, 0); ctx.stroke(); }
  ctx.restore();
  ctx.strokeStyle = p.text; ctx.lineWidth = 1.5; ctx.beginPath(); c.t.forEach((t, i) => { if (i) ctx.lineTo(x(t), y(c.v[i]!)); else ctx.moveTo(x(t), y(c.v[i]!)); }); ctx.stroke();
  ctx.strokeStyle = p.muted; ctx.lineWidth = 1;
  for (const t of ticks) if (t >= t0 && t <= t1) { const tx = Math.round(x(t)) + 0.5; ctx.beginPath(); ctx.moveTo(tx, h - foot + 2); ctx.lineTo(tx, h - 1); ctx.stroke(); }
}

/** "Why ≈?": the minutes between the two checks drawn up to `k` of the way, the entry dashed, the profit at the moment reached written by it. */
function paintWhy(canvas: HTMLCanvasElement, life: Life, path: readonly (readonly number[])[], k: number, p: Palette): void {
  const dpr = devicePixelRatio || 1, w = canvas.clientWidth || 340, h = canvas.clientHeight || 90;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d'); if (!ctx) return;
  ctx.scale(dpr, dpr);
  const lo = Math.min(life.entry, ...path.map(b => b[3]!)), hi = Math.max(life.entry, ...path.map(b => b[2]!)), pad = 8, n = path.length;
  const x = (i: number): number => pad + (n > 1 ? i / (n - 1) : 0.5) * (w - 2 * pad - 70), y = (v: number): number => pad + (hi - v) / Math.max(1e-9, hi - lo) * (h - 2 * pad);
  ctx.strokeStyle = p.muted; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(pad, y(life.entry)); ctx.lineTo(w - pad - 70, y(life.entry)); ctx.stroke(); ctx.setLineDash([]);
  const upto = Math.max(1, Math.round(k * n));
  // The minutes' highs and lows as a band, the closes as the line.
  ctx.fillStyle = p.muted; ctx.globalAlpha = 0.25;
  for (let i = 0; i < upto; i++) { const b = path[i]!; ctx.fillRect(x(i) - 1.5, y(b[2]!), 3, Math.max(1, y(b[3]!) - y(b[2]!))); }
  ctx.globalAlpha = 1; ctx.strokeStyle = p.text; ctx.lineWidth = 1.5; ctx.beginPath();
  for (let i = 0; i < upto; i++) { const c = path[i]![4] ?? path[i]![1]!; if (i) ctx.lineTo(x(i), y(c)); else ctx.moveTo(x(i), y(c)); }
  ctx.stroke();
  const last = path[upto - 1]!, at = last[4] ?? last[1]!, made = life.side * life.coins * (at - life.entry);
  ctx.fillStyle = p.text; ctx.font = '11px system-ui, sans-serif'; ctx.textBaseline = 'middle';
  ctx.fillText(`≈ ${profitText(made)}`, Math.min(w - 68, x(upto - 1) + 6), Math.max(pad + 6, Math.min(h - pad - 6, y(at))));
}

