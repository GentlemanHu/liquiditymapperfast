import { t, tn } from '../../i18n.ts';
import { LOWS_LIT, LAMPS } from './lamps.ts';
import { about, day, inner, join, list, lowMonth, near, pct, short, times, usd } from './say.ts';
import { END, type Answer, type Card, type CardId, type Chapter, type Ctx, type Edges, type Scene, type Verdict } from './types.ts';

/**
 * 7 · "Looking back, it was obvious." Two days whose readings are the same and whose following years were opposites, first without their dates, then every
 * day like them, then the day the course began with. The two were searched for because they are so alike, and the course says so.
 */
export const FIRST = '2014-11-02', SECOND = '2020-03-15';
/** The edges a hand can set: from a tenth of the day's price to twenty times. */
export const REACH = { from: 0.1, to: 20 } as const;
const a1 = (c: Ctx): number => c.T.at(FIRST), b1 = (c: Ctx): number => c.T.at(SECOND);
const bellOf = (c: Ctx): number => c.m.bell ?? 50;
/** Whether the person's own bell had rung in the fall a day belongs to, how long ago and at what price. */
function bell(c: Ctx, i: number): string {
  const n = bellOf(c), f = c.T.falls.find(q => i >= q.top && i < q.over), b = f && c.T.bell(f, n, i); if (!b) return t('not yet, it rings at {n}', { n });
  const ago = i - b.day, k = times(c.T.close(b.day) / c.T.close(i)); if (!ago) return t('on this very day');
  return k === '1' ? tn(ago, '{n} day ago, at about this price', '{n} days ago, at about this price') : tn(ago, '{n} day ago, at {k} times this price', '{n} days ago, at {k} times this price', { k });
}
/** How many days before a day the person's own bell rang in the fall it belongs to; -1: it hadn't. */
function ago(c: Ctx, i: number): number { const f = c.T.falls.find(q => i >= q.top && i < q.over), b = f && c.T.bell(f, bellOf(c), i); return b ? i - b.day : -1; }
/** Of every hundred dollars gained or lost by the coins that moved lately: the losses, and the rest. */
const parts = (c: Ctx, i: number): { a: number; b: number } => { const a = Math.round(c.T.lossPart(i)); return { a, b: 100 - a }; };
const change = (share: number): string => share > 0 ? t('{n} % over it', { n: pct(share) }) : t('{n} % under it', { n: pct(share) });
/** The eight questions that can be asked of a day, with what it answers. */
export function cards(c: Ctx, both = false): Card[] {
  const make = (id: CardId, asks: string, of: (i: number) => string): Card => ({ id, asks, says: of(a1(c)), ...(both ? { second: of(b1(c)) } : {}) }), r = (i: number, id: 'sth_realized_price' | 'lth_realized_price'): number => c.T.close(i) / c.T.of(id)[i]! - 1;
  return [
    make('loss', t('How many coins are at a loss?'), i => t('{n} of 100', { n: c.T.seen[i]! })), make('sticker', t('Where is the price against the average sticker of all coins?'), i => change(-c.T.underSticker(i))),
    make('high', t('How far is it under its high?'), i => `${pct(c.T.under(i))} %`), make('recent', t('Against the average sticker of the last five months?'), i => change(r(i, 'sth_realized_price'))),
    make('long', t('Against that of all older coins?'), i => change(r(i, 'lth_realized_price'))), make('taken', t('Are losses being taken?'), i => t('${a} of losses for every ${b} of gains', parts(c, i))),
    make('lamps', t('How many lamps say “low”?'), i => String(i === a1(c) ? LOWS_LIT[FIRST] : LOWS_LIT[SECOND])), make('bell', t('Has your bell rung?'), i => bell(c, i)),
  ];
}
const DEFAULT: readonly CardId[] = ['loss', 'sticker', 'taken'];
export const chosen = (c: Ctx, both = false): Card[] => { const ids = c.m.three ?? DEFAULT; return cards(c, both).filter(q => ids.includes(q.id)); };
const blind = (c: Ctx, i: number, more: Partial<NonNullable<Scene['blind']>> = {}): Scene => ({ from: i - 365, to: i + 365, cut: i, blind: { day: i, ...more } });
/** The year after a day against the edges set for it. */
export interface Year { readonly low: number; readonly lowDay: number; readonly high: number; readonly end: number; /** The first day it closed outside, below or above; -1: never. */ readonly under: number; readonly over: number }
export function year(c: Ctx, i: number, e: Edges, until = i + 365): Year {
  const p = c.T.close(i), end = Math.min(until, c.T.days.n - 1); let low = Infinity, lowDay = i, high = 0, under = -1, over = -1;
  for (let k = i + 1; k <= end; k++) { const q = c.T.close(k) / p; if (q < low) { low = q; lowDay = k; } if (q > high) high = q; if (under < 0 && q < e.lo) under = k; if (over < 0 && q > e.hi) over = k; } return { low, lowDay, high, end: c.T.close(end) / p, under, over };
}
/** The first day's cover comes off. */
function lift(c: Ctx, e: Edges, dk = false): Verdict {
  const i = a1(c), y = year(c, i, e), w = { day: day(c.T, i), low: usd(c.T.close(y.lowDay)), f: pct(1 - y.low), n: y.lowDay - i, e: pct(y.end - 1), up: near(c.T, y.over), out: day(c.T, y.under) }, look = blind(c, i, { open: true, set: e }), base = { next: 'told', look, keep: { first: e } }, after = t('A year after the day it was {e} % higher.', w);
  if (y.under >= 0 && y.over >= 0) return { tag: 'out at both', ...base, say: join(t('{day}. First it went over your upper edge, on {up}. Then through the lower one: down to {low} after {n} days, {f} % lower.', w), after) };
  if (y.under >= 0) return { tag: 'out at the bottom', ...base, say: join(t('{day}. It fell through your lower edge on {out}, and down to {low} after {n} days: {f} % lower.', w), after) };
  if (y.over >= 0) return { tag: 'out at the top', ...base, say: join(t('{day}. It went over your upper edge on {up}. Then it fell to {low} after {n} days: {f} % lower.', w), after) };
  return e.hi / e.lo > 6 ? { tag: dk ? 'dk-inside' : 'inside-with-room', ...base, say: join(t('{day}. Down {f} % after {n} days, to {low}: within your edges. You’d left it a lot of room.', w), after) } : { tag: 'inside', ...base, say: join(t('{day}. It stayed within your edges: {f} % down after {n} days, to {low}.', w), after) };
}
function liftSecond(c: Ctx, e: Edges): Verdict {
  const i = b1(c), y = year(c, i, e), before = c.m.first, deeper = !!before && e.lo <= before.lo - 0.05, w = { day: day(c.T, i), f: pct(1 - y.low), k: Math.round(y.end), up: day(c.T, y.over) }, look = blind(c, i, { open: true, set: e }), base = { next: 'same', look, keep: { second: e } };
  const low = t('One day later came the lowest close, {f} % down.', w), after = t('After a year the price was {k} times as high.', w);
  if (y.under >= 0) return { tag: 'out at the bottom', ...base, say: join(t('{day}.', w), t('One day later it closed {f} % down, through your lower edge. That was the lowest close.', w), y.over >= 0 && t('Then it went over your upper edge on {up}.', w), after) };
  if (deeper) return { tag: 'learned from the first', ...base, say: join(t('You’d learned from the first day and set the lower edge deeper. This time it went the other way: {day}.', w), low, y.over >= 0 && t('Then it went over your upper edge on {up}.', w), after) };
  return y.over >= 0 ? { tag: 'out at the top', ...base, say: join(t('{day}.', w), low, t('Then it went over your upper edge on {up}.', w), after) } : { tag: 'inside', ...base, say: join(t('{day}.', w), low, after, t('Your edges held, wide as they are.')) };
}
/** Every day with half or more at a loss whose following year is known, as the five stretches they come in. */
const after = (c: Ctx): { of: readonly number[][]; days: number; lo: number; hi: number } => { const of = c.T.stretches(), y = of.flat().map(i => c.T.yearAfter(i)); return { of, days: y.length, lo: Math.min(...y.map(q => q.lo)), hi: Math.max(...y.map(q => q.hi)) }; };
const nameOf = (c: Ctx, days: readonly number[]): string => { const a = c.T.year(days[0]!), b = c.T.year(days[days.length - 1]!); return a === b ? String(a) : `${a}/${String(b).slice(2)}`; };
const SURE = (): ((n: number) => string) => n => t('{n} of 100 sure', { n });
const edgesOf = (a: Answer): Edges | null => a.kind === 'edges' ? { lo: a.lo, hi: a.hi } : null;
const dollars = (c: Ctx, e: Edges): { a: string; b: string } => ({ a: about(c.T.now * e.lo, 2), b: about(c.T.now * e.hi, 2) });
const today = (c: Ctx, marks: Scene['marks'] = []): Scene => ({ from: c.T.at('2025-01-01'), to: c.T.x + 365, cut: c.T.x, reach: [c.T.now * 0.3, 200_000], marks: [{ k: 'flag', day: c.T.x, words: `${short(c.T, c.T.x)} · ${usd(c.T.now)}` }, ...marks!] });
/** What has become of the edges set for 5 December 2026, up to the newest day there is. */
export function since(c: Ctx): string {
  const last = c.T.days.n - 1, n = last - c.T.x, e = c.m.now, y = year(c, c.T.x, e ?? { lo: 0, hi: Infinity }), out = Math.min(...[y.under, y.over].filter(i => i >= 0), Infinity), low = y.low < 1;
  const w = { n, day: day(c.T, last), price: usd(c.T.close(last)), out: Number.isFinite(out) ? day(c.T, out) : '', low: usd(c.T.close(y.lowDay)), at: day(c.T, y.lowDay), end: day(c.T, c.T.x + 365), start: usd(c.T.now) }, over = n > 365;
  return join(t('{n} days have passed since then: on {day} the price is {price}.', w), e && (Number.isFinite(out) ? t('It left your edges on {out}.', w) : over ? t('For the whole year it stayed within your edges.') : t('So far it has stayed within your edges.')), low ? t('The lowest close since is {low}, on {at}.', w) : t('No close since was under {start}.', w), e && !over && t('This browser remembers your edges. Write them down as well, and look again on {end}.', w));
}

