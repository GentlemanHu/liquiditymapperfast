import { el } from '../dom.ts';
import { setTip } from '../tip.ts';
import { ARGUS, clockWords, type Says } from './argus-words.ts';

/**
 * Argus's clock. Its ring is full as a warning begins and empties over the hour, with the minutes left inside it; at rest it is a thin line, and a broken one
 * where Argus has not looked for a while or cannot be reached. In the ink of what it stands in: up or down it never says.
 */
const NS = 'http://www.w3.org/2000/svg';
const shape = (tag: string, a: Record<string, string>): SVGElement => { const n = document.createElementNS(NS, tag); for (const k in a) n.setAttribute(k, a[k]!); return n; };

export class ArgusRing {
  readonly root = shape('svg', { class: 'ar-ring', viewBox: '0 0 20 20', 'aria-hidden': 'true' });
  /** Sixty steps to the round, one a minute. */
  readonly #rest = shape('circle', { class: 'ar-arc', cx: '10', cy: '10', r: '8', pathLength: '60' }); readonly #minutes = shape('text', { x: '10', y: '13.1' });
  #key = '';
  constructor() { this.root.append(shape('circle', { class: 'ar-track', cx: '10', cy: '10', r: '8', pathLength: '60' }), this.#rest, this.#minutes); }
  turn(says: Says): void {
    const now = typeof says === 'object' ? says : null, look = now?.running.length ? 'runs' : says === 'missing' || now?.overdue ? 'late' : 'rest', left = now?.left ?? 0, key = `${look}${left}`; if (key === this.#key) return; this.#key = key;
    this.root.setAttribute('data-state', look); this.#rest.setAttribute('stroke-dasharray', `0 ${60 - left} ${left}`); this.#minutes.textContent = left ? String(left) : '';
  }
}

/** Its place in the bar: one button, as wide whatever it says, which opens all of it. */
export class ArgusKey {
  readonly button = el('button', { type: 'button', class: 'ar-key' }); readonly root = el('span', { class: 'split ar-split' }, this.button);
  #ring = new ArgusRing(); #said = '';
  constructor(press: (at: HTMLElement) => void) { this.button.append(el('span', { textContent: ARGUS }), this.#ring.root); this.button.onclick = () => { press(this.button); }; }
  say(says: Says): void { this.#ring.turn(says); const words = clockWords(says); if (words === this.#said) return; this.#said = words; setTip(this.button, words); this.button.setAttribute('aria-label', words.startsWith(ARGUS) ? words : `${ARGUS}. ${words}`); }
}
