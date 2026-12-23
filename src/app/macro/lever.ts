import { t } from '../i18n.ts';
import { el } from '../dom.ts';
import { compactBar } from '../device.ts';
import type { ViewName } from './switch.ts';

/**
 * The switch between the page's two views, as a thing: one lever in one slot, with a place at each end and a word beside each place. Everywhere
 * else in the bar a lamp can be lit beside another; a lever stands at one end or at the other, so it says before it is ever pressed that the page
 * shows one view at a time (Karl, 2026-12-23). A press on a word sends it there, a press on the slot to its other end, and it can be pulled. In a
 * touch screen's bar all of it is one key: its words are smaller than a finger.
 */
export interface Lever { readonly root: HTMLElement; set(at: ViewName, coming?: boolean): void }

const PULLED = 3;
/** Where the lever stands for a pointer at `y`: 0 at the upper end, 1 at the lower (the slot's top and height, the lever's height, all as they are on the screen). */
export const placeAt = (y: number, top: number, height: number, lever: number): number => Math.max(0, Math.min(1, (y - top - lever / 2) / Math.max(1, height - lever)));
/** The end it falls to when it is let go: the nearer one. */
export const endAt = (place: number): ViewName => place > 0.5 ? 'macro' : 'live';
export const otherView = (at: ViewName): ViewName => at === 'live' ? 'macro' : 'live';

/** The lever: a ridged grip with a lamp across it and a nose towards the word it stands at. */
const GRIP = '<svg viewBox="0 0 19 19" width="19" height="19" aria-hidden="true"><path class="mc-lv-body" d="M3 1h8.4q1 0 1.6.8l4.6 6.5q.8 1.2 0 2.4L13 17.2q-.6.8-1.6.8H3q-2 0-2-2V3q0-2 2-2z"/>'
  + '<path class="mc-lv-lit" d="M2 15.6V3.4q0-1.4 1.4-1.4h7.9q.6 0 1 .5l2 2.8"/><path class="mc-lv-ribs" d="M4 5.5h7M4 13.5h7"/><rect class="mc-lv-lamp" x="4" y="8" width="8.5" height="3" rx="1.2"/></svg>';

export function viewLever(now: ViewName, says: Readonly<Record<ViewName, { word: string; tip: string }>>, pick: (to: ViewName) => void): Lever {
  const end = (id: ViewName): HTMLElement => { const w = el('span', { class: 'mc-end', role: 'radio', textContent: says[id].word, tip: says[id].tip }); w.dataset.view = id; w.dataset.word = says[id].word; return w; };
  const ends = [end('live'), end('macro')], grip = el('span', { class: 'mc-lever' }), slot = el('span', { class: 'mc-slot', ariaHidden: 'true' }, el('i', {}), el('i', {}), grip); grip.innerHTML = GRIP;
  const root = el('div', { class: 'mc-throw', role: 'radiogroup', ariaLabel: t('View') }, slot, ...ends);
  const at = (): ViewName => root.dataset.at as ViewName;
  const set = (to: ViewName, coming = false): void => {
    root.dataset.at = to; root.toggleAttribute('data-coming', coming);
    for (const w of ends) { const on = w.dataset.view === to; w.setAttribute('aria-checked', String(on)); w.tabIndex = on ? 0 : -1; }
  };
  /** Sent where it stands already, it knocks against its end: it was felt, and there is nothing to change. */
  const send = (to: ViewName): void => { if (to !== at()) { pick(to); return; } root.classList.remove('knock'); void root.offsetWidth; root.classList.add('knock'); };

  let down: { id: number; y: number; pulled: boolean } | null = null, skip = false;
  // A press leaves the keyboard where it was: the arrow keys go on moving the chart, and throw the lever only for someone who came to it by Tab.
  root.addEventListener('mousedown', e => e.preventDefault());
  root.addEventListener('pointerdown', e => { if (e.button === 0) { down = { id: e.pointerId, y: e.clientY, pulled: false }; skip = false; } });
  root.addEventListener('pointermove', e => {
    if (!down || e.pointerId !== down.id) return;
    // Held only once it is being pulled: a press held from the start would no longer say which word it was on.
    if (!down.pulled) { if (Math.abs(e.clientY - down.y) < PULLED) return; down.pulled = true; root.classList.add('held'); try { root.setPointerCapture(e.pointerId); } catch { /* a pointer the browser no longer knows */ } }
    const s = slot.getBoundingClientRect(); root.style.setProperty('--at', placeAt(e.clientY, s.top, s.height, grip.getBoundingClientRect().height).toFixed(3));
  });
  const drop = (e: PointerEvent, kept: boolean): void => {
    if (!down || e.pointerId !== down.id) return;
    const { pulled } = down, place = Number(root.style.getPropertyValue('--at')); down = null; if (!pulled) return;
    skip = kept; root.classList.remove('held'); root.style.removeProperty('--at'); if (kept && endAt(place) !== at()) pick(endAt(place));
  };
  root.addEventListener('pointerup', e => drop(e, true)); root.addEventListener('pointercancel', e => drop(e, false));
  root.addEventListener('click', e => {
    if (skip) { skip = false; return; }
    const word = e.target instanceof Element ? e.target.closest<HTMLElement>('.mc-end') : null;
    send(!word || compactBar() ? otherView(at()) : word.dataset.view as ViewName);
  });
  root.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const to = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? 'live' : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 'macro' : e.key === ' ' || e.key === 'Enter' ? otherView(at()) : null;
    if (to) { e.preventDefault(); e.stopPropagation(); send(to); ends.find(w => w.dataset.view === at())?.focus({ preventScroll: true }); }
  });
  set(now); return { root, set };
}
