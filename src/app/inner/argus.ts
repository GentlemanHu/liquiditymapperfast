import './argus.css';
import { isPhone } from '../device.ts';
import { el, setHidden } from '../dom.ts';
import type { MacroPage } from '../macro/page.ts';
import { parsePass, plus } from '../plus/pass.ts';
import { pageNow, replaying } from '../replay/clock.ts';
import { ArgusKey } from './argus-clock.ts';
import { ArgusNotice } from './argus-notice.ts';
import { ArgusLine, ArgusMarks, type MarksHost } from './argus-paint.ts';
import { ArgusPanels, type PanelHost } from './argus-panel.ts';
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
class Argus implements MarksHost, PanelHost {
  readonly notice: ArgusNotice;
  readonly #time = new ServiceClock(); readonly #line = new ArgusLine(); readonly #panels = new ArgusPanels(this); readonly #key = new ArgusKey(at => { this.#panels.toggle(at); }); readonly #guest = el('div', { class: 'ar-line', hidden: true });
  #macro: MacroPage | null = null; #raw: ArgusFile | null = null; #file: ArgusFile | null = null; #known: Known | null = null; #drawn: Known['list'] | null = null; #words = ''; #timer: ReturnType<typeof setTimeout> | undefined; #away: ReturnType<typeof setInterval> | undefined;

  constructor(private env: InnerEnv) {
    const { feeds, heat, store } = env, marks = new ArgusMarks(this), again = (): void => { this.refresh(); };
    this.notice = new ArgusNotice(env.alerts, () => feeds.open); this.notice.onChange = again;
    heat.edgeMarks = marks; heat.legendRows.push((ctx, room) => this.#line.block(ctx, room, marks.palette(store.state.theme), this.#words)); env.macro(page => { this.#macro = page; page.guestLine.append(this.#guest); page.tell(() => { this.#sayInMacro(); }); this.#sayInMacro(); });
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
    const { feeds } = this.env, file = this.#read(); if (!feeds.open) return null; if (replaying()) return 'replay';
    return file ? argusNow(file, this.at()) : feeds.argus.state === 'absent' || feeds.argus.state === 'failed' ? 'missing' : 'loading';
  }
  /** Of the file as `refresh` last found it, which is told of every change: the marks ask with every frame, and reading the pass each time took longer than drawing them. */
  known(): Known | null {
    const file = this.#file, at = this.at(), k = this.#known; if (!file) return null;
    return k && k.all === file.warnings && k.from <= at && at < k.until ? k : this.#known = knownAt(file, at);
  }

  /** Say it anew wherever it is said. The minutes run on by themselves only while a warning does, in a tab that is seen. */
  refresh(): void {
    const says = this.says(), words = says ? legendWords(says) : ''; if (says) this.#key.say(says);
    if (words !== this.#words) { this.#words = words; this.#guest.textContent = words; this.#sayInMacro(); this.env.heat.invalidateHover(); }
    this.#panels.sync(); if (this.#file) this.notice.look(this.#file.warnings, this.#time.now());
    clearTimeout(this.#timer); if (says && typeof says === 'object' && says.running.length && !document.hidden) this.#timer = setTimeout(() => { this.refresh(); }, nextMinute(says, this.at()) + 20);
    // A tab out of sight asks for nothing (feeds.ts), but for one whose notice is on.
    const away = this.notice.on && says !== null; if (away === (this.#away !== undefined)) return; clearInterval(this.#away); this.#away = away ? setInterval(() => { if (document.hidden && this.env.feeds.open) this.env.feeds.argus.want(); }, 5_000) : undefined;
  }

  /** In the Macro view it is said over Bitcoin's days up to today: another coin's chart, or one cut at a day of the past, has nothing to do with the coming hour. */
  #sayInMacro(): void { const page = this.#macro; setHidden(this.#guest, !this.#words || !page || page.coin !== 'BTC' || page.asOf !== null); }

  // ---- the marks (MarksHost) ----
  /** Asked for with every frame: in a replay that plays, a warning comes, or its hour ends, with no other word of it. */
  list(): readonly ArgusWarning[] | null { const list = this.known()?.list ?? null; if (list !== this.#drawn) { this.#drawn = list; queueMicrotask(() => { this.#panels.sync(); }); } return list; }
  lit(): { readonly from: number; readonly to: number; readonly card: boolean } | null { return this.#panels.lit(); }
  press(set: readonly ArgusWarning[], box: { left: number; right: number; top: number; bottom: number }, began: number): void { this.#panels.card(set, box, began); }

  // ---- the panel and the cards (PanelHost) ----
  since(): number { return this.#file?.since ?? 0; }
  sounds(): boolean { return this.env.store.state.sounds.on; }
  /** To the middle; on a phone further right, where the key of the map's layers does not stand on its mark. */
  go(at: number): void { const { heat } = this.env, { t0, t1 } = heat.view; heat.goTo(isPhone() ? at - (t1 - t0) / 4 : at); }
  relight(): void { this.env.heat.invalidateHover(); }
}

/** What the pass knows of this device's clock: the service's time less its own, 0 where they agree but for a moment. */
function skewOf(pass: string | null): number { const exp = parsePass(pass)?.exp, ends = plus().passEnds, off = exp !== undefined && ends !== null ? exp - ends : 0; return Math.abs(off) > 60_000 ? off : 0; }
