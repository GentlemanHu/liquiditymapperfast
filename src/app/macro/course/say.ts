import { language, t, tn } from '../../i18n.ts';
import { dayWords } from '../dates.ts';
import type { Fall, FallId, Low, Truth } from './truth.ts';
import { LOWS } from './truth.ts';

/** How the course writes its numbers, days and lists. Pure. */
const formats = new Map<string, Intl.DateTimeFormat>();
function written(time: number, options: Intl.DateTimeFormatOptions): string {
  const key = `${language()}|${JSON.stringify(options)}`; let f = formats.get(key); if (!f) formats.set(key, f = new Intl.DateTimeFormat(language(), { ...options, timeZone: 'UTC' })); return f.format(time);
}
/** A day in a sentence: "March 14, 2024"; short, for the chart: "Mar 14, 2024"; and its month alone: "March 2024". */
export const day = (T: Truth, i: number): string => written(T.time(i), { year: 'numeric', month: 'long', day: 'numeric' });
export const short = (T: Truth, i: number): string => dayWords(T.time(i));
export const month = (T: Truth, i: number): string => written(T.time(i), { year: 'numeric', month: 'long' });
/** "Dec 2018", for the chart. */
export const brief = (T: Truth, i: number): string => written(T.time(i), { year: 'numeric', month: 'short' });
/** A day of the course's own year, without it: "December 17". */
export const near = (T: Truth, i: number): string => written(T.time(i), { month: 'long', day: 'numeric' });

const plain = (n: number, decimals = 0): string => n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
/** Dollars as they are said: $43,079, $452, $5.13, $61.5 million. */
export function usd(p: number): string {
  if (p >= 1e6) return t('${n} million', { n: plain(p / 1e6, p < 1e8 ? 1 : 0) });
  return `$${plain(p, p >= 100 ? 0 : 2)}`;
}
/** A price rounded to so many figures: $51,900. */
export const about = (p: number, figures = 3): string => usd(Number(p.toPrecision(figures)));
/** Billions of dollars and millions of coins, with one figure behind the point: 10.1, 12.3. */
export const bn = (v: number): string => plain(v / 1e9, 1);
export const mn = (v: number): string => plain(v / 1e6, 1);
/** A share in whole per cent, without its sign. */
export const pct = (share: number): string => String(Math.round(Math.abs(share) * 100));
/** A change with its sign: +2 %, −14 %, 0 %. */
export const change = (share: number): string => { const n = Math.round(share * 100); return n === 0 ? '0 %' : `${n > 0 ? '+' : '−'}${Math.abs(n)} %`; };
/** What is left of a hundred dollars, or what they have become. */
export const hundred = (from: number, to: number): string => { const v = 100 * to / from; return usd(v < 100 ? Math.min(99, Math.round(v)) : v >= 1e6 ? v : v >= 1e4 ? Number(v.toPrecision(2)) : Math.round(v)).replace(/\.00$/, ''); };
/** How many times: 25, 2.6, 1.3. */
export const times = (k: number): string => k >= 10 ? plain(k) : String(Number(k.toFixed(1)));
/** "2022 and 2023", as the language joins them. */
export const list = (items: readonly string[]): string => new Intl.ListFormat(language(), { type: 'conjunction' }).format(items);
/** A text that is put between quotation marks: those it has itself become single ones. */
const INNER: Readonly<Record<string, string>> = { '“': '‘', '”': '’', '„': '‚', '「': '『', '」': '』' };
export const inner = (s: string): string => s.replace(/[“”„「」]/g, q => INNER[q]!);
/** Whole sentences one after the other; the empty ones left out. */
export const join = (...sentences: readonly (string | false | undefined | null)[]): string => sentences.filter(Boolean).join(' ');

/** A great low by its month, and a fall by the name the course gives it. */
export const lowDay = (T: Truth, id: Low): number => T.at(LOWS[id]);
export const lowMonth = (T: Truth, id: Low): string => month(T, lowDay(T, id));
export function fallName(id: FallId): string {
  switch (id) { case 'spring2013': return t('spring 2013'); case 'spring2021': return t('spring 2021'); case '2014': return '2014'; default: return id; }
}
/** The fall a great low belongs to, and the falls that ended in one. */
export const FALL_OF: Readonly<Record<Low, FallId>> = { 2011: '2011', 2015: '2014', 2018: '2018', 2020: '2020', 2022: '2022', 2026: '2026' };
export const fallOf = (T: Truth, id: FallId): Fall => T.falls.find(f => f.id === id)!;
/** "119 days", "five months later" is never said: days are counted, as the chart counts them. */
export const daysWords = (n: number): string => tn(n, '{n} day', '{n} days');
