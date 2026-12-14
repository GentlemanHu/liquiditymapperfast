/**
 * What the pop-ups of the positions followed until they close say (lives.ts, live-orders.ts): few lines, what it made first, then how it went. An open
 * position's figure is now's; a closed one is said by how far the price had gone for or against it, never as dollars made (how it was closed is
 * between two checks). Pure (tests/app-positions-lives.test.mts).
 */
import { clock, clockSeconds, price as priceText, usd as usdText } from '../format.ts';
import type { InfoLine } from '../infobox.ts';
import { t, tn } from '../i18n.ts';
import { agoText } from '../panes/ladder-info.ts';
import { amount, inCoins } from '../units.ts';
import type { Life } from './format.ts';
import { groupLabel } from './group-words.ts';
import type { LiveOrder, LivePosition } from './live-orders.ts';
import { longerThan } from './lives.ts';
import { BAND_GROUPS } from './model.ts';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** How long something lasted: "40 s", "12 min", "4 h 50 min", "1 d 15 h", "12 days". */
export function lastedText(ms: number): string {
  if (ms < 90_000) return t('{n} s', { n: Math.max(1, Math.round(ms / 1_000)) });
  const m = Math.round(ms / MIN);
  if (m < 60) return tn(m, '{n} min', '{n} min');
  if (m < 24 * 60) return m % 60 ? t('{h} h {m} min', { h: String(Math.floor(m / 60)), m: String(m % 60) }) : tn(m / 60, '{n} h', '{n} h');
  const h = Math.round(ms / HOUR);
  return h < 7 * 24 && h % 24 ? t('{d} d {h} h', { d: String(Math.floor(h / 24)), h: String(h % 24) }) : tn(Math.round(ms / DAY), '{n} day', '{n} days');
}
/** Coins in the page's units: as they are, or worth what they were at `price`. */
const coinsText = (coins: number, price: number): string => amount(inCoins() ? coins : coins * price);
const share = (v: number): string => `${v < 0 ? '−' : '+'}${(Math.abs(v) * 100).toFixed(1)}%`;

/** Past this, what is said of an open position is said of the moment it was known to. */
export const LIFE_STALE_MS = 2 * HOUR;
export const isStale = (life: Life, now: number): boolean => !life.end && now - life.asOf > LIFE_STALE_MS;

/** How its size changed, or '' where it did not. */
function sizeWords(life: Life): string {
  const size = coinsText(life.coins0, life.first), most = coinsText(life.most, life.first), adds = life.steps.length, reduced = !life.end && life.coins < life.most * 0.98;
  if (adds && !reduced) return adds > 11 ? t('started at {size}, added many times', { size }) : tn(adds, 'started at {size}, added once', 'started at {size}, added {n} times', { size });
  if (life.most > life.coins0 * 1.02) return t('started at {size}, at most {most}', { size, most });
  return reduced ? t('started at {size}, since reduced', { size }) : '';
}

