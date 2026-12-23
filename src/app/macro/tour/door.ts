import { lazy } from '../../lazy.ts';
import { loadRecord, record, shouldInvite } from '../../tour/record.ts';
import type { MacroPage } from '../page.ts';
import { asks, factsOf } from './facts.ts';
import type { SceneId } from './scenes.ts';
import type { MacroTour, Place } from './tour.ts';

/**
 * The way into the Macro view's tour: the one time it starts by itself, the Tour key, and the guide's "Show me". The tour is fetched when it is first
 * wanted; only this much of it comes with the page. What the browser remembers of it is that it was shown and how it ended (tour/record.ts).
 */
export const MACRO_TOUR_KEY = 'hlm-macro-tour-v1';
/** A moment to see where the switch has led, and the longest wait for the dials to have something to say (ms). */
const LOOK_AROUND = 700, DIALS_WAIT = 5000;

export class TourDoor {
  #tour: MacroTour | null = null; #asked = 0;
  constructor(private page: MacroPage, private host: { /** Whether it may start by itself on this page at all. */ readonly offered: boolean; guide(section: string): void; /** The Tour key shows itself once: that is where it can be had again. */ hint(): void }) {}
  get running(): boolean { return this.#tour !== null; }

  /** The view is about to be opened. The first time, the tour's strip takes its place before that, so the chart has its height when it comes into sight. */
  async mount(): Promise<void> { if (this.host.offered && !this.#tour && shouldInvite(loadRecord(MACRO_TOUR_KEY)) && !document.querySelector('dialog[open]')) await Promise.race([this.#make(true), new Promise(done => window.setTimeout(done, 1500))]); }
  /** The view has landed: the tour begins once nothing lies over it and the dials know their past. */
  async landed(): Promise<void> {
    const { page } = this, tour = this.#tour, since = performance.now(); if (!tour || tour.running) return;
    while (this.#tour === tour) {
      const free = page.shown && page.allDays.n > 0 && !page.chart.moving && !document.querySelector('dialog[open], .panel, .menu'), waited = performance.now() - since;
      if (free && waited > LOOK_AROUND && ((page.pinsKnown && page.fresh) || waited > DIALS_WAIT)) { record('seen', Date.now(), MACRO_TOUR_KEY); tour.begin(); return; } if (waited > 20_000) { tour.end('left'); return; }
      await new Promise(done => window.setTimeout(done, 120));
    }
  }
  /** Whether a part of it has something to show here. */
  can(part: SceneId): boolean { const { page } = this; return part === 'compass' ? page.compass.held !== null : part === 'coins' ? page.coin === 'BTC' : part !== 'before' || !page.allDays.n || asks(factsOf(page.coin, page.allDays).like); }
  /**
   * From the Tour key or the guide: all of it, or the part that shows one thing, with a key that leads `back` to where it was asked for. It waits
   * for the coin's history, and a moment longer for the price of today. A part this coin has nothing for is taken by the one all of them have.
   */
  async take(only?: SceneId, back?: () => void): Promise<void> {
    this.stop(); const asked = ++this.#asked, since = performance.now(), { page } = this;
    for (let waited = 0; (!page.allDays.n && waited < 20_000) || (!page.fresh && waited < 2500); waited = performance.now() - since) await new Promise(done => window.setTimeout(done, 80));
    if (asked !== this.#asked || !page.allDays.n || !page.shown) return; const tour = await this.#make(false, only && !this.can(only) ? 'then' : only, back); if (!tour) return;
    if (asked !== this.#asked) { tour.end('left'); return; } if (!only) record('seen', Date.now(), MACRO_TOUR_KEY); tour.begin();
  }
  stop(): void { this.#asked++; this.#tour?.end('left'); }

  /** The screen was turned: the same scene once more, on the page as it is now. */
  async #turned(auto: boolean, only: SceneId | undefined, back: (() => void) | undefined, from: Place): Promise<void> {
    const asked = ++this.#asked, tour = await this.#make(auto, only, back, from); if (!tour) return; await new Promise(done => window.setTimeout(done, 250));
    if (asked !== this.#asked || !this.page.shown) { tour.end('left'); return; } tour.begin();
  }

  async #make(auto: boolean, only?: SceneId, back?: () => void, from?: Place): Promise<MacroTour | null> {
    const m = await lazy(() => import('./tour.ts')); if (!m || this.#tour) return null;
    return this.#tour = new m.MacroTour(this.page, { auto, only, from, guide: back ?? (() => this.host.guide('macro-try')), ended: (how, took, began, turned) => { this.#tour = null; if (turned) { void this.#turned(auto && !took, only, back, turned); return; } if (!only && began) record(how === 'done' ? 'done' : 'dismissed', Date.now(), MACRO_TOUR_KEY); if (auto && began && !took) this.host.hint(); } });
  }
}
