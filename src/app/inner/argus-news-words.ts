import { clockYear, fixedFormat } from '../format.ts';
import { language, t, tn } from '../i18n.ts';
import type { Ago, Stands } from './argus-news.ts';
import { ARGUS, clockWords, kindName, lookedWords, minutesLeft, type Says } from './argus-words.ts';
import type { ArgusNews, ArgusWarning } from './files.ts';

/**
 * The words of Argus's news: a sentence for the list and for the stripe's tip, and the stripe's own, which are short and come in several lengths. They say what
 * happened, never what comes of it. Pure, tests/inner-argus-news.test.mts.
 */
/** What happened, in a sentence. */
export function newsWords({ kind, side, coin }: ArgusNews): string {
  const up = side === 'up', name = { coin: coin ?? '' };
  if (!side) switch (kind) {
    case 'book': return t('Bitcoin orders near the price shift to one side');
    case 'alts-volume': return t('Heavy trading across altcoins');
    case 'alts': case 'market': return t('Unusual moves across the market');
    case 'holds': case 'leads': case 'lags': return t('{coin} goes its own way', name);
    default: return t('Unusual Bitcoin trading');
  }
  switch (kind) {
    case 'flow-spot': return up ? t('Heavy Bitcoin buying on the spot market') : t('Heavy Bitcoin selling on the spot market');
    case 'flow-perp': return up ? t('Heavy Bitcoin buying in perpetuals') : t('Heavy Bitcoin selling in perpetuals');
    case 'liquidations': return up ? t('Many Bitcoin shorts liquidated') : t('Many Bitcoin longs liquidated');
    case 'steady': return up ? t('Steady Bitcoin buying on the spot market') : t('Steady Bitcoin selling on the spot market');
    case 'large': return up ? t('Bitcoin buying in large single trades') : t('Bitcoin selling in large single trades');
    case 'absorbed': return up ? t('Heavy Bitcoin buying, yet the price hardly moves') : t('Heavy Bitcoin selling, yet the price hardly moves');
    case 'interest': return up ? t('Bitcoin\'s open interest rises fast') : t('Bitcoin\'s open interest falls fast');
    case 'book': return up ? t('More Bitcoin orders wait near the price') : t('Fewer Bitcoin orders wait near the price');
    case 'alts-volume': return up ? t('Heavy buying across altcoins') : t('Heavy selling across altcoins');
    case 'alts': return up ? t('Many altcoins rise together') : t('Many altcoins fall together');
    case 'market': return up ? t('The whole market rises') : t('The whole market falls');
    case 'holds': return up ? t('{coin} holds up while others fall', name) : t('{coin} goes its own way', name);
    case 'leads': return up ? t('{coin} rises more than similar coins', name) : t('{coin} falls more than similar coins', name);
    case 'lags': return up ? t('{coin} stays behind while similar coins rise', name) : t('{coin} falls less than similar coins', name);
  }
}
/** How far the price went, "−0.52 %"; '' where that was not said. `short`: with no more decimals than say something, for the stripe. */
export function moveOf({ change }: ArgusNews, short = false): string {
  if (change === null) return ''; const size = Math.abs(change) * 100, text = fixedFormat(short && size >= 0.095 ? size < 99.5 ? 1 : 0 : 2).format(size); return `${/[1-9]/.test(text) ? change < 0 ? '−' : '+' : ''}${text} %`;
}
/** In what time it did; and both together. */
export const spanOf = ({ span }: ArgusNews): string => span === null ? '' : span % 60 === 0 ? t('in {n} h', { n: span / 60 }) : t('in {n} min', { n: span });
export function changeWords(n: ArgusNews, short = false): string {
  const { span } = n, change = moveOf(n, short); return !change || span === null ? '' : span % 60 === 0 ? t('{change} in {n} h', { change, n: span / 60 }) : t('{change} in {n} min', { change, n: span });
}
const joined = (...parts: string[]): string => parts.filter(Boolean).join(' · ');
/** All of it, with its moment under the sentence: for the stripe's tip. */
export const newsLines = (n: ArgusNews): string => `${newsWords(n)}\n${joined(changeWords(n), clockYear(n.t))}`;

/** What the stripe says of the news, at length and in short. */
function headline({ kind, side }: ArgusNews): readonly [string, string] {
  const up = side === 'up';
  if (!side) return kind === 'alts-volume' ? [t('Heavy altcoin trading'), t('Altcoin trading')] : kind === 'alts' || kind === 'market' ? [t('Unusual market moves'), t('Market moves')] : [t('Unusual BTC trading'), t('BTC trading')];
  switch (kind) {
    case 'liquidations': return up ? [t('BTC shorts liquidated'), t('Shorts liquidated')] : [t('BTC longs liquidated'), t('Longs liquidated')];
    case 'alts-volume': return up ? [t('Heavy altcoin buying'), t('Altcoin buying')] : [t('Heavy altcoin selling'), t('Altcoin selling')];
    case 'alts': return up ? [t('Altcoins rise together'), t('Altcoins rise')] : [t('Altcoins fall together'), t('Altcoins fall')];
    case 'market': return up ? [t('Whole market rises'), t('Market rises')] : [t('Whole market falls'), t('Market falls')];
    default: return up ? [t('Heavy BTC buying'), t('BTC buying')] : [t('Heavy BTC selling'), t('BTC selling')];
  }
}
const agoWords = ({ n, unit }: Ago): readonly [string, string] => unit === 'min' ? [t('last alert {n} min ago', { n }), t('{n} min ago', { n })] : unit === 'h' ? [t('last alert {n} h ago', { n }), t('{n} h ago', { n })]
  : [tn(n, 'last alert {n} day ago', 'last alert {n} days ago'), tn(n, '{n} day ago', '{n} days ago')];
/** What the stripe says, the fullest first: it shows the first of these that it has the room for. In capitals, as its lamps write them. */
export function stripeWords(s: Stands): string[] {
  const all = ((): string[] => {
    switch (s.what) {
      case 'news': { const [long, short] = headline(s.news), change = changeWords(s.news, true); return [joined(long, change), joined(short, change), long, short]; }
      case 'warning': { const long = t('Big BTC move likely'), short = t('Big move likely'); return [joined(long, minutesLeft(s.left)), joined(short, minutesLeft(s.left)), joined(short, t('{n} min', { n: s.left })), short]; }
      case 'last': return [...agoWords(s.ago).map(ago => joined(ARGUS, ago)), ARGUS];
      case 'offline': return [joined(ARGUS, t('offline')), ARGUS];
      default: return [ARGUS];
    }
  })();
  return [...new Set(all.map(capitals))];
}
/** The stripe's tip: the whole sentence with its moment. `last`: the last thing Argus said; `checked`: when it last looked, null where it cannot be reached; `lamp`: that of the stripe is lit. */
export function stripeTip(s: Stands, says: Says, last: ArgusNews | ArgusWarning | null, checked: number | null, lamp: boolean): string {
  const words = s.what === 'news' ? newsLines(s.news) : s.what === 'last' && last ? 'came' in last ? `${kindName(last.kind)}\n${clockYear(last.t)}` : newsLines(last)
    : s.what === 'offline' ? checked === null ? clockWords('missing') : lookedWords(checked) : clockWords(says);
  return lamp ? `${words}\n${t('Something else has happened too. Press for the list.')}` : words;
}
/** As the page's language writes them: a Turkish i keeps its dot. */
const capitals = (text: string): string => text.toLocaleUpperCase(language());
