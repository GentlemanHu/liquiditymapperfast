/** What is said of an area's lines (traces.ts): the words by the ring at the price now, and the Range panel's lines under "How they went". */
import { t, tn } from '../i18n.ts';
import { price as priceText } from '../format.ts';
import { lastedText } from './life-words.ts';
import { countOf, valueOf } from './range.ts';
import type { Seg } from './traces-paint.ts';
import type { SideCount, TracesSum } from './traces.ts';

/** Those still open, by the ring at the price now: "Still open · ▲ 52 longs 245 BTC · ▼ 20 shorts 102 BTC"; null where none is. */
export function openWords(s: TracesSum, coins: boolean): Seg[] | null {
  const size = (c: number): string => coins ? ` ${valueOf(c, 'coin')}` : s.mark !== null ? ` ${valueOf(c * s.mark, 'usd')}` : '';
  const parts: Seg[] = [];
  if (s.open.long) parts.push({ text: `▲ ${tn(s.open.long, '{n} long', '{n} longs', { n: countOf(s.open.long) })}${size(s.openCoins.long)}`, tone: 'buy' });
  if (s.open.short) parts.push({ text: `▼ ${tn(s.open.short, '{n} short', '{n} shorts', { n: countOf(s.open.short) })}${size(s.openCoins.short)}`, tone: 'sell' });
  if (!parts.length) return null;
  return [{ text: t('Still open'), tone: 'text' }, ...parts.flatMap(p => [{ text: ' · ', tone: 'text' as const }, p])];
}

/** A line of the panel: its label, and each side's figure (null: that side says nothing). */
export interface HowLine { label: string; long: string | null; short: string | null }
export interface HowWords { lines: HowLine[]; notes: string[] }

const both = (label: string, c: SideCount, text: (n: number, side: 'long' | 'short') => string | null): HowLine => ({ label, long: text(c.long, 'long'), short: text(c.short, 'short') });
const ofTotal = (n: number, total: number): string | null => total ? t('{n} of {total}', { n: countOf(n), total: countOf(total) }) : null;

/** The panel's lines of how the box's positions went, and its notes; null where none of them has a line. */
export function howWords(s: TracesSum): HowWords | null {
  const notes: string[] = [];
  const none = s.members - s.lines;
  if (none > 0) notes.push(tn(none, '{n} has no line: first seen before positions were followed.', '{n} have no line: first seen before positions were followed.', { n: countOf(none) }));
  if (!s.lines) return notes.length ? { lines: [], notes } : null;
  const lines: HowLine[] = [both(t('Still open'), s.open, n => countOf(n))];
  if (s.under && s.mark !== null) lines.push(both(t('Under water at {price}', { price: priceText(Math.round(s.mark), 1) }), s.under, (n, side) => ofTotal(n, s.open[side])));
  lines.push(both(t('Closed'), s.closed, n => countOf(n)));
  if (s.priced.long + s.priced.short) {
    lines.push(both(t('In their favour'), s.favour, (n, side) => ofTotal(n, s.priced[side])));
    lines.push({ label: t('Held, median'), long: s.heldMs.long === null ? null : lastedText(s.heldMs.long), short: s.heldMs.short === null ? null : lastedText(s.heldMs.short) });
  }
  if (s.between) notes.push(tn(s.between, '{n} closed between two checks hours apart: no price, no time held.', '{n} closed between two checks hours apart: no price, no time held.', { n: countOf(s.between) }));
  if (s.stale) notes.push(tn(s.stale, '{n} is no longer followed: its line ends where it was last seen.', '{n} are no longer followed: their lines end where they were last seen.', { n: countOf(s.stale) }));
  if (s.priced.long + s.priced.short) notes.push(t('In their favour: the price at the close past the average entry, its way; a move of the price, not a realised profit.'));
  return { lines, notes };
}
