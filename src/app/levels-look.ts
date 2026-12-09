/**
 * The Levels control's Appearance section (Karl, 2026-12-09: "different math options ... for advanced users"; the choices and their names
 * settled with Astra and Neon over two rounds): how the levels' dollars become length and shade, folded under one row that says what is
 * chosen. Three choices, each two buttons, a small picture that moves from the old look to the new when one is pressed (at once with reduced
 * motion), and the chosen one's line under it:
 *
 * - Bar length: Steady (the default: liq-math.ts `steadyScale`) or Fit view (`fitScale`); its picture's top row, over a dashed edge, is a row
 *   off screen, which Steady counts and Fit view does not;
 * - Lane shading: Balanced (the default: `laneHeat`) or Find gaps (`gapsHeat`);
 * - Take profits: Same scale (the default) or Own scale, while they stand beside liquidations or stops.
 *
 * The pictures are drawn from fixed sample rows through the same rules the map uses, so they look the same whatever the levels hold, while
 * those load too. Every choice is free.
 */
import { el } from './dom.ts';
import { t } from './i18n.ts';
import { gapsHeat, laneHeat, RULER_SHARE } from './liq-math.ts';
import type { LiqLevelSettings } from './liq-url.ts';
import type { LiqChoice } from './liq-view.ts';

/** The three choices, each its saved field and its two values (the first the default, saved as absent). */
export type LookChoice = 'bars' | 'lanes' | 'takes';
const FIELD = { bars: 'barLength', lanes: 'laneShading', takes: 'takesScale' } as const satisfies Record<LookChoice, keyof LiqLevelSettings>;
const OTHER = { bars: 'fit', lanes: 'gaps', takes: 'own' } as const;

/** Whether a choice is at its other value (Fit view, Find gaps, Own scale). */
export const lookOther = (s: Partial<LiqChoice>, choice: LookChoice): boolean => s[FIELD[choice]] === OTHER[choice];
/** The change a press writes: the other value, or absent for the default. */
export const lookChange = (choice: LookChoice, other: boolean): Partial<LiqLevelSettings> => ({ [FIELD[choice]]: other ? OTHER[choice] : undefined });

/** A choice's name, its value's name and the line that says what it gives. */
export function lookWords(choice: LookChoice, other: boolean): { title: string; name: string; hint: string } {
  if (choice === 'bars') return other
    ? { title: t('Bar length'), name: t('Fit view'), hint: t('The largest row on screen sets the scale, so zoomed in the bars use the room. Bars change as rows come into view.') }
    : { title: t('Bar length'), name: t('Steady'), hint: t('The largest row on screen or near it sets the scale, so the bars keep their length as you move the chart.') };
  if (choice === 'lanes') return other
    ? { title: t('Lane shading'), name: t('Find gaps'), hint: t('Every row that holds anything is tinted, so a blank row is an empty one.') }
    : { title: t('Lane shading'), name: t('Balanced'), hint: t('Large amounts stand out; small ones stay faint, and the smallest are not drawn.') };
  return other
    ? { title: t('Take profits'), name: t('Own scale'), hint: t('Take profits stretched to the column\'s width, to see where they gather.') }
    : { title: t('Take profits'), name: t('Same scale'), hint: t('Take profits on the levels\' scale, so you see where they outweigh the liquidations and stops.') };
}

/** The folded row's words: what each choice shown is set to. */
export const lookSummary = (s: Partial<LiqChoice>, shown: readonly LookChoice[]): string => shown.map(choice => lookWords(choice, lookOther(s, choice)).name).join(' · ');

/** The bars' sample: a row just out of view, larger than any in it, then four rows in view (dollars). */
export const BAR_SAMPLE = { out: 18, in: [12, 7, 4, 1] } as const;
/**
 * Each sample bar's length as a share of the width under a bar length: Steady counts the row out of view (it is near), Fit view only the rows
 * in view; the row out of view is drawn faint under Fit view, which does not count it, and never longer than the width.
 */
