import { t } from '../i18n.ts';
import { el } from '../dom.ts';
import { lazy } from '../lazy.ts';
import { closeMenus } from '../menu.ts';
import { toast } from '../toast.ts';
import { closePanel } from '../ui.ts';
import type { MacroDeps, MacroPage } from './page.ts';

/**
 * The switch between the page's two views, Live and Macro. It is all of the Macro view that the page loads by itself: the rest is fetched the
 * first time it is asked for (or when the pointer comes to the switch) and kept. Going there and back is one movement: the live view shrinks to
 * the point it is on sixteen years of history while the history opens around it, and the other way round.
 */
export type ViewName = 'live' | 'macro';
/** The live chart's stretch of time, its newest price, and where its plot and that price stand in the window. */
export interface LiveWindow { t0: number; t1: number; mark: number; box: DOMRect; y: number }
export interface SwitchHost extends Omit<MacroDeps, 'leave'> {
  /** The live view stops drawing while it is covered, and wakes again; its last picture stays on it. */
  covered(on: boolean): void;
  window(): LiveWindow;
  /** The live view's top bar, its panes and a phone's tabs (`rest`): put away while the other view shows. */
  readonly bar: HTMLElement; readonly main: HTMLElement; readonly rest: readonly HTMLElement[];
  /** The height of the bar along the page's foot, which stays under both views. */
  foot(): number;
  /** Open the page on another coin. */
  setCoin(coin: string): void;
  changed(now: ViewName): void;
}
const MS = 950, TURN_MS = 700, PARAM = 'view';
const still = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Whether the page's address asks for the Macro view. */
export const asksForMacro = (search: string): boolean => new URLSearchParams(search).get(PARAM) === 'macro';

export class ViewSwitch {
  now: ViewName = 'live'; page: MacroPage | null = null;
  #keys: HTMLElement[] = []; #phone: HTMLElement | null = null; #busy = false; #loading: Promise<MacroPage | null> | null = null;
  constructor(private host: SwitchHost) {}

