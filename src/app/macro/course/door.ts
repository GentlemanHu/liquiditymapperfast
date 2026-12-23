import { lazy, preload } from '../../lazy.ts';
import type { MacroPage } from '../page.ts';
import type { MacroCourse } from './run.ts';

/**
 * The way into the course: the Course key. The course itself, its questions and what it draws, is a file of its own; only this much of it comes with the
 * page, and the rest is fetched a little after the view has opened, so that a later deploy cannot take it away from an open page.
 */
export class CourseDoor {
  run: MacroCourse | null = null; #asked = 0;
  constructor(private page: MacroPage) {}
  get running(): boolean { return this.run !== null; }
  ahead(): void { preload(() => import('./run.ts')); }

  /** Open it: where it was left, or at one of its chapters. It is about Bitcoin; a view that shows another coin comes back to that coin afterwards. */
  async take(chapter?: number): Promise<void> {
    if (this.run) { if (chapter) this.run.open(chapter); return; } const { page } = this, coin = page.coin; page.tour.stop(); if (coin !== 'BTC') await page.setCoin('BTC'); const asked = ++this.#asked, since = performance.now(), back = (): void => { if (coin !== 'BTC') void page.setCoin(coin); };
    const file = lazy(() => import('./run.ts')); for (let waited = 0; (!page.allDays.n && waited < 20_000) || (!page.fresh && waited < 2500); waited = performance.now() - since) await new Promise(done => window.setTimeout(done, 80));
    const m = await file; if (asked !== this.#asked) return; if (!m || !page.allDays.n || !page.shown) { if (page.shown) back(); return; }
    this.run = new m.MacroCourse(page, { ended: restore => { this.run = null; if (restore) back(); } }, chapter); this.run.begin();
  }
  /** `restore`: false where the page has gone on to something else, another coin or the other view. */
  stop(restore = true): void { this.#asked++; this.run?.end(restore); }
}
