/**
 * The picture in the positions' help: 1 BTC bought at 50,000, where its circle stays, and 1 BTC more at 46,000, where its line steps to the average,
 * 48,000; then the price comes back and the position closes at 49,000, at the cross. Drawn in the theme's colours; the candles are faint and grey,
 * so the only colour is the position's. Its width is the text's (`.help-fig`), one viewBox unit a pixel at about 350.
 */
import { t } from '../i18n.ts';

const W = 350, H = 124;
/** The closes of the candles, the first one the first candle's open. */
const PATH = [50_350, 50_150, 50_000, 49_300, 48_500, 47_700, 46_700, 46_000, 46_300, 47_100, 47_800, 48_500, 49_000];
/** The candles opened, added and closed in, and where the labels begin (the room right of it is theirs). */
const OPENED = 1, ADDED = 6, CLOSED = 11, LABELS = 250;
const x = (i: number): number => 20 + i * 18;
const y = (price: number): number => 12 + (50_700 - price) / 5_300 * (H - 22);

type Attrs = Record<string, string | number>;
const NS = 'http://www.w3.org/2000/svg';
function mark(parent: Element, name: string, attrs: Attrs, text?: string): void {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  parent.append(node);
}

export function lifeFigure(): Element {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'help-fig'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('A position of 1 BTC opened at 50,000. With 1 BTC added at 46,000 its line steps down to the average, 48,000, and where it closed, at 49,000, stands a cross.'));
  const xo = x(OPENED), xa = x(ADDED), xc = x(CLOSED), opened = y(50_000), added = y(46_000), average = y(48_000), closed = y(49_000);
  // The prices, each a dotted line from its mark to its label.
  for (const [from, at, colour] of [[xa + 4, opened, 'var(--muted)'], [xc + 8, closed, 'var(--bid)'], [xc + 6, average, 'var(--muted)'], [xa + 8, added, 'var(--muted)']] as const) {
    mark(svg, 'line', { x1: from, x2: LABELS - 5, y1: at, y2: at, stroke: colour, 'stroke-dasharray': '2 3' });
  }
  const candles = document.createElementNS(NS, 'g');
  candles.setAttribute('opacity', '.45');
  for (let i = 1; i < PATH.length; i++) {
    const open = PATH[i - 1]!, close = PATH[i]!, at = x(i - 1), top = Math.max(open, close), low = Math.min(open, close);
    mark(candles, 'line', { x1: at, x2: at, y1: y(top + 130 + (i * 37) % 90), y2: y(low - 110 - (i * 53) % 90), stroke: 'var(--muted)' });
    mark(candles, 'rect', { x: at - 4.5, y: y(top), width: 9, height: Math.max(1.5, y(low) - y(top)), fill: close > open ? 'var(--bg)' : 'var(--muted)', stroke: 'var(--muted)' });
  }
  svg.append(candles);
  // What was bought later, dashed; then the position: its circle, its line with the step, and the cross.
  mark(svg, 'circle', { cx: xa, cy: added, r: 6, fill: 'none', stroke: 'var(--bid)', 'stroke-width': 1.8, 'stroke-dasharray': '2.4 2.4' });
  mark(svg, 'path', { d: `M${xo + 9} ${opened} H${xa} V${average} H${xc} V${closed}`, fill: 'none', stroke: 'var(--bid)', 'stroke-width': 1.8, 'stroke-linejoin': 'round' });
  mark(svg, 'circle', { cx: xa, cy: average, r: 3.4, fill: 'var(--bid)' });
  mark(svg, 'path', { d: `M${xc - 4.5} ${closed - 4.5} l9 9 m0 -9 l-9 9`, fill: 'none', stroke: 'var(--bid)', 'stroke-width': 2.4, 'stroke-linecap': 'round' });
  mark(svg, 'circle', { cx: xo, cy: opened, r: 8, fill: 'var(--bid)', 'fill-opacity': .24, stroke: 'var(--bid)', 'stroke-width': 2.2 });
  mark(svg, 'text', { x: LABELS, y: opened + 2 }, t('1 BTC at 50,000'));
  mark(svg, 'text', { x: LABELS, y: closed + 4, class: 'main' }, t('Closed at 49,000'));
  mark(svg, 'text', { x: LABELS, y: average + 6 }, t('Average 48,000'));
  mark(svg, 'text', { x: LABELS, y: added + 4 }, t('+1 BTC at 46,000'));
  return svg;
}