  /** The deck with the two keys, for a full bar, and the one key of a phone's: each says which view is on. */
  deck(): HTMLElement { const d = viewDeck(this.now, to => { void this.go(to); }); d.addEventListener('pointerenter', () => { void this.#load(); }, { once: true }); this.#keys.push(d); return d; }
  key(): HTMLElement { const b = el('button', { type: 'button', class: 'mc-view-key', textContent: t('Macro'), tip: MACRO_TIP(), onclick: () => { void this.go('macro'); } }); return this.#phone = b; }
  /** Fetch what the Macro view needs ahead of time (macro.ts). */
  warm(): void { void import('./macro.ts').then(m => m.warm(this.host.coin())).catch(() => { /* said when it is asked for */ }); }

  #load(): Promise<MacroPage | null> {
    return this.#loading ??= lazy(() => import('./macro.ts')).then(m => {
      if (!m) { this.#loading = null; return null; }
      const page = this.page = new m.MacroPage({ store: this.host.store, coin: () => this.host.coin(), leave: coin => { void this.go('live', coin); }, guide: () => this.host.guide(), members: this.host.members });
      document.body.append(page.root); return page;
    });
  }

  /** Show the other view. `coin`: the live view on that coin (where it is another, the page opens on it). `quick`: without the movement. */
  async go(to: ViewName, coin?: string, quick = false): Promise<void> {
    if (this.#busy || to === this.now) return;
    this.#busy = true; this.#lamps(to);
    try {
      const page = await this.#load();
      if (!page) { delete document.documentElement.dataset.view; toast(t('The Macro view could not be loaded. Check the connection and try again.')); return; }
      if (to === 'macro') await this.#enter(page, quick); else await this.#leave(page, coin, quick);
    } finally { this.#busy = false; this.#lamps(); }
  }

  async #enter(page: MacroPage, quick: boolean): Promise<void> {
    const from = this.host.window(), main = this.host.main, moves = !quick && !still() && from.t1 > from.t0 && from.box.width > 1;
    closeMenus(); closePanel();
    page.root.style.setProperty('--mc-foot', `${this.host.foot()}px`); const tall = this.#keys[0]?.offsetHeight ?? 0; if (tall > 20) page.root.style.setProperty('--mc-deck', `${tall}px`);
    this.now = 'macro'; this.host.covered(true); if (moves) main.classList.add('mc-shrinking');
    this.#put(true); this.#say(); const ready = page.show(); if (moves) turnOver(page.bar.root);
    if (!moves) { await ready; return; }
    // The live view stays on top while the history loads (a moment, the first time), then shrinks into it.
    await Promise.race([ready, new Promise(done => window.setTimeout(done, 2500))]);
    if (page.chart.days.n && !page.folded) { const whole = page.chart.whole, start = over(page, from); page.chart.view.t0 = start.t0; page.chart.view.t1 = start.t1; page.chart.go(whole.t0, whole.t1, MS); await this.#move(page, from); }
    this.#settle();
  }
  async #leave(page: MacroPage, coin?: string, quick = false): Promise<void> {
    if (coin !== undefined && coin !== this.host.coin()) { address(false); this.host.setCoin(coin); return; }
    const from = this.host.window(); page.quiet();
    if (!quick && !still() && from.t1 > from.t0 && from.box.width > 1 && page.chart.days.n && !page.folded) {
      this.host.main.classList.add('mc-shrinking'); const end = over(page, from); page.chart.go(end.t0, end.t1, MS); await this.#move(page, from);
    }
    this.now = 'live'; this.#put(false); this.#settle(); page.hide(); this.host.covered(false); this.#say(); if (!quick) turnOver(this.host.bar);
  }
  #settle(): void { const m = this.host.main; m.classList.remove('mc-shrinking'); m.style.transform = m.style.opacity = ''; }

  /** Draw the live view as large as its stretch of time is on the history at each moment, over the place it has there. */
  #move(page: MacroPage, from: LiveWindow): Promise<void> {
    const main = this.host.main, home = main.getBoundingClientRect(), chart = page.chart, at = chart.root.getBoundingClientRect(), left = from.box.left - home.left, up = from.y - home.top;
    return new Promise(done => {
      const start = performance.now(), tick = (): void => {
        const v = chart.view, w = chart.plotW, x = at.left + v.xOf(from.t0, w), s = (v.xOf(from.t1, w) - v.xOf(from.t0, w)) / from.box.width;
        // The live chart's own height at first, the history's once it is small: between them, from the one to the other.
        const e = Math.min(1, Math.max(0, (1 - s) / 0.75)), y = (1 - e) * from.y + e * (at.top + v.yOf(from.mark, chart.plotH));
        main.style.transform = `translate(${(x - left * s - home.left).toFixed(2)}px, ${(y - up * s - home.top).toFixed(2)}px) scale(${s.toFixed(5)})`;
        main.style.opacity = Math.min(1, Math.max(0, (s - 0.03) / 0.22)).toFixed(3);
        if (chart.moving && performance.now() - start < MS * 5) requestAnimationFrame(tick); else done();
      };
      tick();
    });
  }
  /** The live view's parts are out of sight and out of reach while the history shows, and the page's address says which view is on. */
  #put(away: boolean): void { if (away) document.documentElement.dataset.view = 'macro'; else delete document.documentElement.dataset.view; for (const n of [this.host.bar, this.host.main, ...this.host.rest]) n.inert = away; address(away); }
  #say(): void { this.#lamps(); this.host.changed(this.now); }
  /** Which view is on, and which one is on its way (`next`): its lamp runs from the press until it is there. */
  #lamps(next: ViewName | '' = ''): void {
    const busy = (b: HTMLElement, on: boolean): void => { if (on) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy'); };
    for (const k of this.#keys) for (const b of k.querySelectorAll<HTMLElement>('.mc-view')) {
      const on = b.dataset.view === this.now, comes = b.dataset.view === next; b.dataset.state = on || comes ? 'on' : 'off'; if (comes) b.dataset.note = 'running'; else delete b.dataset.note;
      busy(b, comes); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    }
    if (this.#phone) busy(this.#phone, next === 'macro');
  }
}

/** The stretch of time the history's chart shows when the live view on it stands exactly where it stands in the window: where the movement begins and ends, so neither end jumps. */
function over(page: MacroPage, from: LiveWindow): { t0: number; t1: number } { const per = (from.t1 - from.t0) / from.box.width, t0 = from.t0 - (from.box.left - page.chart.root.getBoundingClientRect().left) * per; return { t0, t1: t0 + page.chart.plotW * per }; }

function address(macro: boolean): void {
  const url = new URL(location.href); if (macro) url.searchParams.set(PARAM, 'macro'); else url.searchParams.delete(PARAM);
  if (url.href !== location.href) window.history.replaceState(window.history.state, '', url);
}
/** The decks of a bar turn over one after another, as the figures of a departure board do; the switch itself stays where it is. */
function turnOver(bar: HTMLElement): void {
  if (still()) return;
  [...bar.children].forEach((d, i) => { if (d instanceof HTMLElement) d.style.setProperty('--turn-at', String(i)); });
  bar.classList.add('mc-turning'); window.setTimeout(() => bar.classList.remove('mc-turning'), TURN_MS);
}

const MACRO_TIP = (): string => t('The Macro view: the whole price history, what the coins cost their holders, the cycle indicators and the drawing tools');
/** Two lamps, one over the other: the first deck of both bars, at the same place in each. */
export function viewDeck(now: ViewName, pick: (to: ViewName) => void): HTMLElement {
  const key = (id: ViewName, label: string, tip: string): HTMLButtonElement => {
    const b = el('button', { type: 'button', class: `led-btn mc-view${id === now ? ' on' : ''}`, textContent: label, tip, onclick: () => pick(id) });
    b.dataset.view = id; b.dataset.state = id === now ? 'on' : 'off'; b.setAttribute('aria-pressed', String(id === now)); return b;
  };
  const box = el('fieldset', { class: 'deck deck-view' }, el('legend', { textContent: t('View') }),
    el('div', { class: 'deck-row' }, key('live', t('Live'), t('The Live view: the order books, trades and liquidations of the last hours and days'))),
    el('div', { class: 'deck-row' }, key('macro', t('Macro'), MACRO_TIP())));
  box.dataset.deck = 'view'; return box;
}