export function barSample(other: boolean): { out: number; in: number[] } {
  const ruler = (other ? Math.max(...BAR_SAMPLE.in) : Math.max(BAR_SAMPLE.out, ...BAR_SAMPLE.in)) / RULER_SHARE;
  return { out: Math.min(1, BAR_SAMPLE.out / ruler), in: BAR_SAMPLE.in.map(v => v / ruler) };
}
/** The lanes' sample: an empty row, then rows from $4K to $24M. */
export const LANE_SAMPLE = [0, 4e3, 2e4, 1e5, 4e5, 1.5e6, 6e6, 2.4e7] as const;
/** Each sample cell's strength under a shading, by the map's own rules. */
export function laneSample(other: boolean): number[] {
  const heat = (other ? gapsHeat : laneHeat)(LANE_SAMPLE, LANE_SAMPLE[LANE_SAMPLE.length - 1]!);
  return LANE_SAMPLE.map(v => heat(v));
}
/** The take profits' sample: the levels' curve and theirs, a quarter of it, each a share of the width under a take-profit scale. */
export function takeSample(other: boolean): { levels: number; takes: number } {
  return { levels: 0.9, takes: other ? 0.94 : 0.9 * 0.27 };
}

export interface LookSection { root: HTMLElement; sync(s: LiqChoice, shown: readonly LookChoice[]): void }

/** Whether the section is unfolded: kept for the page's life, so a reopened control shows it as it was left. */
let unfolded = false;

