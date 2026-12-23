import { t } from '../i18n.ts';
import { el } from '../dom.ts';
import { HoverCard } from '../hovercard.ts';
import type { InfoLine } from '../infobox.ts';
import { PLUS_NAME } from '../plus/name.ts';
import type { Palette } from '../theme.ts';
import { directionOn, stayOn, zoneOf } from './compass-file.ts';
import { dialShares, placeOf, readingText, zoneInks } from './compass-paint.ts';
import type { CompassView, Shown } from './compass-view.ts';
import { directionName, zoneName } from './compass-words.ts';
import { DAY } from './candles.ts';
import { dayWords, macroPrice } from './dates.ts';

/**
 * The Compass's place in the bar: a dial of its seven zones on the strip's own scale, the needle at what is shown and the reading under it. Its lamp
 * says it is drawn. Without a pass the dial is there with no needle and the mark of Plus: what it would say is not even asked for.
 */
const SVG = 'http://www.w3.org/2000/svg';
const node = (tag: string, a: Record<string, string>): SVGElement => { const n = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(a)) n.setAttribute(k, v); return n; };
const CX = 24, CY = 23, R = 19;
const at = (q: number, r = R): string => `${(CX - r * Math.cos(Math.PI * q)).toFixed(2)} ${(CY - r * Math.sin(Math.PI * q)).toFixed(2)}`;

export class CompassKey {
  readonly button = el('button', { type: 'button', class: 'led-btn mc-compass' });
  #zones: SVGElement[] = []; #needle = node('path', { class: 'mc-cneedle', d: `M${CX - 1.7} ${CY}L${CX - R + 3.4} ${CY}` }); #dial = node('svg', { class: 'mc-dial', viewBox: '0 0 48 26', 'aria-hidden': 'true' });
  #read = el('b', {}); #lock = el('span', { class: 'plus-tag locked', textContent: PLUS_NAME, hidden: true }); #card: HoverCard | null = null; #under = false; #levels = ''; #drawn = '';
  constructor(private view: CompassView, private palette: () => Palette, about: (at: HTMLElement) => void) {
    this.#dial.append(this.#needle, node('circle', { class: 'mc-chub', cx: String(CX), cy: String(CY), r: '2.1' })); this.#lay([1 / 7, 2 / 7, 3 / 7, 4 / 7, 5 / 7, 6 / 7]);
    const b = this.button; b.append(el('span', { class: 'mc-cname', textContent: t('Compass') }), this.#dial as unknown as Node, this.#read, this.#lock); b.onclick = () => { if (view.state === 'locked') view.seePlus(b); else view.set({ on: !view.on }); this.#hide(); };
    b.oncontextmenu = e => { e.preventDefault(); if (view.state === 'locked') return; this.#hide(); about(b); };
    b.onpointerenter = e => { if (e.pointerType !== 'touch') { this.#under = true; this.#say(); } }; b.onpointerleave = () => this.#hide();
  }
  /** The arcs of the seven zones between these places, a gap of a degree and a half where they meet. */
  #lay(meets: readonly number[]): void {
    const key = meets.map(m => m.toFixed(4)).join(); if (key === this.#levels) return; this.#levels = key; for (const z of this.#zones) z.remove();
    const ends = [0, ...meets, 1]; this.#zones = ends.slice(0, -1).map((a, i) => node('path', { class: 'mc-zone', d: `M${at(a + (i ? 0.008 : 0))}A${R} ${R} 0 0 1 ${at(ends[i + 1]! - (i < 6 ? 0.008 : 0))}` })); this.#dial.prepend(...this.#zones);
  }

  /** Turn it to what is shown; written only where it changes. */
  turn(): void {
    const { view } = this, state = view.state, s = view.shown(), p = this.palette(), inks = zoneInks(p), z = s ? zoneOf(s.m, s.c.file.levels) : -1, b = this.button;
    const key = `${state}|${view.on}|${s ? `${s.m.toFixed(4)}|${s.supposed}` : ''}|${inks[0]}`; if (key === this.#drawn) return; this.#drawn = key;
    if (s) this.#lay(dialShares(s.c.file.levels)); this.#zones.forEach((n, i) => { const style = (n as SVGElement & ElementCSSInlineStyle).style; style.stroke = s ? inks[i]! : ''; style.opacity = !s ? '' : i === z ? '1' : '0.5'; n.classList.toggle('here', i === z); });
    const d = (this.#dial as SVGElement & ElementCSSInlineStyle); d.dataset.state = !s ? 'none' : s.supposed ? 'supposed' : s.day < s.c.curveSince ? 'early' : 'known'; if (s) d.style.setProperty('--turn', `${(placeOf(s.m, s.c.file.levels) * 180).toFixed(1)}deg`);
    const locked = state === 'locked', lit = view.on ? 'on' : 'off'; this.#lock.hidden = !locked; b.classList.toggle('locked', locked); this.#read.hidden = locked; this.#read.textContent = s ? readingText(s.m) : state === 'loading' ? '···' : '–';
    if (b.dataset.state !== lit) b.dataset.state = lit; b.setAttribute('aria-pressed', String(view.on)); if (state === 'loading') b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy');
    b.setAttribute('aria-label', s ? `${t('Compass')}: ${readingText(s.m)}, ${zoneName(z as 0)}` : locked ? `${t('Compass')}, ${PLUS_NAME}` : t('Compass')); if (this.#under) this.#say();
  }

  #hide(): void { this.#under = false; this.#card?.hide(); }
  #say(): void {
    const { view } = this, s = view.shown(), box = this.button.getBoundingClientRect(), lines: InfoLine[] = [{ text: t('Compass'), bold: true }, { text: t('How far the price is from its balance: at ×1 it is there, at ×0.5 it is half of it.'), color: 'muted', wrap: true }];
    if (s) lines.push(...keyLines(s)); else if (view.state === 'locked') lines.push({ text: t('Seven zones, four signals, and what any price would read: tonight, or on a day of the next two years.'), wrap: true, rule: true }, { text: t('Part of Plus. Press to see what Plus adds.'), color: 'muted', wrap: true }); else lines.push({ text: stateWords(view), color: 'muted', rule: true, wrap: true });
    if (view.state !== 'locked') lines.push({ text: t('Press to draw it. A right click opens all it says.'), color: 'muted', rule: true, wrap: true });
    (this.#card ??= new HoverCard()).show(lines, box.left - 6, box.bottom - 8);
  }
}
function keyLines(s: Shown): InfoLine[] {
  const { c } = s, zone = zoneName(zoneOf(s.m, c.file.levels)), day = dayWords(c.days.from + s.day * DAY), stay = s.supposed ? null : stayOn(c, s.day), way = s.supposed ? null : directionOn(c, s.day);
  return [{ label: s.supposed ? t('Supposed') : day, text: `${readingText(s.m)} · ${zone}`, rule: true }, ...(stay ? [{ label: t('In that zone since'), text: dayWords(c.days.from + (s.day - stay.days + 1) * DAY) }] : []), ...(way ? [{ label: t('Direction'), text: directionName(way) }] : []), { label: t('Balance'), text: macroPrice(s.balance) }];
}
/** Why there is no reading, for a member. */
export function stateWords(view: CompassView): string {
  switch (view.state) {
    case 'loading': return t('Loading it…'); case 'waiting': return t('It is being worked out right now and comes in a moment.'); case 'absent': return t('The service this page reads from has no Compass yet.');
    default: return t('It could not be loaded. It is asked for again in a minute.');
  }
}
