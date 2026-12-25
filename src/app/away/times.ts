import { el } from '../dom.ts';
import { anchorDay } from '../format.ts';
import { t, tn } from '../i18n.ts';
import { drawn } from './drawn.ts';

/**
 * When it would have rung lately: a dot a message, a column a day, the day above and the night below, shaded, so that whoever thinks of switching it on sees
 * how often it comes and whether it wakes them. By the clock of the device, which is the one its owner sleeps by. tests/away-times.test.mts.
 */
const DAY = 86_400_000, HOUR = 3_600_000;
export const WEEKS = 4, NIGHT = { from: 23, to: 7 } as const;
const DAYS = WEEKS * 7;

export interface Spot { /** 0: the oldest day shown, `days - 1`: today. */ readonly day: number; /** Hours since 7 in the morning of that day, 0 to 24; the night begins at 16. */ readonly hour: number; readonly night: boolean }
/** Local wall time as if it were UTC, so that days are 24 hours long whatever the clocks do. */
const wall = (at: number): number => at - new Date(at).getTimezoneOffset() * 60_000;
/** Those of the last four weeks, each with its place. */
export function spotsOf(times: readonly number[], now: number): Spot[] {
  const turn = (at: number): number => wall(at) - NIGHT.to * HOUR, today = Math.floor(turn(now) / DAY), awake = NIGHT.from - NIGHT.to;
  return times.filter(at => at <= now).map(at => { const day = Math.floor(turn(at) / DAY) - today + DAYS - 1, hour = (turn(at) % DAY + DAY) % DAY / HOUR; return { day, hour, night: hour >= awake }; }).filter(s => s.day >= 0);
}

const WIDTH = 352, TALL = 60, LEFT = 2;
/** The picture and the line that says it in figures; nothing where nothing came. */
export function lately(times: readonly number[], now = Date.now()): HTMLElement[] {
  const spots = spotsOf(times, now); if (!spots.length) return [];
  const step = (WIDTH - 2 * LEFT) / DAYS, hour = TALL / 24, dusk = (NIGHT.from - NIGHT.to) * hour, nights = spots.filter(s => s.night).length;
  const svg = drawn('svg', { viewBox: `0 0 ${WIDTH} ${TALL}`, 'aria-hidden': 'true' }, drawn('rect', { class: 'aw-night', x: 0, y: dusk, width: WIDTH, height: TALL - dusk }), ...Array.from({ length: WEEKS - 1 }, (_, week) => drawn('path', { class: 'aw-week', d: `M${LEFT + (week + 1) * 7 * step} 0V${TALL}` })),
    ...spots.map(s => drawn('circle', { class: 'aw-spot', cx: (LEFT + (s.day + .5) * step).toFixed(1), cy: (s.hour * hour).toFixed(1), r: 2.4 })));
  const from = now - (DAYS - 1) * DAY, said = nights ? tn(spots.length, '{n} warning in four weeks, {nights} at night ({from} to {to}).', '{n} warnings in four weeks, {nights} of them at night ({from} to {to}).', { nights, from: `${NIGHT.from}:00`, to: `${NIGHT.to}:00` }) : tn(spots.length, '{n} warning in four weeks, not at night.', '{n} warnings in four weeks, none of them at night.');
  return [el('div', { class: 'aw-lately' }, el('span', { textContent: t('Day') }), el('span', { textContent: t('Night') }), svg, el('div', { class: 'aw-days' }, el('span', { textContent: anchorDay(from, now) }), el('span', { textContent: t('Today') }))), el('p', { class: 'panel-note', textContent: said })];
}
