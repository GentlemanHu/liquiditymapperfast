import { t } from '../i18n.ts';
import { el, setHidden } from '../dom.ts';
import { setTip } from '../tip.ts';
import { GROUPS, groupAsks, groupName, hasFor, indicator, type Group } from './catalog.ts';
import type { Grain } from './candles.ts';
import { viewDeck } from './switch.ts';
import { MACRO_COINS, type MacroCoin, type MacroSettings } from './state.ts';

/**
 * The Macro view's top bar: the same framed decks, lamps and keys as the live view's, but its indicators are instruments. Each is a button whose
 * lamp says it is drawn and whose small dial says where its reading stands among all its own days up to the one pointed at: the needle at the
 * left end is the lowest it has ever been, at the right the highest. Before the day a rule was published its needle is hollow.
 */
export type SpanChoice = 'all' | 8 | 4 | 1;
export interface Reading { /** 0 to 1 among the days so far; NaN: none yet. */ readonly place: number; /** Before the rule was published. */ readonly early: boolean; readonly ready: boolean }
export interface BarHost {
  state(): MacroSettings; set(patch: Partial<MacroSettings>): void;
  coin(): MacroCoin; setCoin(coin: MacroCoin): void;
  live(): void;
  span(to: SpanChoice): void; spanNow(): SpanChoice | null;
  reading(id: string): Reading | null;
  /** The card of an instrument under the pointer (null: none), and its pop-up. */
  hover(id: string | null, at: HTMLElement | null): void;
  open(id: string, at: HTMLElement): void;
  catalogue(at: HTMLElement): void;
  toggleReplay(): void; replaying(): boolean;
  foldMenu(at: HTMLElement): void; costMenu(at: HTMLElement): void; marksMenu(at: HTMLElement): void; magnetMenu(at: HTMLElement): void;
  toggleDraw(): void; drawing(): boolean;
  myData(at: HTMLElement): void; guide(): void; picture(): void;
}

const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag: string, a: Record<string, string>, ...kids: Element[]): SVGElement => { const n = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(a)) n.setAttribute(k, v); n.append(...kids); return n; };
/** A half dial 24 px wide: its two outer twentieths drawn apart, the needle turned by `--turn`. */
export function gauge(): SVGElement {
  const arc = (a: number, b: number): string => { const p = (q: number): string => `${(12 - 9.5 * Math.cos(Math.PI * q)).toFixed(2)} ${(12.5 - 9.5 * Math.sin(Math.PI * q)).toFixed(2)}`; return `M${p(a)}A9.5 9.5 0 0 1 ${p(b)}`; };
  return svg('svg', { class: 'mc-gauge', viewBox: '0 0 24 14', 'aria-hidden': 'true' },
    svg('path', { class: 'mc-arc', d: arc(0.11, 0.89) }), svg('path', { class: 'mc-end low', d: arc(0, 0.06) }), svg('path', { class: 'mc-end high', d: arc(0.94, 1) }),
    svg('line', { class: 'mc-needle', x1: '12', y1: '12.5', x2: '3.6', y2: '12.5' }), svg('circle', { class: 'mc-hub', cx: '12', cy: '12.5', r: '1.4' }));
}
/** Turn a dial to a reading; written only where it changes. */
export function turnGauge(g: Element, r: Reading | null): void {
  const state = !r || !r.ready || !Number.isFinite(r.place) ? 'none' : r.early ? 'early' : 'known', turn = state === 'none' ? '' : `${(r!.place * 180).toFixed(0)}deg`;
  const end = state === 'none' ? '' : r!.place >= 0.95 ? 'high' : r!.place <= 0.05 ? 'low' : '', h = g as SVGElement;
  if (h.dataset.state !== state) h.dataset.state = state;
  if (h.dataset.end !== end) h.dataset.end = end;
  if (turn && h.style.getPropertyValue('--turn') !== turn) h.style.setProperty('--turn', turn);
}

const lamp = (b: HTMLElement, on: boolean): void => { const s = on ? 'on' : 'off'; if (b.dataset.state !== s) b.dataset.state = s; };
const deck = (id: string, title: string, ...rows: HTMLElement[][]): HTMLElement => {
  const box = el('fieldset', { class: `deck deck-mc-${id}` }, el('legend', { textContent: title }), ...rows.filter(r => r.length).map(r => el('div', { class: 'deck-row' }, ...r)));
  box.dataset.deck = `mc-${id}`; return box;
};

export class MacroBar {
  readonly root = el('div', { class: 'toolbar cockpit mc-bar' });
  #inst = new Map<string, { button: HTMLButtonElement; gauge: Element }>();
  #coins = new Map<MacroCoin, HTMLButtonElement>(); #grains = new Map<string, HTMLButtonElement>(); #spans = new Map<SpanChoice, HTMLButtonElement>();
  #log!: HTMLButtonElement; #fold!: HTMLButtonElement; #replay!: HTMLButtonElement; #cost!: HTMLButtonElement; #marks!: HTMLButtonElement; #draw!: HTMLButtonElement; #magnet!: HTMLButtonElement;
  #more = el('button', { type: 'button', class: 'mc-more' });
  #built = ''; #hidden = 0;

