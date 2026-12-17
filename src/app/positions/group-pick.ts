/**
 * Whose positions are shown, as one control wherever it is chosen: the pane's header, the panel of the Chart deck's button, the Range panel. One group
 * at a time (Karl, 2026-12-13: "should we add groups to the new positions pane as well?"; the advisers' answer: yes, the eight by all-time profit, one
 * at a time in the same bars): a list of +PnL, −PnL and Everyone, then the eight under their heading, then the eight by account size under theirs (Karl,
 * 2026-12-16), its box always saying the one chosen. Eight the files read do not tell apart (`Positions.banded`, `accounted`) are left out, so no choice is
 * offered that would draw nothing; without either it is the three buttons it was before.
 */
import { el } from '../dom.ts';
import { t } from '../i18n.ts';
import { nicknamesOn } from '../trader-names.ts';
import { segmented } from '../ui.ts';
import { bandChoices, groupChoices, sizeChoices } from './group-words.ts';
import { isGroup, type PositionsGroup } from './model.ts';

export class GroupPick {
  readonly root = el('span', { class: 'pos-pick' });
  #key = '';
  #select: HTMLSelectElement | null = null;
  #seg: HTMLElement | null = null;

  constructor(private readonly state: () => { group: PositionsGroup; banded: boolean; accounted: boolean }, private readonly choose: (group: PositionsGroup) => void, private readonly plain = false) { this.sync(); }

  /** Say the group chosen. The control itself is made again only when what it offers changes, so the keyboard stays on it. */
  sync(): void {
    const { group, banded, accounted } = this.state(), key = banded || accounted ? `list|${banded}|${accounted}|${nicknamesOn()}` : 'seg';
    if (key !== this.#key) {
      this.#key = key;
      const pick = (value: string): void => { if (isGroup(value) && value !== this.state().group) this.choose(value); };
      if (banded || accounted) {
        const select = this.#select = el('select', { class: 'pos-who', ariaLabel: t('Traders'), tip: t('Whose positions are shown, in the bars, the table and the circles: +PnL, −PnL, everyone, or one group by all-time profit or by account size.') });
        const options = (of: readonly [PositionsGroup, string][]): HTMLElement[] => of.map(([value, label]) => el('option', { value, textContent: label }));
        select.append(...options(groupChoices()), ...(banded ? [el('optgroup', { label: t('All-time profit') }, ...options(bandChoices()))] : []), ...(accounted ? [el('optgroup', { label: t('Account size') }, ...options(sizeChoices()))] : []));
        select.addEventListener('change', () => { pick(select.value); });
        this.#seg = null;
        this.root.replaceChildren(select);
      } else {
        const seg = this.#seg = segmented(groupChoices(), group, pick);
        seg.classList.toggle('plain', this.plain); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', t('Traders'));
        this.#select = null;
        this.root.replaceChildren(seg);
      }
    }
    if (this.#select && this.#select.value !== group) this.#select.value = group;
    groupChoices().forEach(([value], i) => {
      const b = this.#seg?.children[i];
      if (!b || b.getAttribute('aria-pressed') === String(value === group)) return;
      b.classList.toggle('on', value === group); b.setAttribute('aria-pressed', String(value === group));
    });
  }
}