/** The edges somebody has set for that year, for whoever comes back to look; empty: there are none. */
export const watched = (c: Ctx): string => c.m.now ? join(t('For the year after {day} you set {a} to {b}.', { day: day(c.T, c.T.x), ...dollars(c, c.m.now) }), since(c)) : '';

export const CHAPTER7: Chapter = {
  n: 7, belief: () => t('Looking back, it was obvious.'), first: 'three',
  questions: {
    three: {
      lead: () => t('An unknown day in Bitcoin’s past. No date and no price: the scale counts in multiples of that day. What came after is covered.'),
      ask: () => t('You may ask three questions about it. Pick them.'),
      control: c => ({ do: 'cards', cards: cards(c).map(({ id, asks }) => ({ id, asks })), choose: 3, none: t('I know this day') }), scene: c => blind(c, a1(c)),
      judge(a) {
        if (a.kind === 'none') return { tag: 'I know this day', next: 'which', say: t('Is that so? Then show it.') };
        if (a.kind !== 'set') return { tag: 'dk', next: 'range', keep: { three: DEFAULT }, say: t('Then take these three: how many coins are at a loss, how deep, and what the people do who let go.') };
        const ids = a.ids as CardId[], keep = { three: ids }, lamps = ids.includes('lamps');
        if (ids.includes('taken')) return { tag: lamps ? 'people-and-lamps' : 'one-about-people', next: 'range', keep, say: lamps ? t('One asks about people, the other two about the price. The lamps too: nearly all of them go by it.') : t('Two ask about the price, and one about people: well chosen.') };
        return { tag: lamps ? 'lamps-among-them' : 'three-times-the-price', next: 'swap', keep, say: lamps ? t('Three answers, and hardly more than one witness: two hold the price against its past, and so do nearly all the lamps.') : t('Three answers, and one witness: all three hold the price against its past.') };
      },
    },
    swap: {
      ask: c => t('One of the eight asks about people: “{card}” Would you swap one of yours for it?', { card: cards(c).find(q => q.id === 'taken')!.asks }),
      control: () => ({ do: 'keys', keys: [{ key: 'swap', words: t('Swap one') }, { key: 'keep', words: t('Keep them') }] }), dk: () => '', scene: c => blind(c, a1(c)),
      judge(a, c) {
        const next = 'range'; if (a.kind === 'key' && a.key === 'swap') { const three = [...(c.m.three ?? DEFAULT).slice(0, 2), 'taken' as const]; return { tag: 'swap', next, keep: { three }, say: t('${a} of losses for every ${b} of gains. Now you have two witnesses, if you count it as one of its own.', parts(c, a1(c))) }; }
        return { tag: 'keep', next, say: c.m.witnesses !== undefined && c.m.witnesses <= 3 ? t('Your choice. In chapter 6 you counted {n} among 28 lamps. Count these three the same way.', { n: c.m.witnesses }) : t('Your choice. Just count them as one when you weigh them.') };
      },
    },
    which: {
      ask: () => t('Pick the day.'), control: c => ({ do: 'day', from: c.T.at('2011-06-01'), to: c.T.x }), dk: () => t('I’m not sure after all'),
      scene: c => ({ from: c.T.at('2011-01-01'), to: c.T.x, cut: c.T.x }),
      judge(a, c) {
        const next = 'range', keep = { three: c.m.three ?? DEFAULT }; if (a.kind !== 'day') return { tag: 'dk', next, keep, say: t('Then it only looked familiar. That’s how it goes with shapes. Set your range without knowing.') };
        const off = Math.abs(a.day - a1(c));
        return off <= 45 ? { tag: 'right', next, keep: { ...keep, knew: true }, say: join(off <= 7 ? t('Yes: {day}.', { day: day(c.T, a1(c)) }) : t('Near enough: it’s {day}.', { day: day(c.T, a1(c)) }), t('Then you’re not reading the chart, you’re remembering it. Set your range anyway. The next day comes without a chart.')) } : { tag: 'another day', next, keep, say: t('Not {day}. That’s how it goes with looking back: the shapes resemble each other. Then set your range without knowing.', { day: day(c.T, a.day) }) };
      },
    },
    range: {
      ask: () => t('How far can the price go within the next twelve months? Set the lowest and the highest, so that you’d be surprised if it left them.'),
      control: c => ({ do: 'edges', ...REACH, cards: chosen(c) }), scene: c => blind(c, a1(c)),
      judge(a, c) { const e = edgesOf(a); return e ? lift(c, e) : { tag: 'dk', next: 'low', say: t('Nobody knows where it goes. So one step at a time.') }; },
    },
    low: {
      ask: () => t('How far down would surprise you? Set the lower edge.'), control: c => ({ do: 'edges', ...REACH, only: 'lo', cards: chosen(c) }), scene: c => blind(c, a1(c)),
      judge: a => { const e = edgesOf(a); return e ? { tag: 'set', next: 'top', keep: { half: e.lo }, say: '' } : { tag: 'dk', next: 'top', keep: { half: 0.5 }, say: t('Then take half for now.') }; },
    },
    top: {
      ask: () => t('And how far up? Set the upper edge.'), control: c => ({ do: 'edges', ...REACH, only: 'hi', cards: chosen(c) }), scene: c => blind(c, a1(c), { pale: { lo: c.m.half ?? 0.5, hi: REACH.to } }),
      judge(a, c) { const e = edgesOf(a), v = lift(c, { lo: c.m.half ?? 0.5, hi: e ? e.hi : 2 }, true); return e ? v : { ...v, say: join(t('Then take double for now.'), v.say) }; },
    },
    told: {
      ask: () => t('Looking back: which of your three answers should have told you?'),
      control: c => ({ do: 'keys', keys: [...chosen(c).map(q => ({ key: q.id, words: `${q.asks} ${q.says!}` })), { key: 'none', words: t('None of them') }] }), scene: c => blind(c, a1(c), { open: true, ...(c.m.first ? { set: c.m.first } : {}) }),
      judge(a, c) {
        const next = 'twin'; if (a.kind !== 'key') return { tag: 'dk', next, say: t('Then take all three along. Here comes another day.') };
        if (a.key === 'none') return { tag: 'none', next, say: t('None? Then see whether the next day treats you differently.') };
        const q = chosen(c).find(z => z.id === a.key)!; return { tag: 'a card', next, keep: { held: q.id }, say: t('“{asks} {says}” Hold on to it. Here comes another day.', { asks: inner(q.asks), says: inner(q.says!) }) };
      },
    },
    twin: {
      lead: c => { const q = c.m.held && chosen(c, true).find(z => z.id === c.m.held); return q ? t('You held on to one answer. “{asks}” On the first day: {says}. Here: {second}.', { asks: inner(q.asks), says: q.says!, second: q.second! }) : ''; },
      ask: () => t('Your three questions again, and another unknown day. Set the lowest and the highest for the next twelve months.'),
      control: c => ({ do: 'edges', ...REACH, cards: chosen(c, true).map(q => ({ id: q.id, asks: q.asks, says: q.second! })) }), scene: c => blind(c, b1(c), { ...(c.m.knew ? { bare: true } : {}), ...(c.m.first ? { pale: c.m.first } : {}) }),
      judge(a, c) { const e = edgesOf(a); return e ? liftSecond(c, e) : { tag: 'dk', next: 'low2', say: t('Then one step at a time again.') }; },
    },
    low2: {
      ask: () => t('How far down would surprise you this time? Set the lower edge.'), control: c => ({ do: 'edges', ...REACH, only: 'lo', cards: chosen(c, true).map(q => ({ id: q.id, asks: q.asks, says: q.second! })) }), scene: c => blind(c, b1(c), { ...(c.m.knew ? { bare: true } : {}), ...(c.m.first ? { pale: c.m.first } : {}) }),
      judge(a, c) { const e = edgesOf(a); return e ? { tag: 'set', next: 'top2', keep: { half: e.lo }, say: '' } : { tag: 'dk', next: 'top2', keep: { half: c.m.first?.lo ?? 0.5 }, say: t('Then take the one from before.') }; },
    },
    top2: {
      ask: () => t('And how far up? Set the upper edge.'), control: c => ({ do: 'edges', ...REACH, only: 'hi', cards: chosen(c, true).map(q => ({ id: q.id, asks: q.asks, says: q.second! })) }), scene: c => blind(c, b1(c), { ...(c.m.knew ? { bare: true } : {}), pale: { lo: c.m.half ?? 0.5, hi: REACH.to } }),
      judge(a, c) { const e = edgesOf(a), v = liftSecond(c, { lo: c.m.half ?? 0.5, hi: e ? e.hi : c.m.first?.hi ?? 2 }); return e ? v : { ...v, say: join(t('Then take the one from before.'), v.say) }; },
    },
    same: {
      ask: () => t('The same answers twice, and the opposite came. What do you make of it?'),
      control: () => ({ do: 'keys', keys: [{ key: 'worthless', words: t('The readings are worthless') }, { key: 'wrong', words: t('I asked the wrong questions') }, { key: 'few', words: t('Two days are too few') }] }), scene: c => blind(c, b1(c), { open: true, ...(c.m.second ? { set: c.m.second } : {}) }),
      judge(a) {
        const next = 'five'; if (a.kind !== 'key') return { tag: 'dk', next, say: t('Two days don’t say much, and these two were picked out of more than 3,500 days for being so alike. So take all such days.') };
        if (a.key === 'wrong') return { tag: 'the wrong questions', next: 'others', say: t('Then turn over the other five.') };
        return a.key === 'few' ? { tag: 'too few', next, say: t('True, and there’s more: these two were searched for, out of more than 3,500 days, because they’re so alike. So take all such days.') } : { tag: 'worthless', next, say: t('They were right both times about the day itself. They only said nothing about the year after. Is that always so?') };
      },
    },
    others: {
      ask: () => t('Which of the eight would have told the two days apart?'),
      control: c => ({ do: 'cards', cards: cards(c, true), choose: 1, none: t('None of them'), heads: [short(c.T, a1(c)), short(c.T, b1(c))] }), scene: c => blind(c, b1(c), { open: true }),
      judge(a, c) {
        const next = 'five', searched = t('And these two were searched for, out of more than 3,500 days, because they’re so alike. So take all such days.'), rung = [ago(c, a1(c)), ago(c, b1(c))] as const, slide = rung[0] >= 20 && rung[1] >= 0 && rung[1] <= 10;
        if (a.kind === 'none' && slide) { const q = cards(c, true).find(z => z.id === 'bell')!; return { tag: 'none, but the bell', next, say: t('Only your bell differs. First: {a}. Then: {b}. A slow slide the first time, a crash the second. Whether that decides, two days can’t tell. So take all such days.', { a: q.says!, b: q.second! }) }; }
        if (a.kind === 'none') return { tag: 'none', next, say: join(t('None of them.'), searched) };
        if (a.kind !== 'set') return { tag: 'dk', next, say: join(t('Look at the pairs: hardly any differs.'), searched) };
        const q = cards(c, true).find(z => z.id === a.ids[0])!, w = { a: q.says!, b: q.second! };
        if (q.id === 'lamps') { const i = c.T.at('2014-10-04'); return { tag: 'the lamps', next, say: t('{a} and {b}. More lamps on the better day? On {day} it was {b} as well, and a year later the price was {f} % lower. So take all such days.', { ...w, day: day(c.T, i), f: pct(1 - c.T.yearAfter(i).end) }) }; }
        if (q.id === 'bell' && Math.min(...rung) >= 20) return { tag: 'the bell, both times long ago', next, say: join(t('First: {a}. Then: {b}. Both times it rang months before, and the price went on falling.', w), searched) };
        if (q.id === 'bell' && slide) return { tag: 'the bell', next, say: t('First: {a}. Then: {b}. The first was a slow slide, the second a crash. Whether that decides, two days can’t tell. So take all such days.', w) };
        return { tag: 'another', next, say: join(t('{a} and {b}: hardly a difference.', w), searched) };
      },
    },
    five: {
      ask: c => t('Up to {day} there were five stretches with half or more of all coins at a loss, {n} days whose following year is known. Set the edges so that every one of those years fits in.', { day: day(c.T, c.T.x), n: after(c).days }),
      control: () => ({ do: 'edges', ...REACH }), scene: c => ({ from: c.T.x - 1, to: c.T.x + 365, cut: c.T.x, blind: { day: c.T.x, after: true } }),
      judge(a, c) {
        const q = after(c), years = q.of.map(s => s.map(i => i)), e = edgesOf(a), w = { f: pct(1 - q.lo), k: Math.round(q.hi) }, look: Scene = { from: c.T.x - 1, to: c.T.x + 365, cut: c.T.x, blind: { day: c.T.x, after: true, years, ...(e ? { set: e } : {}) } }, next = 'now';
        const wide = t('It went from {f} % lower to {k} times as high.', w), five = t('And these are five stretches of a coin that came back each time. If it hadn’t, nobody would be drawing this.');
        if (!e) return { tag: 'dk', next, look, say: join(wide, five) };
        const keep = { five: e }, down = q.of.filter(s => s.some(i => c.T.yearAfter(i).lo < e.lo)), up = q.of.filter(s => s.some(i => c.T.yearAfter(i).hi > e.hi)), names = (s: number[][]): string => list(s.map(d => nameOf(c, d)));
        if (down.length && up.length) return { tag: 'out at both', next, look, keep, say: join(t('Out at both ends.'), wide, five) };
        if (down.length) return { tag: 'out at the bottom', next, look, keep, say: join(t('After {years} the price fell through your lower edge.', { years: names(down) }), wide, five) };
        return up.length ? { tag: 'out at the top', next, look, keep, say: join(t('After {years} it went over your upper edge.', { years: names(up) }), wide, five) } : { tag: 'holds all', next, look, keep, say: join(t('They all fit. That’s how far apart it can go: from {f} % lower to {k} times as high.', w), five) };
      },
    },
    now: {
      lead: c => t('Back to where you began: {day}, {price}. {n} of 100 coins at a loss, {x} % under the average sticker, ${a} of losses for every ${b} of gains, {lamps} lamps.', { ...parts(c, c.T.x), day: day(c.T, c.T.x), price: usd(c.T.now), n: c.T.seen[c.T.x]!, x: pct(c.T.underSticker(c.T.x)), lamps: LAMPS.length }),
      ask: () => t('Nobody knew what would come next. Set your edges for the twelve months after.'), control: c => ({ do: 'edges', ...REACH, dollars: c.T.now }), scene: c => today(c),
      judge(a, c) {
        const e = edgesOf(a), next = 'sure3'; if (!e) return { tag: 'dk', next, say: t('Then leave it open. That’s an answer too: the readings describe a day, they don’t say what comes next.') };
        const w = dollars(c, e), last = c.m.five, wide = last ? Math.log(e.hi / e.lo) / Math.log(last.hi / last.lo) : 1, keep = { now: e };
        if (wide < 0.7) return { tag: 'narrower', next, keep, say: t('From {a} to {b}. Narrower than for the days before. Then you know something about this day that those didn’t show.', w) };
        if (wide > 1.4) return { tag: 'wider', next, keep, say: t('From {a} to {b}. Wider than for the days before. Then you expect something of this day that none of those showed.', w) };
        return { tag: 'as wide', next, keep, say: last ? t('From {a} to {b}. About as wide as for the days before.', w) : t('From {a} to {b}.', w) };
      },
    },
    sure3: {
      ask: () => t('And how sure are you that the low was in on that day?'),
      control: c => ({ do: 'bar', min: 0, max: 100, says: SURE(), marks: [...(c.m.sure1 === undefined ? [] : [{ at: c.m.sure1, words: t('at first') }]), ...(c.m.sure2 === undefined ? [] : [{ at: c.m.sure2, words: t('after chapter 6') }])] }), scene: c => today(c),
      judge(a, c) {
        const next = 'since'; if (a.kind !== 'count') return { tag: 'dk', next, say: t('After seven chapters that’s an answer you’ve worked for.') };
        const s = c.m.sure1, w = { s3: a.n, s1: s ?? 0 }, keep = { sure3: a.n }; if (s === undefined) return { tag: 'for the first time', next, keep, say: t('{s3} of 100. Keep the number: it stands on the last page.', w) };
        if (a.n <= s - 8) return { tag: 'lower', next, keep, say: t('{s1} of 100 when you first saw the 28 lamps, {s3} now. Nothing about that day has changed.', w) };
        return a.n >= s + 8 ? { tag: 'higher', next, keep, say: t('{s3} of 100, more than the {s1} of chapter 6. You’ve seen what followed such days. Keep in mind how few they were.', w) } : { tag: 'the same', next, keep, say: t('{s3} of 100, as at the beginning of chapter 6. Only now you know what it rests on, and what it doesn’t.', w) };
      },
    },
    since: {
      lead: since, ask: () => t('One last thing. Somebody shows you a chart and says: the low is in. What do you ask first?'),
      control: () => ({ do: 'keys', keys: [{ key: '1', words: t('How many coins, and which ones?') }, { key: '2', words: t('Lowest by what measure?') }, { key: '3', words: t('How often has that sign come too early?') }, { key: '4', words: t('Did somebody let go, or did coins only move?') }, { key: '5', words: t('Who are the many?') }, { key: '6', words: t('How many of your signals are one and the same?') }, { key: '7', words: t('What came after all the other days like this one?') }] }),
      scene: c => ({ from: c.T.at('2025-06-01'), to: Math.max(c.T.days.n - 1, c.T.x + 365), cut: c.T.days.n - 1, reach: [c.T.now * 0.4], marks: [{ k: 'flag', day: c.T.x, words: `${short(c.T, c.T.x)} · ${usd(c.T.now)}` }, ...(c.m.now ? [{ k: 'band' as const, lo: c.T.now * c.m.now.lo, hi: c.T.now * c.m.now.hi, from: c.T.x, to: c.T.x + 365, tone: 'accent' as const, words: t('your edges') }] : [])] }),
      judge(a, c) {
        const next = 'words'; if (a.kind !== 'key') return { tag: 'dk', next, say: t('Then take the shortest one: how do you know?') };
        const of: Record<string, () => string> = {
          1: () => t('The first thing you worked out: {n} of 100, and it was the price of their day that decided, not their age.', { n: c.T.seen[c.T.x]! }),
          2: () => c.m.worst ? t('As with the six lows: you called {month} the worst, and then had to say by what.', { month: lowMonth(c.T, c.m.worst) }) : t('As with the six lows: which was the worst depended on what you measured.'),
          3: () => c.m.bell === undefined ? t('As with the bell at half: it rang six times, and five times the price still fell by more than a quarter.') : t('As with your bell of {n}: every number either came too early or stayed silent.', { n: c.m.bell }),
          4: () => t('As on December 17, 2026: more losses than on any day before, and nobody can say who gave up.'),
          5: () => t('As with the wall at $84,000: one exchange, one Saturday.'),
          6: () => t('As with the 28 lamps: 25 went out with the price alone.'),
          7: () => { const q = after(c); return t('As with the five stretches: from {f} % lower to {k} times as high. Somebody who shows you one day has picked it.', { f: pct(1 - q.lo), k: Math.round(q.hi) }); },
        };
        return { tag: `chapter ${a.key}`, next, say: of[a.key]!() };
      },
    },
    words: {
      ask: () => t('And the last sentence. Tap the words that go too far.'),
      control: c => { const e = c.m.first; return { do: 'words', parts: [
        { id: 'back', text: t('Looking back,'), far: 'no', say: t('That part is honest. Most people leave it out.') }, { text: t('it') },
        { id: 'was', text: t('was'), far: 'yes', say: e ? t('It is, now. On the day itself you left room from {a} to {b} times the price.', { a: times(e.lo), b: times(e.hi) }) : t('It is, now. On the day itself you left it open.') },
        { id: 'obvious', text: t('obvious.'), far: 'yes', say: t('Two days with the same readings, and you’d have had to tell them apart.') },
      ] }; },
      scene: c => blind(c, a1(c), { open: true }), judge: (): Verdict => ({ tag: 'done', next: END, say: '' }),
    },
  },
  end: () => t('That was the last of the seven.'),
  own: () => t('Looking back it’s obvious. On the day itself, the same readings led to opposite years.'),
  names: () => t('Elsewhere this is called “hindsight bias”.'),
  on: () => '',
};
