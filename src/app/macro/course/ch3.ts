import { t, tn } from '../../i18n.ts';
import { history, rings } from './ch2.ts';
import { FALL_OF, about, day, daysWords, fallName, fallOf, join, list, lowDay, month, near, pct, short, usd } from './say.ts';
import type { Bell, FallId } from './truth.ts';
import { END, type Chapter, type Ctx, type Mark, type Pick, type Scene, type Verdict } from './types.ts';

/** 3 · "When half of all coins are at a loss, the low is in." A sign is tested by a limit set beforehand, then a number of one's own, then without knowing the end. */
const EIGHT: readonly FallId[] = ['2011', 'spring2013', '2014', '2018', '2020', 'spring2021', '2022', '2026'], SIX = EIGHT.filter(id => id !== 'spring2013' && id !== 'spring2021');
const HALF = 50, SPAN = 2.2;
const limit = (c: Ctx): number => c.m.limit ?? 20;
const rang = (c: Ctx, id: FallId, n: number): Bell | null => c.T.bell(fallOf(c.T, id), n);
/** A ring in time: not after the low, and no further from it than the person allowed. */
const good = (c: Ctx, b: Bell | null): boolean => !!b && !b.late && b.further * 100 <= limit(c) + 0.5;
const deep = (c: Ctx, id: FallId): string => `−${pct(c.T.depth(fallOf(c.T, id)))} %`;
const fell = (b: Bell): string => b.late ? t('late') : b.further < 0.005 ? '0 %' : `−${pct(b.further)} %`;
/** The bells of a number on the chart, those within the limit in the accent's colour. */
const bells = (c: Ctx, n: number, ids: readonly FallId[] = EIGHT, until = Infinity): Mark[] => ids.flatMap((id): Mark[] => { const b = rang(c, id, n); return b && b.day <= until ? [{ k: 'flag', day: b.day, words: fell(b), tone: good(c, b) ? 'accent' : 'plain' }] : []; });
const strip = (n?: number): Mark => ({ k: 'strip', ...(n === undefined ? {} : { bell: n }) });
const price = (c: Ctx, i: number): string => usd(c.T.close(i));
const name = (id: FallId): string => fallName(id);

/** The fall this person meets first: the one they called the worst, where the sign came early in it and its end is known. */
const own = (c: Ctx): FallId => { const w = c.m.worst; return w && w !== '2020' && w !== '2026' ? FALL_OF[w] : '2014'; };
/** Bells as they may be tapped. */
const tapped = (c: Ctx, n: number): Pick[] => SIX.flatMap(id => { const b = rang(c, id, n); return b ? [{ id, day: b.day, words: `${name(id)} ${fell(b)}` }] : []; });
const within = (c: Ctx): FallId[] => SIX.filter(id => good(c, rang(c, id, HALF)));
const further = (c: Ctx, id: FallId): number => Math.round((rang(c, id, HALF)?.further ?? 0) * 100);