/** The Appearance section: `set` writes a change to the levels' setting (the control's own `set`). */
export function createLookSection(set: (change: Partial<LiqLevelSettings>) => void, idBase: string): LookSection {
  const bodyId = `${idBase}-look`;
  const sum = el('span', { class: 'lv-fold-sum' });
  const head = el('button', { type: 'button', class: 'lv-fold' }, el('span', { class: 'lv-fold-name', textContent: t('Appearance') }), sum, el('span', { class: 'lv-fold-mark', ariaHidden: 'true' }));
  head.setAttribute('aria-controls', bodyId);
  const body = el('div', { class: 'lv-look', id: bodyId });
  const rows = new Map<LookChoice, { row: HTMLElement; pic: HTMLElement; buttons: [HTMLButtonElement, HTMLButtonElement]; hint: HTMLElement; paint: (other: boolean) => void }>();
  let held: LiqChoice | null = null, shownNow: readonly LookChoice[] = [];
  const timers: number[] = [];
  for (const choice of ['bars', 'lanes', 'takes'] as const) {
    const titleId = `${bodyId}-${choice}`;
    const seg = el('div', { class: 'lv-seg', role: 'radiogroup' });
    seg.setAttribute('aria-labelledby', titleId);
    const buttons = [false, true].map(other => {
      const b = el('button', { type: 'button', class: 'lv-radio', role: 'radio', textContent: lookWords(choice, other).name });
      b.dataset.look = `${choice}-${other ? 'other' : 'default'}`; b.dataset.focus = `lv-look-${choice}-${other ? 1 : 0}`;
      b.addEventListener('click', () => set(lookChange(choice, other)));
      b.addEventListener('keydown', e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault(); set(lookChange(choice, !other)); buttons[other ? 0 : 1]!.focus();
      });
      seg.append(b);
      return b;
    }) as [HTMLButtonElement, HTMLButtonElement];
    const { pic, paint } = picture(choice);
    const hint = el('p', { class: 'lv-hint lv-look-hint' });
    const row = el('div', { class: 'lv-look-row' }, el('p', { class: 'lv-sub', id: titleId, textContent: lookWords(choice, false).title }), seg, pic, hint);
    row.dataset.look = choice;
    body.append(row);
    rows.set(choice, { row, pic, buttons, hint, paint });
  }
  const root = el('div', { class: 'lv-sec lv-look-sec' }, head, body);
  const fold = (open: boolean): void => {
    unfolded = open; body.hidden = !open; head.setAttribute('aria-expanded', String(open)); head.classList.toggle('unfolded', open);
  };
  // Unfolded by a press, each picture shows the other choice for a moment and moves to the one chosen, one after another, so what a choice
  // changes is seen before it is read; with reduced motion they stand as chosen.
  const demo = (): void => {
    for (const id of timers.splice(0)) window.clearTimeout(id);
    if (!held || reducedMotion()) return;
    shownNow.forEach((choice, i) => {
      const r = rows.get(choice);
      if (!r || !held) return;
      r.pic.classList.add('jump'); r.paint(!lookOther(held, choice)); void r.pic.offsetWidth; r.pic.classList.remove('jump');
      timers.push(window.setTimeout(() => { if (held) r.paint(lookOther(held, choice)); }, 420 + i * 260));
    });
  };
  // Unfolded at the foot of a short window, the section is scrolled into sight first, so its pictures move where they are seen.
  head.addEventListener('click', () => {
    fold(!unfolded);
    if (!unfolded) return;
    root.scrollIntoView?.({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    demo();
  });
  fold(unfolded);
  return {
    root,
    sync(s, shown) {
      held = s; shownNow = shown;
      root.hidden = shown.length === 0;
      const said = lookSummary(s, shown);
      if (sum.textContent !== said) sum.textContent = said;
      for (const [choice, r] of rows) {
        const show = shown.includes(choice), other = lookOther(s, choice);
        r.row.hidden = !show;
        r.buttons.forEach((b, i) => { const chosen = (i === 1) === other; b.classList.toggle('sel', chosen); b.setAttribute('aria-checked', String(chosen)); b.tabIndex = chosen ? 0 : -1; });
        const hint = lookWords(choice, other).hint;
        if (r.hint.textContent !== hint) r.hint.textContent = hint;
        r.paint(other);
      }
    },
  };
}

/**
 * A choice's picture: bars of a sample with a row out of view above a dashed edge (bar length), a lane of sample cells (shading), or the
 * levels' curve over the take profits' (take profits), each moved to the value chosen by `paint`. The stylesheet moves them (a width or an
 * opacity transition), so a press shows the old look becoming the new; with reduced motion they are set at once.
 */
function picture(choice: LookChoice): { pic: HTMLElement; paint: (other: boolean) => void } {
  const pic = el('div', { class: `lv-pic lv-pic-${choice}`, ariaHidden: 'true' });
  if (choice === 'bars') {
    const out = el('i', { class: 'lv-pic-bar lv-pic-out' }), bars = BAR_SAMPLE.in.map(() => el('i', { class: 'lv-pic-bar' }));
    pic.append(el('span', { class: 'lv-pic-beyond' }, el('span', { class: 'lv-pic-note', textContent: t('Off screen') }), el('span', { class: 'lv-pic-row' }, out)), el('span', { class: 'lv-pic-view' }, ...bars.map(b => el('span', { class: 'lv-pic-row' }, b))));
    return { pic, paint: other => { const w = barSample(other); out.style.width = pct(w.out); out.classList.toggle('faint', other); bars.forEach((b, i) => { b.style.width = pct(w.in[i]!); }); } };
  }
  if (choice === 'lanes') {
    const cells = LANE_SAMPLE.map(() => el('i', { class: 'lv-pic-cell' }));
    pic.append(...cells);
    return { pic, paint: other => { laneSample(other).forEach((a, i) => { cells[i]!.style.opacity = a.toFixed(3); }); } };
  }
  const levels = el('i', { class: 'lv-pic-bar lv-pic-curve' }), takes = el('i', { class: 'lv-pic-bar lv-pic-tp' });
  pic.append(el('span', { class: 'lv-pic-row' }, levels), el('span', { class: 'lv-pic-row' }, takes));
  return { pic, paint: other => { const w = takeSample(other); levels.style.width = pct(w.levels); takes.style.width = pct(w.takes); } };
}

const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const pct = (share: number): string => `${(Math.max(0, Math.min(1, share)) * 100).toFixed(1)}%`;
