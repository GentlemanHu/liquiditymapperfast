import { t } from '../i18n.ts';
import { el } from '../dom.ts';
import { compactBar } from '../device.ts';
import type { ViewName } from './switch.ts';

/**
 * The switch between the page's two views, as a thing: one lever in one slot, with a place at each end, and beside each its name and how much of the
 * past it shows. The place the lever is not at stands empty, in its outline. Everywhere
 * else in the bar a lamp can be lit beside another; a lever stands at one end or at the other, so it says before it is ever pressed that the page
 * shows one view at a time (Karl, 2026-12-23). A press on a word sends it there, a press on the slot to its other end. Pulled, it gives against a
 * spring and then goes over by itself, so there is no place between its two that it could be left at. In a touch screen's bar all of it is one key:
 * its words are smaller than a finger.
 */
export interface Lever { readonly root: HTMLElement; set(at: ViewName, coming?: boolean): void }

/** A hand that moved this far (px) pulls; a press may tremble as far as the second and is still a press. */
const PULLED = 3, PRESSED = 8;
/** How far of its way the lever gives before it goes over. */
const GIVES = 1 / 3;
/** What a pull of `by` px towards the other end does to a lever that has `way` px to go: it follows at half the hand's pace, and a third of the way along it is over. */
export const pulledBy = (by: number, way: number): { readonly place: number; readonly over: boolean } => { const k = Math.max(0, by) / Math.max(1, way) / 2; return { place: Math.min(GIVES, k), over: k >= GIVES }; };
export const otherView = (at: ViewName): ViewName => at === 'live' ? 'macro' : 'live';

/** The lever: a ridged grip with a lamp across it and a nose towards the word it stands at; and the seat it leaves empty. */
const SHAPE = 'M3 1h8.4q1 0 1.6.8l4.6 6.5q.8 1.2 0 2.4L13 17.2q-.6.8-1.6.8H3q-2 0-2-2V3q0-2 2-2z', SVG = '<svg viewBox="0 0 19 19" width="19" height="19" aria-hidden="true">';
const SEAT = `${SVG}<path class="mc-lv-seat" d="${SHAPE}"/><rect class="mc-lv-out" x="4" y="8" width="8.5" height="3" rx="1.2"/></svg>`;
const GRIP = `${SVG}<path class="mc-lv-body" d="${SHAPE}"/>`
  + '<path class="mc-lv-lit" d="M2 15.6V3.4q0-1.4 1.4-1.4h7.9q.6 0 1 .5l2 2.8"/><path class="mc-lv-ribs" d="M4 5.5h7M4 13.5h7"/><rect class="mc-lv-lamp" x="4" y="8" width="8.5" height="3" rx="1.2"/></svg>';

export function viewLever(now: ViewName, says: Readonly<Record<ViewName, { word: string; past: string; tip: string }>>, pick: (to: ViewName) => void): Lever {
  const end = (id: ViewName): HTMLElement => { const { word, past, tip } = says[id], name = el('b', { textContent: word }), w = el('span', { class: 'mc-end', role: 'radio', ariaLabel: `${word}, ${past}`, tip }, name, el('small', { textContent: past })); w.dataset.view = id; name.dataset.word = word; return w; };
  const ends = [end('live'), end('macro')], grip = el('span', { class: 'mc-lever' }), seat = (): HTMLElement => { const n = el('i', {}); n.innerHTML = SEAT; return n; }, slot = el('span', { class: 'mc-slot', ariaHidden: 'true' }, seat(), seat(), grip); grip.innerHTML = GRIP;
  const root = el('div', { class: 'mc-throw', role: 'radiogroup', ariaLabel: t('View') }, slot, ...ends);
  const at = (): ViewName => root.dataset.at as ViewName;
  const set = (to: ViewName, coming = false): void => {
    root.dataset.at = to; root.toggleAttribute('data-coming', coming);
    for (const w of ends) { const on = w.dataset.view === to; w.setAttribute('aria-checked', String(on)); w.tabIndex = on ? 0 : -1; }
  };
  /** Sent where it stands already, it knocks against its end: it was felt, and there is nothing to change. */
  const send = (to: ViewName): void => { if (to !== at()) { pick(to); return; } root.classList.remove('knock'); void root.offsetWidth; root.classList.add('knock'); };

  let down: { id: number; y: number; pulled: boolean } | null = null, skip = false;
  const loose = (): void => { root.classList.remove('held'); root.style.removeProperty('--at'); };
  // A press leaves the keyboard where it was: the arrow keys go on moving the chart, and throw the lever only for someone who came to it by Tab.
  root.addEventListener('mousedown', e => e.preventDefault());
  root.addEventListener('pointerdown', e => { if (e.button === 0) { down = { id: e.pointerId, y: e.clientY, pulled: false }; skip = false; } });
  root.addEventListener('pointermove', e => {
    if (!down || e.pointerId !== down.id) return;
    // Held only once it is being pulled: a press held from the start would no longer say which word it was on.
    if (!down.pulled) { if (Math.abs(e.clientY - down.y) < PULLED) return; down.pulled = true; root.classList.add('held'); try { root.setPointerCapture(e.pointerId); } catch { /* a pointer the browser no longer knows */ } }
    const up = at() === 'macro', q = pulledBy((e.clientY - down.y) * (up ? -1 : 1), slot.getBoundingClientRect().height - grip.getBoundingClientRect().height);
    if (q.over) { down = null; skip = true; loose(); pick(otherView(at())); return; }
    root.style.setProperty('--at', (up ? 1 - q.place : q.place).toFixed(3));
  });
  /** Let go before it went over, it springs back; the press of a hand that only trembled is a press all the same. */
  const drop = (e: PointerEvent, kept: boolean): void => {
    if (!down || e.pointerId !== down.id) return;
    const { pulled, y } = down; down = null; if (!pulled) return; skip = kept && Math.abs(e.clientY - y) > PRESSED; loose();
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