/** One ring in full. */
function told(c: Ctx, b: Bell): string {
  const w = { day: day(c.T, b.day), price: price(c, b.day), f: pct(b.further), limit: limit(c) };
  if (b.late) return t('It rang on {day}, after the lowest close.', w);
  if (b.further < 0.005) return t('It rang on {day}, on the very day of the lowest close.', w);
  return good(c, b) ? t('It rang on {day} at {price}, and the price fell another {f} %: within your limit of {limit} %.', w) : t('It rang on {day} at {price}, and the price fell another {f} %.', w);
}
const T0 = '2012-01-01', T1 = '2015-12-31', T2 = '2016-01-01', T3 = '2022-12-31', T4 = '2024-01-01';
const until = (c: Ctx, cut: string | number, n: number | undefined, ids: readonly FallId[], from = '2011-01-01', to: string | number = cut): Scene => { const at = typeof cut === 'string' ? c.T.at(cut) : cut; return { from: c.T.at(from), to: typeof to === 'string' ? c.T.at(to) : to, cut: at, marks: [strip(n), ...(n === undefined ? [] : bells(c, n, ids, at))] }; };
/** Up to the end of 2015, with a bell set in January 2012. */
export function from2012(c: Ctx, n: number): string {
  const spring = rang(c, 'spring2013', n), b = rang(c, '2014', n), bold = n > 56 && t('Nobody had seen more than 56 by then.');
  if (!spring && !b) return join(bold, t('It never rang: not in spring 2013 ({a}), and not up to January 2015 ({b}).', { a: deep(c, 'spring2013'), b: deep(c, '2014') }));
  if (!spring) return join(bold, t('It stayed silent in spring 2013, when the price fell {a} %.', { a: pct(c.T.depth(fallOf(c.T, 'spring2013'))) }), told(c, b!));
  return join(t('In spring 2013 it rang on {day}, and the price fell another {f} %.', { day: day(c.T, spring.day), f: pct(spring.further) }), t('In the next fall it rang on {day} at {price}, and the price fell another {f} %.', { day: day(c.T, b!.day), price: price(c, b!.day), f: pct(b!.further) }));
}
/** Up to the end of 2022, with a bell set in January 2016. */
export function from2016(c: Ctx, n: number): string {
  const first = rang(c, '2018', n), rest = (['2020', 'spring2021', '2022'] as const).map(id => [id, rang(c, id, n)] as const), silent = rest.filter(([id, b]) => !b && id !== 'spring2021').map(([id]) => `${month(c.T, fallOf(c.T, id).low)} (${deep(c, id)})`), later = rest.filter(q => q[1]).map(([, b]) => {
    const w = { month: month(c.T, b!.day), f: pct(b!.further) }; return b!.late ? t('{month} (after the low)', w) : b!.further < 0.005 ? t('{month} (on the day of the low)', w) : t('{month} (another {f} % to fall)', w);
  });
  if (!first && !later.length) return t('It never rang: not in 2018 ({a}), not in 2020 ({b}), not in 2022 ({d}).', { a: deep(c, '2018'), b: deep(c, '2020'), d: deep(c, '2022') });
  return join(first && told(c, first), later.length > 0 && t('After that it rang in {list}.', { list: list(later) }), silent.length > 0 && tn(silent.length, 'It stayed silent in the fall to {list}.', 'It stayed silent in the falls to {list}.', { list: list(silent) }));
}
/** How many of the three bells set without knowing the end came in time. */
const hits = (c: Ctx, ns: readonly number[]): number => (['2014', '2018', '2026'] as const).filter((id, i) => ns[i] !== undefined && good(c, rang(c, id, ns[i]!))).length;
/** The count somebody expected at first is asked for again, where it can be: how low would the price have to go? */
const wanted = (c: Ctx): number => c.m.g1 !== undefined && c.m.g1 >= 70 && c.m.g1 <= 90 ? c.m.g1 : 80;
const lower = (c: Ctx, at: number, more: readonly Mark[] = []): Scene => history(c, [{ k: 'line', price: at, words: usd(at), tone: 'accent' }, { k: 'hundred', day: c.T.x, price: at }, { k: 'note', words: t('100 coins, each on the day it last moved, stacked where many share one') }, ...more], { reach: [at] });
const stops = (c: Ctx): string => t('If it halved, the count would only go from {n} to {half}. The rest of the coins have old, tiny stickers: near 60 it’s the count that stops, not the price.', { n: c.T.seen[c.T.x]!, half: c.T.seenAt(c.T.now / 2) });
const TOP = '2016-12-23';
const purple = (c: Ctx): Mark => ({ k: 'paint', tone: i => i >= c.T.at('2011-06-01') && i <= c.T.x && c.T.seen[i]! >= HALF ? 'loss' : null });

