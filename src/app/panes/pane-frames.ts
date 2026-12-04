/**
 * The panes under the map draw in turns: at most `PANE_BUDGET_MS` of them a frame, the rest at the next (2026-12-04).
 *
 * Every drawing of the map asks every pane under it to draw again (`heat.onFrame`, main.ts), and so does every move of the pointer. With nine panes
 * on the 8787 page that was 21 ms of drawing at once, six or seven times a second, in one frame each time: more than a frame has (16.7 ms at 60 Hz)
 * before the map, the book and the glass had drawn anything, so the frame rate fell below 60 every few seconds (Karl, 2026-12-04). Drawn in turns,
 * a pane is at most a frame or two late (a fraction of a pixel of the live edge's movement), and no frame waits for all of them.
 *
 * Not every drawing waits its turn. The pane under the pointer draws first (its card, row and crosshair follow the hand), and a request marked
 * urgent draws at the next frame whatever it costs: the map's window moved by a hand (a pan, a zoom), where every pane must move with the map.
 */

/** A pane's drawing, as the turns know it. */
export interface PaneJob {
  /** Draw the pane now. */
  run(): void;
  /** Whether it draws ahead of the others: the pane the pointer is over. */
  first(): boolean;
}

/** How long the panes draw in one frame before the rest wait for the next. One pane at least draws each frame, however long it takes. */
export const PANE_BUDGET_MS = 8;

export class PaneFrames {
  /** The panes waiting, in the order they first asked: one left over from a frame keeps its place, ahead of those that asked after it. */
  readonly #waiting = new Set<PaneJob>();
  readonly #urgent = new Set<PaneJob>();
  #frame = 0;
  readonly #budget: number;
  readonly #now: () => number;
  readonly #schedule: (run: () => void) => number;
  readonly #report: (error: unknown) => void;

  constructor(budget = PANE_BUDGET_MS, now: () => number = () => performance.now(), schedule: (run: () => void) => number = run => requestAnimationFrame(run),
    report: (error: unknown) => void = error => { setTimeout(() => { throw error; }); }) {
    this.#budget = budget; this.#now = now; this.#schedule = schedule; this.#report = report;
  }

  /** Ask for a drawing of `job` (at most one each, however often it asks); `urgent`: at the next frame, whatever the turns. */
  request(job: PaneJob, urgent = false): void {
    this.#waiting.add(job);
    if (urgent) this.#urgent.add(job);
    if (!this.#frame) this.#frame = this.#schedule(() => this.#run());
  }

  /** Forget a drawing asked for and not yet made (a pane hidden, covered or taken away). */
  cancel(job: PaneJob): void { this.#waiting.delete(job); this.#urgent.delete(job); }

  /** Whether `job` waits for a frame. */
  waiting(job: PaneJob): boolean { return this.#waiting.has(job); }

  #run(): void {
    this.#frame = 0;
    const start = this.#now();
    // First the pane under the pointer, then the urgent ones, then the others in the order they asked (a sort keeps the order of equals).
    const rank = (job: PaneJob): number => job.first() ? 0 : this.#urgent.has(job) ? 1 : 2;
    const order = [...this.#waiting].sort((a, b) => rank(a) - rank(b));
    let drawn = 0;
    for (const job of order) {
      if (!this.#waiting.has(job)) continue;
      if (drawn > 0 && rank(job) === 2 && this.#now() - start >= this.#budget) break;
      // Taken off before it draws: a pane that asks again while drawing (an animation) is drawn again at the next frame.
      this.#waiting.delete(job); this.#urgent.delete(job);
      drawn++;
      // One pane that throws must not stop the others' turns: its error is reported as before (uncaught, in the console) and the turn goes on.
      try { job.run(); } catch (error) { this.#report(error); }
    }
    if (this.#waiting.size && !this.#frame) this.#frame = this.#schedule(() => this.#run());
  }
}

/** The page's one set of turns for the panes under the map. */
export const paneFrames = new PaneFrames();
