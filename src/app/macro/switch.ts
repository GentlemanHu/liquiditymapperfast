import { t } from '../i18n.ts';
import { el } from '../dom.ts';
import { lazy } from '../lazy.ts';
import { toast } from '../toast.ts';
import type { MacroDeps, MacroPage } from './page.ts';

/**
 * The switch between the page's two views, Live and Macro. It is all of the Macro view that the page loads by itself: the rest is fetched the
 * first time it is asked for (or a moment after the pointer comes to the switch) and kept. Going there and back is one movement: the live chart
 * shrinks to the point it is on sixteen years of history while the history opens around it, and the other way round.
 */
export type ViewName = 'live' | 'macro';
export interface SwitchHost extends Omit<MacroDeps, 'leave'> {
  /** The live view stops drawing while it is covered, and wakes again. */
  covered(on: boolean): void;
  /** The live chart's window and where its plot lies on the page, for the movement. */
  window(): { t0: number; t1: number; mark: number; box: DOMRect; y: number };
  /** The live view's own element, which shrinks, and the height of the bar along the page's foot, which stays. */
  readonly main: HTMLElement; foot(): number;
  setCoin(coin: string): void;
  changed(now: ViewName): void;
}
const MS = 950, still = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export class ViewSwitch {
  now: ViewName = 'live'; page: MacroPage | null = null;
  #decks: HTMLElement[] = []; #busy = false; #loading: Promise<MacroPage | null> | null = null;
  constructor(private host: SwitchHost) {}

  /** The deck with the two keys, for a bar: both say which view is on. */
  deck(): HTMLElement { const d = viewDeck(this.now, to => { void this.go(to); }); d.addEventListener('pointerenter', () => { void this.#load(); }, { once: true }); this.#decks.push(d); return d; }
  #load(): Promise<MacroPage | null> {
    return this.#loading ??= lazy(() => import('./macro.ts')).then(m => {
      if (!m) { this.#loading = null; return null; }
      this.page = new m.MacroPage({ store: this.host.store, coin: () => this.host.coin(), leave: coin => { void this.go('live', coin); } }); document.body.append(this.page.root); return this.page;
    });
  }

  async go(to: ViewName, coin?: string, quick = false): Promise<void> {
    if (this.#busy || to === this.now) return;
    this.#busy = true;
    try {
      const page = await this.#load(); if (!page) { toast(t('The Macro view could not be loaded. Check the connection and try again.')); return; }
      page.root.style.setProperty('--mc-foot', `${this.host.foot()}px`);
      if (to === 'macro') await this.#enter(page, quick); else await this.#leave(page, coin);
    } finally { this.#busy = false; }
  }

  async #enter(page: MacroPage, quick: boolean): Promise<void> {
    const from = this.host.window(), main = this.host.main; this.now = 'macro'; this.host.covered(true); this.#say();
    document.documentElement.dataset.view = 'macro'; const ready = page.show();
    if (quick || still() || !(from.t1 > from.t0)) { document.documentElement.dataset.view = 'macro'; await ready; return; }
    // The live view stays on top while the history loads (a moment, once), then shrinks into it.
    main.classList.add('mc-shrinking'); await Promise.race([ready, new Promise(done => window.setTimeout(done, 2500))]);
    const chart = page.chart, whole = chart.whole; if (chart.days.n) { chart.view.t0 = from.t0; chart.view.t1 = from.t1; chart.go(whole.t0, whole.t1, MS); await this.#shrink(page, from, MS, false); }
    main.classList.remove('mc-shrinking'); main.style.transform = main.style.opacity = '';
  }
  async #leave(page: MacroPage, coin?: string): Promise<void> {
    const main = this.host.main, other = coin !== undefined && coin !== this.host.coin();
    if (other) { this.host.setCoin(coin!); return; }
    const from = this.host.window();
    if (!still() && from.t1 > from.t0 && page.chart.days.n && !page.folded) { main.classList.add('mc-shrinking'); page.chart.go(from.t0, from.t1, MS); await this.#shrink(page, from, MS, true); main.classList.remove('mc-shrinking'); main.style.transform = main.style.opacity = ''; }
    this.now = 'live'; delete document.documentElement.dataset.view; page.hide(); this.host.covered(false); this.#say();
  }
  /** Draw the live view as large as its stretch of time is on the history at each moment, over the place it has there. */
  #shrink(page: MacroPage, from: ReturnType<SwitchHost['window']>, ms: number, grow: boolean): Promise<void> {
    const main = this.host.main, home = main.getBoundingClientRect(), chart = page.chart; if (grow) { main.style.opacity = '0'; }
    return new Promise(done => {
      const start = performance.now(), tick = (): void => {
        const over = performance.now() - start, at = chart.root.getBoundingClientRect(), v = chart.view, w = chart.plotW, x0 = at.left + v.xOf(from.t0, w), s = (v.xOf(from.t1, w) - v.xOf(from.t0, w)) / Math.max(1, from.box.width);
        // The height comes from the live chart at the start and from the history's own scale once it is small: between them, one to the other.
        const e = Math.min(1, Math.max(0, (1 - s) / 0.75)), y = (1 - e) * from.y + e * (at.top + v.yOf(from.mark, chart.plotH));
        main.style.transform = `translate(${(x0 - (from.box.left - home.left) * s - home.left).toFixed(2)}px, ${(y - (from.y - home.top) * s - home.top).toFixed(2)}px) scale(${s.toFixed(5)})`;
        main.style.opacity = String(Math.min(1, Math.max(0, (s - 0.03) / 0.22)).toFixed(3));
        if (over < ms + 30) requestAnimationFrame(tick); else done();
      };
      requestAnimationFrame(tick);
    });
  }
  #say(): void { for (const d of this.#decks) for (const b of d.querySelectorAll<HTMLElement>('.mc-view')) { const on = b.dataset.view === this.now; b.dataset.state = on ? 'on' : 'off'; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); } this.host.changed(this.now); }
}

/** Two lamps, one over the other: the first deck of both bars, at the same place in each. */
export function viewDeck(now: ViewName, pick: (to: ViewName) => void): HTMLElement {
  const key = (id: ViewName, label: string, tip: string): HTMLButtonElement => { const b = el('button', { type: 'button', class: `led-btn mc-view${id === now ? ' on' : ''}`, textContent: label, tip, onclick: () => pick(id) }); b.dataset.view = id; b.dataset.state = id === now ? 'on' : 'off'; b.setAttribute('aria-pressed', String(id === now)); return b; };
  const box = el('fieldset', { class: 'deck deck-view' }, el('legend', { textContent: t('View') }), el('div', { class: 'deck-row' }, key('live', t('Live'), t('The live view: the order books, trades and liquidations of the last hours and days'))), el('div', { class: 'deck-row' }, key('macro', t('Macro'), t('The macro view: the whole price history, what the coins cost their holders, the cycle indicators and the drawing tools'))));
  box.dataset.deck = 'view'; return box;
}