export const CHAPTER3: Chapter = {
  n: 3, belief: () => t('When half of all coins are at a loss, the low is in.'), first: 'limit',
  questions: {
    limit: {
      lead: c => join(c.m.coin === undefined && !c.m.worst && t('Every coin wears a price sticker: the day it last moved, and the price of that day. If the sticker shows more than the price now, the coin is at a loss.'), t('At each of the six great lows since 2011 more than half of all coins were at a loss. Many people take that as the sign.')),
      ask: () => t('Before you test it, say what would be a good sign. It comes, and the price falls further. By how much at most?'),
      control: () => ({ do: 'bar', min: 0, max: 100, says: n => t('{n} % further: from $43,000 to {price}', { n, price: about(43_000 * (1 - n / 100), 2) }) }),
      scene: c => history(c, rings(c).map(q => ({ k: 'flag', day: q.day, words: t('{n} of 100', { n: c.T.seen[q.day]! }) }))),
      judge(a) {
        if (a.kind !== 'count') return { tag: 'dk', next: 'limit2', say: t('Then the other way round.') };
        const n = a.n, w = { n, price: about(43_000 * (1 - n / 100), 2) }, next = 'bell', keep = { limit: n };
        if (n <= 5) return { tag: 'almost none', next, keep, say: t('At most {n} %. Then the sign must hit the low almost to the day.', w) };
        if (n <= 20) return { tag: 'strict', next, keep, say: t('At most {n} %: from $43,000 down to {price}. That’s your limit, and we’ll hold the sign to it.', w) };
        return n <= 45 ? { tag: 'with room', next, keep, say: t('At most {n} %: from $43,000 down to {price}. You leave it room. That’s your limit from now on.', w) } : { tag: 'a great deal', next, keep, say: t('At most {n} %: from $43,000 down to {price}, and still a good sign? All right, that’s your limit.', w) };
      },
    },
    limit2: {
      ask: () => t('The sign comes at $100. Go down to the price at which you’d say: no, that wasn’t the low.'),
      control: () => ({ do: 'bar', min: 1, max: 99, says: n => `$${n}` }), scene: c => history(c, rings(c).map(q => ({ k: 'flag', day: q.day, words: t('{n} of 100', { n: c.T.seen[q.day]! }) }))),
      judge: a => a.kind === 'count' ? { tag: 'any', next: 'bell', keep: { limit: 100 - a.n }, say: t('At ${x} you’d call it wrong. So {n} % further down is your limit.', { x: a.n, n: 100 - a.n }) } : { tag: 'dk', next: 'bell', keep: { limit: 20, lent: true }, say: t('Then let’s take 20 % for now. You’ll see whether it suits you.') },
    },
    bell: {
      lead: c => c.m.worst === '2020' ? t('You called March 2020 the worst. There the sign came on the very day of the lowest close. So take a harder one.') : c.m.worst === '2026' ? t('You called December 2026 the worst. How that one ends nobody knew yet. So take one that’s over.') : c.m.worst ? t('You called {month} the worst. So take that fall.', { month: month(c.T, lowDay(c.T, c.m.worst)) }) : '',
      ask: c => { const b = rang(c, own(c), HALF)!; return t('On {day}, at {price}, half of all coins are at a loss for the first time in this fall. What comes next is covered. Drag the line to the lowest close still to come.', { day: day(c.T, b.day), price: price(c, b.day) }); },
      control: c => { const p = c.T.close(rang(c, own(c), HALF)!.day); return { do: 'price', lo: p * 0.15, hi: p * 1.05 }; },
      scene: c => { const f = fallOf(c.T, own(c)), b = rang(c, own(c), HALF)!; return { from: f.top - 120, to: b.low + 60, cut: b.day, reach: [c.T.close(b.day) * 0.3], marks: [{ k: 'flag', day: b.day, words: `${short(c.T, b.day)} · ${price(c, b.day)}` }] }; },
      judge(a, c) {
        const f = fallOf(c.T, own(c)), b = rang(c, own(c), HALF)!, p = c.T.close(b.day), low = c.T.close(b.low), w = { low: usd(low), f: pct(b.further), n: daysWords(b.low - b.day), limit: limit(c) }, next = 'good';
        const guess: Mark[] = a.kind === 'price' ? [{ k: 'line', price: a.price, words: usd(a.price), tone: 'plain', dashed: true }] : [], look: Scene = { from: f.top - 120, to: b.low + 60, cut: b.low + 60, marks: [{ k: 'flag', day: b.day, words: `${short(c.T, b.day)} · ${price(c, b.day)}` }, { k: 'flag', day: b.low, words: `${short(c.T, b.low)} · ${usd(low)}`, tone: 'accent' }, ...guess] };
        const yours = good(c, b) ? t('That’s within your limit of {limit} %.', w) : t('Your limit was {limit} %.', w);
        if (a.kind !== 'price') return { tag: 'dk', next, look, say: join(t('Nobody knew it that day. It went down to {low}, another {f} %, {n} later.', w), yours) };
        if (a.price >= p * 0.96) return { tag: 'no lower', next, look, say: join(t('You take the sign at its word: this is the low. It went on down to {low}, another {f} %, {n} later.', w), yours) };
        if (Math.abs(Math.log(a.price / low)) <= 0.12) return { tag: 'close', next, look, say: join(t('Close. It went down to {low}, another {f} %, {n} later.', w), yours) };
        return a.price > low ? { tag: 'not low enough', next, look, say: join(t('Further than that: down to {low}, another {f} %, {n} later.', w), yours) } : { tag: 'too low', next, look, say: join(t('Not that far: down to {low}, another {f} %, {n} later.', w), yours) };
      },
    },
    good: {
      lead: c => t('Say a bell rings when half of all coins are at a loss for the first time in a fall. Since 2011 the price fell by half or more eight times. Six times the bell rang; in spring 2013 ({a}) and spring 2021 ({b}) it didn’t.', { a: deep(c, 'spring2013'), b: deep(c, 'spring2021') }),
      ask: c => t('Each of the six shows how much further the price fell, for 2026 up to {day}. Tap the ones you’d call a good sign.', { day: near(c.T, c.T.x) }),
      control: c => ({ do: 'pick', of: tapped(c, HALF), many: true }), scene: c => history(c, [strip(HALF)]),
      judge(a, c) {
        const L = limit(c), fits = within(c), names = (ids: readonly FallId[]): string => list(ids.map(name)), w = { limit: L, k: fits.length, years: names(fits) };
        if (a.kind !== 'set') return { tag: 'dk', next: 'tune', say: t('By your limit of {limit} % it’s {k} of 6: {years}.', w) };
        const ids: readonly FallId[] = SIX.filter(id => a.ids.includes(id)), over = ids.filter(id => !fits.includes(id)).sort((x, y) => further(c, y) - further(c, x)), missing = fits.filter(id => !ids.includes(id)), keep = { picked: ids };
        if (over.length > 1) return { tag: 'several are over the limit', next: 'which', keep, say: t('You tapped {years}. Each time the price fell further than your limit of {limit} %, in {year} by another {f} %.', { years: names(SIX.filter(id => over.includes(id))), year: name(over[0]!), f: further(c, over[0]!), limit: L }) };
        if (over.length) return { tag: 'one is over the limit', next: 'which', keep, say: t('You tapped {year}, and there the price fell another {f} %. Your limit was {limit} %.', { year: name(over[0]!), f: further(c, over[0]!), limit: L }) };
        if (missing.length) return { tag: 'one within the limit is missing', next: 'tune', keep, say: ids.length ? t('{k} of 6. By your limit of {limit} % you could add {years}.', { k: ids.length, limit: L, years: names(missing) }) : t('None? By your limit of {limit} % there’d be {k} of 6: {years}.', w) };
        if (ids.length === 6) return { tag: 'all six', next: 'tune', keep, say: t('All six, by a limit of {limit} %. You’re generous, but you stick to what you said.', w) };
        return { tag: 'exactly by the limit', next: 'tune', keep, say: join(t('{k} of 6, exactly by your own limit of {limit} %.', w), t('In {early} it came too early.', { early: names(SIX.filter(id => !fits.includes(id))) })) };
      },
    },
    which: {
      ask: c => { const q = overPicked(c); return q.length > 1 ? t('Which do you give up: the limit, or the falls that went past it?') : t('Which do you give up: the limit, or {year}?', { year: name(worstPicked(c)) }); },
      control: c => ({ do: 'keys', keys: [{ key: 'limit', words: t('The limit') }, { key: 'year', words: list((overPicked(c).length ? overPicked(c) : [worstPicked(c)]).map(name)) }] }), scene: c => history(c, [strip(HALF), ...bells(c, HALF, SIX)]),
      judge(a, c) {
        const fits = within(c), kept = fits.filter(id => c.m.picked?.includes(id)), f = further(c, worstPicked(c)), next = 'tune';
        if (a.kind !== 'key') return { tag: 'dk', next, say: t('Keep the {limit} % for now. Within it: {years}.', { limit: limit(c), years: list(fits.map(name)) }) };
        if (a.key === 'limit') return { tag: c.m.lent ? 'the-lent-limit' : 'the-limit', next, keep: { limit: f, lent: false }, say: c.m.lent ? t('Then your limit is {f} % now, and this one is your own. It fits what you’ve seen. What counts is whether it fits what comes.', { f }) : t('Then your limit is {f} % now. Mind when you moved it: after you’d seen the answer.', { f }) };
        return { tag: 'the year', next, say: kept.length ? t('Then what’s left is {years}.', { years: list(kept.map(name)) }) : t('Then none of those you tapped is left. By your limit there’d be {years}.', { years: list(fits.map(name)) }) };
      },
    },
    tune: {
      ask: () => t('Perhaps half is the wrong number. Set your own: at how many of 100 should the bell ring? Drag until you like the bells.'),
      control: () => ({ do: 'bar', min: 20, max: 80, start: HALF, says: n => t('bell at {n} of 100', { n }), live: (n, c) => history(c, [strip(n), ...bells(c, n)]) }),
      scene: c => history(c, [strip(HALF), ...bells(c, HALF)]),
      judge(a, c) {
        const n = a.kind === 'count' ? a.n : HALF, rung = EIGHT.map(id => [id, rang(c, id, n)] as const).filter(q => q[1]), fits = rung.filter(q => good(c, q[1])).length, max = Math.max(0, ...rung.map(q => Math.round(q[1]!.further * 100))), next = 'y2012', keep = { bell: n };
        const w = { n, k: rung.length, good: fits, limit: limit(c), max }, in_time = fits ? t('In {good} of them it came within your limit.', w) : t('In none of them did it come within your limit.'), worst = t('At worst the price fell another {max} %.', w), silent = SIX.filter(id => !rung.some(q => q[0] === id)), late = rung.filter(q => q[1]!.late).map(q => name(q[0])), early = rung.filter(q => !q[1]!.late).map(q => name(q[0]));
        if (a.kind !== 'count') return { tag: 'dk', next, keep, say: join(t('Then leave it at half: it rang in {k} of 8 falls.', w), in_time) };
        if (!rung.length) return { tag: 'never', next, keep, say: t('At {n} it has never rung. Safe, and silent.', w) };
        if (!early.length) return { tag: 'only after the low', next, keep, say: t('At {n} it rang once, in {month}, long after the low. Safe, and as good as silent.', { ...w, month: month(c.T, rung[0]![1]!.day) }) };
        if (n >= 56) return { tag: 'higher', next, keep, say: join(t('At {n} it rang in time only in {years}.', { ...w, years: list(early) }), late.length > 0 && t('In {late} it came after the low.', { late: list(late) }), silent.length > 0 && t('In {others} you’d have heard nothing.', { others: list(silent.map(name)) })) };
        if (n < 49) return { tag: 'lower', next, keep, say: join(t('Lower, so it rings earlier: in {k} of 8 falls.', w), in_time, worst) };
        return n > 50 ? { tag: 'a little higher', next, keep, say: join(t('A little higher: it rang in {k} of 8 falls.', w), in_time, worst) } : { tag: 'as it was', next, keep, say: join(t('You leave it about where it was: it rang in {k} of 8 falls.', w), in_time, worst) };
      },
    },
    y2012: {
      lead: () => t('You set that number with all eight falls in front of you. Nobody had them.'),
      ask: c => t('So now it’s January 2012. One fall lies behind you, and in it {n} of 100 coins were at a loss at most. Set the bell for the next one.', { n: c.T.peak(fallOf(c.T, '2011')) }),
      control: () => ({ do: 'bar', min: 20, max: 80, says: n => t('bell at {n} of 100', { n }), live: (n, c) => until(c, T0, n, [], '2011-01-01', T1) }), scene: c => until(c, T0, undefined, [], '2011-01-01', T1),
      judge(a, c) {
        const n = a.kind === 'count' ? a.n : c.T.peak(fallOf(c.T, '2011')), say = from2012(c, n), keep = { bells: [n] }, look = until(c, T1, n, ['spring2013', '2014']);
        const b = rang(c, '2014', n); return a.kind === 'count' ? { tag: !b ? 'never' : b.late ? 'after-the-low' : good(c, b) ? 'within-the-limit' : 'too-early', next: 'y2016', keep, look, say } : { tag: 'dk', next: 'y2016', keep, look, say: join(t('Then take what you’ve seen: {n}.', { n }), say) };
      },
    },
    y2016: {
      ask: c => t('January 2016. At the last low it was {n} of 100, and {top} was the most in that fall. Set the bell again.', { n: c.T.seen[lowDay(c.T, '2015')]!, top: c.T.peak(fallOf(c.T, '2014')) }),
      control: () => ({ do: 'bar', min: 20, max: 80, says: n => t('bell at {n} of 100', { n }), live: (n, c) => until(c, T2, n, [], '2012-01-01', T3) }), scene: c => until(c, T2, undefined, [], '2012-01-01', T3),
      judge(a, c) {
        const n = a.kind === 'count' ? a.n : c.T.seen[lowDay(c.T, '2015')]!, say = from2016(c, n), keep = { bells: [c.m.bells?.[0] ?? HALF, n] }, look = until(c, T3, n, ['2018', '2020', 'spring2021', '2022'], '2012-01-01');
        const b = rang(c, '2018', n); return a.kind === 'count' ? { tag: !b ? 'never' : b.late ? 'after-the-low' : good(c, b) ? 'within-the-limit' : 'too-early', next: 'y2024', keep, look, say } : { tag: 'dk', next: 'y2024', keep, look, say: join(t('Then take {n}, as in January 2015.', { n }), say) };
      },
    },
    y2024: {
      ask: c => t('January 2024. At the last two lows it was {n} both times. Set it one last time.', { n: c.T.seen[lowDay(c.T, '2022')]! }),
      control: () => ({ do: 'bar', min: 20, max: 80, says: n => t('bell at {n} of 100', { n }), live: (n, c) => until(c, T4, n, [], '2016-01-01', c.T.x) }), scene: c => until(c, T4, undefined, [], '2016-01-01', c.T.x),
      judge(a, c) {
        const n = a.kind === 'count' ? a.n : c.T.seen[lowDay(c.T, '2022')]!, ns = [c.m.bells?.[0] ?? HALF, c.m.bells?.[1] ?? HALF, n], b = rang(c, '2026', n), next = 'eighty', keep = { bells: ns }, look = until(c, c.T.x, n, ['2026'], '2016-01-01'), h = hits(c, ns), limits = limit(c), quiet = ([['spring2013', 0], ['2014', 0], ['2018', 1], ['2020', 1], ['2022', 1]] as const).filter(([id, i]) => !rang(c, id, ns[i]!)).map(([id]) => name(id));
        const w = { h, limit: limits, now: day(c.T, c.T.x), n, seen: c.T.seen[c.T.x]!, deep: pct(c.T.depth(fallOf(c.T, '2026'))) }, sum = h === 0 ? t('Each time you learned from the last fall, and each time the next one was different.') : h === 3 ? t('All three of your bells came within your limit of {limit} %.', w) : t('{h} of your three bells came within your limit of {limit} %.', w), silent = h > 0 && quiet.length > 0 && t('In {others} you’d have heard nothing.', { others: list(quiet) });
        const first = a.kind === 'count' ? '' : t('Then take {n}, as at the last two.', w);
        if (!b) return { tag: 'never', next, keep, look, say: join(first, t('Silent again, with {seen} of 100 at a loss and the price {deep} % lower.', w), sum, silent) };
        const d = { day: day(c.T, b.day), price: price(c, b.day), f: pct(b.further), ...w };
        return { tag: a.kind !== 'count' ? 'dk' : good(c, b) ? 'within-the-limit' : 'too-early', next, keep, look, say: join(first, b.further < 0.005 ? t('It rang on {day}, the day of the lowest close up to then.', d) : t('It rang on {day} at {price}, and by {now} the price had fallen another {f} %.', d), sum, silent) };
      },
    },
    eighty: {
      lead: c => join(t('Something is odd: at every great low the count stood between 53 and 61. Never at {n}.', { n: wanted(c) }), wanted(c) === c.m.g1 && t('In chapter 1 you first said {n}.', { n: wanted(c) })),
      ask: c => t('{seen} of 100 are at a loss at {price}. How low would the price have to go for {n}? Drag the line.', { seen: c.T.seen[c.T.x]!, price: usd(c.T.now), n: wanted(c) }),
      control: c => ({ do: 'price', lo: 1, hi: c.T.now }), scene: c => history(c, [{ k: 'line', price: c.T.now, words: `${short(c.T, c.T.x)} · ${usd(c.T.now)}` }]),
      judge(a, c) {
        const n = wanted(c), true_ = c.T.priceFor(n), w = { n, price: about(true_, n > 85 ? 1 : 2) }, next = 'turned', look = lower(c, Number(true_.toPrecision(2)));
        if (a.kind !== 'price') return { tag: 'dk', next: 'rest', say: t('Then look at the ones that are still in profit.') };
        const q = { ...w, p: about(a.price), s: c.T.seenAt(a.price) }, k = a.price / true_;
        if (k > SPAN) return { tag: 'too high', next, look, say: join(t('At {p} it would be {s}. For {n} the price would have to go to {price}.', q), stops(c)) };
        if (k > 1.15) return { tag: 'nearly', next, look, say: join(t('Nearly: at {p} it would be {s}. For {n} it takes {price}.', q), stops(c)) };
        return k >= 0.85 ? { tag: 'right', next, look, say: join(t('Yes, about {price}.', q), stops(c)) } : { tag: 'too low', next, look, say: join(t('Not quite so low: {price}.', q), stops(c)) };
      },
    },
    rest: {
      ask: c => t('{rest} of 100 coins are still in profit. How many of those {rest} haven’t moved since 2020?', { rest: 100 - c.T.seen[c.T.x]! }),
      control: c => ({ do: 'coins', most: 100 - c.T.seen[c.T.x]! }), scene: c => history(c, [{ k: 'line', price: c.T.now, words: `${short(c.T, c.T.x)} · ${usd(c.T.now)}` }]),
      judge(a, c) {
        const old = Math.round(100 * c.T.moved(-9999, c.T.at('2020-12-31'))), n = wanted(c), w = { old, n, price: about(c.T.priceFor(n), n > 85 ? 1 : 2) }, next = 'turned', look = lower(c, Number(c.T.priceFor(n).toPrecision(2)));
        const tail = join(t('Most of their stickers show less than $10,000. For {n} of 100 the price would have to go to {price}.', w), stops(c));
        if (a.kind !== 'count') return { tag: 'dk', next, truth: old, look, say: join(t('{old} of them.', w), tail) };
        return Math.abs(a.n - old) <= 5 ? { tag: 'about right', next, truth: old, look, say: join(t('About that: {old}.', w), tail) } : { tag: a.n > old ? 'too-many' : 'too-few', next, truth: old, look, say: join(a.n > old ? t('Fewer: {old}.', w) : t('More: {old}.', w), tail) };
      },
    },
    turned: {
      ask: () => t('At every great low more than half were at a loss. Turn it round: pick a day with half or more at a loss on which the low was still far away.'),
      control: c => ({ do: 'day', from: c.T.at('2011-06-01'), to: c.T.x - 1, snap: i => { for (let k = 0; k <= 25; k++) for (const j of [i - k, i + k]) if (j >= c.T.at('2011-06-01') && j < c.T.x && c.T.seen[j]! >= HALF) return j; return i; } }),
      scene: c => history(c, [purple(c), { k: 'note', words: t('purple: half or more at a loss') }]),
      judge(a, c) {
        const far = c.T.bell(fallOf(c.T, '2014'), HALF)!, turn = t('Every low has the sign. Not every sign has a low.'), show = (i: number): Scene => { const f = c.T.falls.find(q => i >= q.top && i < q.over)!; return { from: f.top - 60, to: Math.min(c.T.x, f.low + 120), cut: Math.min(c.T.x, f.low + 120), marks: [purple(c), { k: 'flag', day: i, words: short(c.T, i) }, { k: 'drop', day: f.low, from: c.T.close(i), to: c.T.close(f.low), words: `−${pct(c.T.toCome(i))} %`, tone: 'loss' }] }; };
        const example = t('Take {day}: {n} of 100 at a loss, and another {f} % to fall.', { day: day(c.T, far.day), n: c.T.seen[far.day]!, f: pct(far.further) });
        if (a.kind !== 'day') return { tag: 'dk', next: 'words', look: show(far.day), say: join(example, turn) };
        const f = c.T.toCome(a.day), w = { day: day(c.T, a.day), n: c.T.seen[a.day]!, price: price(c, a.day), f: pct(f) };
        if (c.T.seen[a.day]! >= HALF && f >= 0.2) return { tag: 'far away', next: c.tries ? 'words' : 'top', look: show(a.day), say: join(t('{day}: {n} of 100 at a loss at {price}, and another {f} % to fall.', w), turn) };
        if (c.tries >= 2) return { tag: 'after three tries', next: 'words', look: show(far.day), say: join(!w.n ? t('{day}: not even 1 of 100.', w) : w.n < HALF ? t('{day}: only {n} of 100.', w) : f > 0.005 ? t('{day}: only {f} % further down.', w) : t('{day}: no lower close came.', w), example, turn) };
        if (c.T.seen[a.day]! < HALF) return { tag: 'fewer than half', next: 'turned', say: w.n ? t('On {day} only {n} of 100 were at a loss. Look where the line is purple.', w) : t('On {day} not even 1 of 100 was at a loss. Look where the line is purple.', w) };
        return f > 0 ? { tag: 'near the low', next: 'turned', say: t('{day}: here the low was near, only {f} % further down. Look for one where it was far.', w) } : { tag: 'the low was behind', next: 'turned', say: t('{day}: here the low was already there, or behind. Look for one where it was still far away.', w) };
      },
    },
    top: {
      ask: c => t('Now the other end. {day}, {price}: {n} of 100 coins are in profit, as on the day of the last high. What’s the highest close still to come in this rise? Drag the line.', { day: day(c.T, c.T.at(TOP)), price: price(c, c.T.at(TOP)), n: 100 - c.T.seen[c.T.at(TOP)]! }),
      control: c => ({ do: 'price', lo: c.T.close(c.T.at(TOP)) * 0.9, hi: 100_000 }),
      scene: c => ({ from: c.T.at('2013-01-01'), to: c.T.at('2018-03-01'), cut: c.T.at(TOP), reach: [20_000], marks: [{ k: 'flag', day: c.T.at(TOP), words: `${short(c.T, c.T.at(TOP))} · ${price(c, c.T.at(TOP))}` }] }),
      judge(a, c) {
        const i = c.T.at(TOP), top = c.T.most(i, c.T.at('2018-01-05')), next = 'words', w = { top: usd(c.T.close(top)), k: Math.round(c.T.close(top) / c.T.close(i)) }, look: Scene = { from: c.T.at('2013-01-01'), to: c.T.at('2018-03-01'), cut: c.T.at('2018-03-01'), marks: [{ k: 'flag', day: i, words: `${short(c.T, i)} · ${price(c, i)}` }, { k: 'flag', day: top, words: `${short(c.T, top)} · ${w.top}`, tone: 'accent' }] };
        const shared = t('Every great high has that sign, and so do hundreds of days that weren’t one.');
        if (a.kind !== 'price') return { tag: 'dk', next, look, say: join(t('{top}, {k} times as high.', w), shared) };
        if (a.price <= 1.3 * c.T.close(i)) return { tag: 'taken for the top', next, look, say: join(t('You took it as a sign of the top. The price went on to {top}, {k} times as high.', w), shared) };
        return a.price <= 9000 ? { tag: 'too low', next, look, say: join(t('Higher: {top}, {k} times the price of that day.', w), shared) } : { tag: 'far up', next, look, say: join(t('You didn’t let it fool you: {top}, {k} times as high.', w), t('Since 2012 there have been about 280 days on which at least 99 of 100 coins were in profit.')) };
      },
    },
    words: {
      ask: () => t('Back to the sentence. Tap the words that go too far.'),
      control: c => { const d = c.T.daysWith(HALF); return { do: 'words', parts: [
        { id: 'when', text: t('When'), far: 'yes', say: t('It only holds the other way round: when a great low was in, more than half were at a loss. On {n} days it was half or more, and on {ahead} of them the low was still to come.', { n: d.days.length, ahead: d.ahead }) },
        { id: 'half', text: t('half'), far: 'yes', say: c.m.bell === undefined || c.m.bell === HALF ? t('Every number rang too early, too late or not at all.') : t('You tried {n} yourself. Every number rang too early, too late or not at all.', { n: c.m.bell }) },
        { text: t('of all coins are at a loss,') }, { id: 'low', text: t('the low'), far: 'no', say: t('That’s fair as a name. The price did stop somewhere. Only the count can’t say where.') },
        { id: 'in', text: t('is in.'), far: 'yes', say: t('That can only be said afterwards. On the day itself there was no telling.') },
      ] }; },
      scene: c => history(c, [purple(c), strip(HALF)]), judge: (): Verdict => ({ tag: 'done', next: END, say: '' }),
    },
  },
  end: c => c.m.bell === undefined ? t('Your limit was {limit} %.', { limit: limit(c) }) : t('Your limit was {limit} %, and your own number {n}.', { limit: limit(c), n: c.m.bell }),
  own: () => t('At every great low more than half of all coins were at a loss, and on hundreds of other days too.'),
  names: () => t('Elsewhere the same count is drawn the other way round, as “percent supply in profit”.'),
  on: () => t('So the count rises and falls. When it falls, that’s said to be good news. Is it?'),
};
/** The falls among those they tapped whose bell is over the limit, and the one furthest over it. */
function overPicked(c: Ctx): FallId[] { const fits = within(c); return SIX.filter(id => c.m.picked?.includes(id) && !fits.includes(id)); }
function worstPicked(c: Ctx): FallId { return overPicked(c).sort((x, y) => further(c, y) - further(c, x))[0] ?? '2014'; }
