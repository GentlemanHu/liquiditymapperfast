import { t } from '../i18n.ts';
import { compactBar } from '../device.ts';
import { el, setHidden } from '../dom.ts';
import { closePanel, heading, note, openPanel } from '../ui.ts';
import { toggle } from './cards.ts';
import { dayWords } from './dates.ts';
import { AIMS } from './horizon-dots.ts';
import { HorizonFigure } from './horizon-figure.ts';
import { heldAs, madeOn, type HorizonRecord } from './horizon-file.ts';
import { stateWords, trustWords, type HorizonView } from './horizon-view.ts';
import type { MacroPage } from './page.ts';

/**
 * What Horizon is, in one card: a hundred dots on their way through the range, what was measured of such ranges against what they aim at, how the range
 * is made, what it is not, and how to use it. A visitor without a pass sees the same with a range made up, and nothing of what was measured.
 */
export function openHorizon(view: HorizonView, page: MacroPage, at: HTMLElement): void {
  let off = (): void => {};
  openPanel(at, { title: t('Horizon'), width: 480, align: 'left', stays: true, onClose: () => off() }, (_tools, body) => {
    const figure = new HorizonFigure(() => page.palette), said = el('p', { class: 'mc-hz-stand' }), held = note(''), keys = el('div', { class: 'mc-choices' }), foot = el('p', { class: 'panel-note mc-foot-note' }), draw = toggle(t('Draw it'), view.on, on => view.set(on));
    const see = el('button', { type: 'button', textContent: t('See the year ahead') }), plus = el('button', { type: 'button', class: 'pos-plus-link', textContent: t('See what Plus adds') }); see.onclick = () => { if (compactBar()) closePanel(); view.show(); }; plus.onclick = () => view.seePlus(plus); keys.append(draw, see, plus);
    const fill = (): void => {
      const { file, state } = view, locked = state === 'locked'; figure.show(file);
      const stands = file ? [view.late ? t('A newer one has not come yet: this is the last there is.') : '', trustWords(file.trust)].filter(Boolean) : [], made = !file?.lines.p50; said.textContent = stands.join(' '); setHidden(said, !stands.length);
      held.replaceChildren(...(file ? [] : [el('b', { textContent: locked ? t('Members see the measured figures here.') : stateWords(state) }), ' ']), [file ? `${heldSaid(file.record)} ${t('Counted on the ranges made from {from} to {to}. What was is no promise.', { from: dayWords(file.record.from), to: dayWords(file.record.to) })}` : '', made ? t('The range and the dots are an example, with no real price in it.') : ''].filter(Boolean).join(' '));
      foot.textContent = file ? t('Made from the close of {day} (UTC). The next one follows the next close.', { day: dayWords(madeOn(file)) }) : ''; setHidden(foot, !file);
      setHidden(draw, locked); setHidden(see, !view.due); setHidden(plus, !locked); draw.dataset.state = view.on ? 'on' : 'off'; draw.setAttribute('aria-pressed', String(view.on));
    };
    body.append(el('p', { class: 'mc-asks', textContent: t('How far could the price move over the next year?') }), said, figure.root, held, keys, heading(t('What it is')), note(t('The range the price could move in over the next year, made anew after every daily close. Of 100 prices the outer range aims to hold {wide} and the inner one {narrow}. The dotted line is the middle: as many end above it as below.', { wide: AIMS.wide, narrow: AIMS.narrow })),
      heading(t('How it is made')), note(t('From Bitcoin’s own earlier years: what followed days like today, made after each close on the server.')), heading(t('What it is not')), note(t('No target and no advice. It says how far the price could move, not which way.')),
      heading(t('How to use it')), el('ul', { class: 'mc-hz-use' }, ...[t('Point right of today: the row at the top left gives the two ranges of that day.'), t('Hold a price you have in mind against them: is it inside the inner range, the outer one, or beyond both?'), t('Read a range together with the figure at its edge: how many of 100 ended inside, beside what it aims at.')].map(textContent => el('li', { textContent }))), page.inGuide('macro-horizon'), foot);
    fill(); const heard = view.tell(fill); off = () => { heard(); figure.dispose(); };
  });
}

/** How the outer range held, said from the record alone, so that it is true of whatever the record says. */
export function heldSaid(r: HorizonRecord): string {
  const { as, to } = heldAs(r); switch (as) {
    case 'held': return t('At every distance the outer range held about what it aims at.');
    case 'near': return t('Up to {days} days on, the outer range held about what it aims at. Farther on it was too narrow: more prices ended outside than it leaves room for.', { days: to });
    case 'never': return t('The outer range was too narrow at every distance: more prices ended outside than it leaves room for.');
    default: return t('At some distances the outer range held about what it aims at, at others it was too narrow.');
  }
}