/** A position's box. `price`: the price now, or for one known only to an earlier moment the price then; null while it is not known. `trader`: its group's name, '' for none. */
export function lifeLines(life: Life, o: { now: number; price: number | null; trader: string; held: readonly (number | null)[] | null }): InfoLine[] {
  const long = life.side > 0, stale = isStale(life, o.now), end = life.end, size = coinsText(end ? life.most : life.coins, end ? end.price : o.price ?? life.entry);
  const lines: InfoLine[] = [{ text: `${long ? '▲' : '▼'} ${long ? t('Long') : t('Short')} · ${size} · ${end ? t('closed') : stale ? t('open then') : t('still open')}`, bold: true, color: long ? 'below' : 'above' }];
  if (end) {
    // The words say which way, so the figure against it carries no minus of its own.
    const move = life.side * (end.price / life.entry - 1), size = `${(Math.abs(move) * 100).toFixed(1)}%`;
    lines.push({ label: t('Price move'), text: size === '0.0%' ? '≈ 0.0%' : move > 0 ? t('{move} in its favour', { move: `≈ +${size}` }) : t('{move} against it', { move: `≈ ${size}` }), bold: true });
  } else if (o.price !== null) {
    const made = life.side * life.coins * (o.price - life.entry), figure = `≈ ${made < 0 ? '−' : '+'}$${usdText(Math.abs(made))} · ${share(life.side * (o.price / life.entry - 1))}`;
    lines.push({ label: stale ? (made < 0 ? t('Loss then') : t('Profit then')) : made < 0 ? t('Loss now') : t('Profit now'), text: figure, bold: true });
  }
  if (end) {
    lines.push({ label: t('Held'), text: lastedText((end.from + end.to) / 2 - life.t), rule: true });
    const from = clock(end.from, true), to = clock(end.to, true), sameDay = from.slice(0, -5) === to.slice(0, -5);
    lines.push(from === to ? { label: t('Closed'), text: to } : { label: t('Closed between'), text: t('{from} and {to}', { from, to: clock(end.to, !sameDay) }) });
  } else if (stale) {
    lines.push({ label: t('Still open at'), text: clock(life.asOf, true), rule: true });
  } else {
    const ms = o.now - life.t, span = lastedText(ms), n = longerThan(o.held, ms);
    lines.push({ label: t('Open for'), text: n >= 6 ? t('{span} · longer than {n} in 10', { span, n }) : span, rule: true });
  }
  const entry = priceText(life.entry, 1), first = priceText(life.first, 1);
  lines.push({ label: t('Average entry'), text: end ? t('{price} · price then {then}', { price: entry, then: priceText(end.price, 1) }) : entry === first ? entry : t('{price} · first {first}', { price: entry, first }) });
  const sized = sizeWords(life);
  if (sized) lines.push({ label: t('Size'), text: sized });
  if (o.trader) lines.push({ label: t('Trader'), text: o.trader });
  return lines;
}

/** What an order did, in words. */
export function didText(o: Pick<LiveOrder, 'did' | 'long'>): string {
  switch (o.did) {
    case 'opened': return o.long ? t('Opened a long') : t('Opened a short');
    case 'added': return o.long ? t('Added to a long') : t('Added to a short');
    case 'reduced': return o.long ? t('Reduced a long') : t('Reduced a short');
    case 'closed': return o.long ? t('Closed a long') : t('Closed a short');
    case 'turned': return o.long ? t('Turned from short to long') : t('Turned from long to short');
    case 'several': return '';
  }
}
const whenLabel = (o: LiveOrder): string => o.did === 'opened' ? t('Opened') : o.did === 'added' ? t('Added') : o.did === 'reduced' ? t('Reduced') : o.did === 'closed' ? t('Closed') : t('Turned');

/**
 * The box of a trade's bubble whose order is told apart. `position`: the one it opened or ended, where that is followed; `confirmed`: one of HyperTracker's
 * checks has found it; `circle`: its circle is on the map.
 */
export function orderLines(o: LiveOrder, at: { now: number; position: LivePosition | null; confirmed: boolean; circle: boolean; venue: string }): InfoLine[] {
  const buy = o.side > 0, ms = at.now - o.t, when = ms < HOUR ? agoText(ms) : `${clock(o.t, true).slice(0, -5)}${clockSeconds(o.t)}`;
  const lines: InfoLine[] = [{ text: `${buy ? '▲' : '▼'} ${didText(o)} · ${amount(inCoins() ? o.usd / o.price : o.usd)}`, bold: true, color: buy ? 'buy' : 'sell', mark: at.venue }];
  const trader = BAND_GROUPS[o.band];
  if (trader) lines.push({ label: t('Trader'), text: groupLabel(trader), bold: true });
  lines.push({ label: whenLabel(o), text: t('{when} · at {price}', { when, price: priceText(o.price, 1) }) });
  const p = at.position;
  if (p && (o.did === 'opened' || o.did === 'turned')) {
    if (p.end) lines.push({ label: t('Its position'), text: t('closed after {span}', { span: lastedText((p.end.from + p.end.to) / 2 - p.t) }) });
    else if (!at.confirmed && !p.until) lines.push({ label: t('Next check'), text: t('confirms it'), color: 'muted' });
    else if (!p.until) lines.push({ label: t('Its position'), text: t('still open') });
  } else if (p && o.did === 'closed' && at.circle) lines.push({ label: t('Its circle'), text: t('ends here'), color: 'muted' });
  return lines;
}