  constructor(private host: BarHost) {
    this.#more.onclick = () => this.host.catalogue(this.#more);
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => this.fit()).observe(this.root);
    this.sync();
  }

  #key(label: string, tip: string, onclick: (b: HTMLButtonElement) => void, cls = ''): HTMLButtonElement { const b = el('button', { type: 'button', textContent: label, tip, class: cls }); b.onclick = () => onclick(b); return b; }
  #split(main: HTMLButtonElement, name: string, open: (at: HTMLElement) => void): HTMLElement { const label = `${t('Settings')}: ${name}`, cfg = el('button', { type: 'button', class: 'split-cfg', ariaLabel: label, tip: label }); cfg.onclick = () => open(cfg); return el('span', { class: 'split' }, main, cfg); }

  #build(): void {
    const h = this.host, s = h.state(), coin = h.coin();
    this.#inst.clear(); this.#coins.clear(); this.#grains.clear(); this.#spans.clear();
    const coins = MACRO_COINS.map(c => { const b = this.#key(c, t('Show {coin}', { coin: c }), () => h.setCoin(c)); this.#coins.set(c, b); return b; });
    const grain = (id: Grain | 'auto', label: string, tip: string): HTMLButtonElement => { const b = this.#key(label, tip, () => h.set({ grain: id })); this.#grains.set(id, b); return b; };
    const span = (to: SpanChoice, label: string, tip: string): HTMLButtonElement => { const b = this.#key(label, tip, () => h.span(to)); this.#spans.set(to, b); return b; };
    this.#log = this.#key(t('Log'), t('Equal steps up the chart are equal growth; off, they are equal dollars'), () => h.set({ scale: h.state().scale === 'log' ? 'linear' : 'log' }), 'led-btn');
    this.#fold = this.#key(t('Fold'), t('Lay the four-year stretches of the history over one another'), () => h.set({ fold: h.state().fold ? '' : 'halving' }), 'led-btn');
    this.#replay = this.#key(t('Replay'), t('Go back to any day and see only what was known then: the chart, the coins’ cost and every needle'), () => h.toggleReplay(), 'led-btn');
    this.#cost = this.#key(t('Coins’ cost'), t('Where the coins there are last moved, by price, behind the candles and in the column at the right'), () => h.set({ holders: h.state().holders === 'off' ? 'all' : 'off' }), 'led-btn');
    this.#marks = this.#key(t('Marks'), t('The great highs and lows by name, the halvings, and the days old coins moved'), b => h.marksMenu(b));
    this.#draw = this.#key(t('Draw'), t('The drawing tools, down the left side'), () => h.toggleDraw(), 'led-btn');
    this.#magnet = this.#key(t('Magnet'), t('A point you draw goes to the high, low or line it is near: to the very day, even on monthly candles'), () => { const d = h.state().draw; h.set({ draw: { ...d, magnet: d.magnet === 'off' ? 'weak' : 'off' } }); }, 'led-btn');
    const chain = coin === 'BTC';
    const decks: HTMLElement[] = [
      viewDeck('macro', to => { if (to === 'live') h.live(); }),
      deck('market', t('Market'), [el('div', { class: 'seg' }, ...coins.slice(0, 5))], [el('div', { class: 'seg' }, ...coins.slice(5))]),
      deck('time', t('Time'), [el('div', { class: 'seg' }, grain('auto', t('Auto'), t('Candles of the length that suits the zoom: months, weeks, then days')), grain('day', t('D'), t('A candle a day')), grain('week', t('W'), t('A candle a week, from Monday')), grain('month', t('M'), t('A candle a month')))],
        [el('div', { class: 'seg' }, span('all', t('All'), t('The whole history')), span(8, t('8Y'), t('The last eight years')), span(4, t('4Y'), t('The last four years')), span(1, t('1Y'), t('The last year')))]),
      deck('chart', t('Chart'), [this.#log, this.#split(this.#fold, t('Fold'), at => h.foldMenu(at)), this.#marks], [this.#replay, ...(chain ? [this.#split(this.#cost, t('Coins’ cost'), at => h.costMenu(at))] : [])]),
    ];
    for (const g of GROUPS) {
      const ids = s.pins.filter(id => { const i = indicator(id); return i?.group === g && hasFor(i, coin); });
      if (ids.length) decks.push(this.#instruments(g, ids));
    }
    this.#more.textContent = '+'; setTip(this.#more, t('All the indicators: what each asks, when it was published, and which stand in this bar'));
    const tools = el('fieldset', { class: 'deck deck-tools' }, el('legend', { class: 'tools-legend' }, el('span', { class: 'lmf-plate', textContent: 'LMF', tip: 'LiquidityMapperFast', ariaLabel: 'LiquidityMapperFast' }), el('span', { class: 'tools-legend-rule', ariaHidden: 'true' })),
      el('div', { class: 'deck-row' }, this.#key(t('My data'), t('Everything you made here: save it, copy it, bring it back'), b => h.myData(b)), this.#key(t('Guide'), t('What the Macro view shows and how to use it'), () => h.guide())),
      el('div', { class: 'deck-row' }, this.#key(t('Picture'), t('Save the chart as a picture'), () => h.picture())));
    decks.push(deck('more', t('More'), [this.#more]), deck('draw', t('Drawing'), [this.#draw], [this.#split(this.#magnet, t('Magnet'), at => h.magnetMenu(at))]), tools);
    this.root.replaceChildren(...decks);
  }

  #instruments(g: Group, ids: readonly string[]): HTMLElement {
    const keys = ids.map(id => {
      const i = indicator(id)!, dial = gauge(), b = el('button', { type: 'button', class: 'led-btn mc-inst', ariaLabel: `${i.name()}. ${i.asks()}` }, el('span', { textContent: i.short() }), dial as unknown as Node);
      b.dataset.id = id; b.onclick = () => { const s = this.host.state(), on = s.on.includes(id); this.host.set({ on: on ? s.on.filter(x => x !== id) : [...s.on, id].slice(-12) }); };
      b.oncontextmenu = e => { e.preventDefault(); this.host.open(id, b); };
      b.onpointerenter = e => { if (e.pointerType !== 'touch') this.host.hover(id, b); }; b.onpointerleave = () => this.host.hover(null, null);
      this.#inst.set(id, { button: b, gauge: dial }); return b;
    });
    const box = deck(g, groupName(g), keys.filter((_, i) => i % 2 === 0), keys.filter((_, i) => i % 2 === 1)); setTip(box.querySelector('legend')!, groupAsks(g)); return box;
  }

  /** Make the bar say what is set: rebuilt only where its keys changed. */
  sync(): void {
    const h = this.host, s = h.state(), coin = h.coin(), key = `${coin}|${s.pins.join()}`;
    if (key !== this.#built) { this.#built = key; this.#build(); this.#hidden = -1; this.fit(); }
    for (const [c, b] of this.#coins) b.classList.toggle('on', c === coin);
    for (const [g, b] of this.#grains) b.classList.toggle('on', g === s.grain);
    lamp(this.#log, s.scale === 'log'); lamp(this.#fold, s.fold !== ''); lamp(this.#replay, h.replaying()); lamp(this.#cost, s.holders !== 'off'); lamp(this.#draw, h.drawing()); lamp(this.#magnet, s.draw.magnet !== 'off');
    for (const [id, { button }] of this.#inst) { const on = s.on.includes(id); lamp(button, on); button.setAttribute('aria-pressed', String(on)); }
    this.spans(); this.needles();
  }
  spans(): void { const now = this.host.spanNow(); for (const [k, b] of this.#spans) b.classList.toggle('on', k === now); }
  /** Turn every needle to the day pointed at. */
  needles(): void { for (const [id, { gauge }] of this.#inst) turnGauge(gauge, this.host.reading(id)); }
  /** The day the needles stand on is said once, on the bar itself, so a hollow needle is understood. */
  get instruments(): number { return this.#inst.size - Math.max(0, this.#hidden); }

  /**
   * One line of decks where that can be had: smaller by up to 15 % first, then without the last instruments pinned (the More key says how many
   * are left out). A window too narrow even for that lets the decks wrap.
   */
  fit(): void {
    const root = this.root, width = root.clientWidth; if (!width || !this.#inst.size && this.#hidden === 0) { if (!width) return; }
    const keys = [...this.host.state().pins].reverse().flatMap(id => { const k = this.#inst.get(id); return k ? [k.button] : []; });
    for (const k of keys) setHidden(k, false);
    const decks = [...root.children] as HTMLElement[], one = (): boolean => { const a = decks[0], b = decks[decks.length - 1]; return !a || !b || Math.abs(a.offsetTop - b.offsetTop) < 8; };
    const showDecks = (): void => { for (const d of decks) if (d.querySelector('.mc-inst')) setHidden(d, ![...d.querySelectorAll<HTMLElement>('.mc-inst')].some(k => !k.hidden)); };
    let zoom = 1; root.style.setProperty('--bar-zoom', '1'); showDecks();
    while (!one() && zoom > 0.86) { zoom -= 0.05; root.style.setProperty('--bar-zoom', zoom.toFixed(2)); }
    let away = 0;
    while (!one() && away < keys.length) { setHidden(keys[away]!, true); away++; showDecks(); }
    if (!one()) { for (const k of keys) setHidden(k, false); showDecks(); away = 0; }
    this.#hidden = away; const text = away ? `+${away}` : '+'; if (this.#more.textContent !== text) this.#more.textContent = text;
  }
}
