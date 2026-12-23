import './argus.css';
import { el, setHidden } from '../dom.ts';
import { parsePass, plus } from '../plus/pass.ts';
import { pageNow, replaying } from '../replay/clock.ts';
import { ArgusKey } from './argus-clock.ts';
import { ArgusLine, ArgusMarks, type MarksHost } from './argus-paint.ts';
import { argusNow, knownAt, nextMinute, sameList, ServiceClock, type Known } from './argus-state.ts';
import { legendWords, type Says } from './argus-words.ts';
import type { ArgusFile, ArgusWarning } from './files.ts';
import type { InnerEnv } from './live.ts';

/** Argus on the live chart. */
export function startArgus(env: InnerEnv): void { new Argus(env); }

/**
 * Its clock in the bar, its line in the legends of the Live and the Macro view, the marks of its earlier warnings, and what they open. All of it is of one
 * moment (`at`): now, by the clock the warnings are written with, or a replay's, which knows of no later warning and of none how it ended before its hour was over.
 */
class Argus implements MarksHost {
  readonly #time = new ServiceClock(); readonly #line = new ArgusLine(); readonly #key = new ArgusKey(() => { /* argus-panel.ts */ }); readonly #guest = el('div', { class: 'ar-line', hidden: true });
  #raw: ArgusFile | null = null; #file: ArgusFile | null = null; #known: Known | null = null; #words = ''; #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private env: InnerEnv) {
    const { feeds, heat, store } = env, marks = new ArgusMarks(this), again = (): void => { this.refresh(); };
    heat.edgeMarks = marks; heat.legendRows.push((ctx, room) => this.#line.block(ctx, room, marks.palette(store.state.theme), this.#words)); env.macro(page => { page.guestLine.append(this.#guest); });
    feeds.argus.listen(again); env.passed(again); store.subscribe((_, changed) => { if (changed.has('replay') || changed.has('timeZone')) this.refresh(); }); document.addEventListener('visibilitychange', () => { if (!document.hidden) this.refresh(); });
    this.refresh(); env.place('argus', this.#key.root); feeds.demand('argus', () => true);
  }

  /** The moment shown. */
  at(): number { const now = this.#time.now(); return replaying() ? Math.min(pageNow(), now) : now; }
  /** The file as it was last read, with the same list as long as that says the same: what was worked out from it stands. */
  #read(): ArgusFile | null {
    const { feeds } = this.env, raw = feeds.argus.value; if (raw === this.#raw) return this.#file; this.#raw = raw; const held = this.#file;
    if (raw) this.#time.told(raw.checked, skewOf(feeds.reader.pass())); this.#file = raw && held && sameList(raw.warnings, held.warnings) ? { ...raw, warnings: held.warnings } : raw;
    if (this.#file?.warnings !== held?.warnings) this.env.heat.invalidate(); return this.#file;
  }
  says(): Says | null {
    const { feeds } = this.env; if (!feeds.open) return null; const file = this.#read(); if (replaying()) return 'replay';
    return file ? argusNow(file, this.at()) : feeds.argus.state === 'absent' || feeds.argus.state === 'failed' ? 'missing' : 'loading';
  }
  known(): Known | null {
    const file = this.env.feeds.open ? this.#read() : null, at = this.at(), k = this.#known; if (!file) return null;
    return k && k.all === file.warnings && k.from <= at && at < k.until ? k : this.#known = knownAt(file, at);
  }

  /** Say it anew wherever it is said. The minutes run on by themselves only while a warning does, in a tab that is seen. */
  refresh(): void {
    const says = this.says(), words = says ? legendWords(says) : ''; if (says) this.#key.say(says);
    if (words !== this.#words) { this.#words = words; this.#guest.textContent = words; setHidden(this.#guest, !words); this.env.heat.invalidateHover(); }
    clearTimeout(this.#timer); if (says && typeof says === 'object' && says.running.length && !document.hidden) this.#timer = setTimeout(() => { this.refresh(); }, nextMinute(says, this.at()) + 20);
  }

  // ---- the marks ----
  list(): readonly ArgusWarning[] | null { return this.known()?.list ?? null; }
  lit(): { readonly t: number; readonly card: boolean } | null { return null; }
  press(): void { /* argus-panel.ts */ }
}

/** What the pass knows of this device's clock: the service's time less its own, 0 where they agree but for a moment. */
function skewOf(pass: string | null): number { const exp = parsePass(pass)?.exp, ends = plus().passEnds, off = exp !== undefined && ends !== null ? exp - ends : 0; return Math.abs(off) > 60_000 ? off : 0; }
