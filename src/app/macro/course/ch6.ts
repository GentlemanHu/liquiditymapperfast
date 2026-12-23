import { t, tn } from '../../i18n.ts';
import { indicator } from '../catalog.ts';
import { history } from './ch2.ts';
import { BEFORE, HIGHS_LIT, LAMPS, LOWS_LIT, LOW_2018, litAt } from './lamps.ts';
import { about, day, join, near, pct, short, usd } from './say.ts';
import { END, type Chapter, type Ctx, type Mark, type Scene, type Verdict } from './types.ts';

/** 6 · "28 signals say low. They can't all be wrong." How many of them look at anything but the price, and when they were made. */
const at = (c: Ctx, iso: string): number => c.T.at(iso);
const see = (c: Ctx, a: string, b: string | number, cut: string | number, marks: readonly Mark[], more: Partial<Scene> = {}): Scene => { const i = (v: string | number): number => typeof v === 'string' ? c.T.at(v) : v; return { from: i(a), to: i(b), cut: i(cut), marks, ...more }; };
const IDS = LAMPS.map(q => q[0]), ALL = IDS.length, COPIES = LAMPS.filter(q => q[1] !== null).length, REST = ALL - COPIES, NOV = '2026-11-30', LOW = '2018-12-15', HIGH = '2025-10-06';
const lamps = (lit: readonly string[]): Mark => ({ k: 'lamps', lit, out: IDS.filter(id => !lit.includes(id)) });
const lampCount = (n: number): string => tn(n, '{n} lamp', '{n} lamps');
const nov = (c: Ctx): number => c.T.close(at(c, NOV));
/** The price line pulled to a price, with the lamps that are then still lit. */
const pulled = (c: Ctx, price: number, from = '2026-08-01'): Scene => see(c, from, c.T.x, c.T.x, [{ k: 'line', price, words: usd(Math.round(price)), tone: 'accent' }, lamps(litAt(price))], { reach: [100_000] });
/** From here on nothing goes out any more. */
const last = (): number => Math.ceil(Math.max(...LAMPS.map(q => q[1] ?? 0)) / 1000) * 1000;
const then2018 = (c: Ctx, sorted: boolean): Scene => see(c, '2017-06-01', '2019-04-15', LOW, [{ k: 'flag', day: at(c, LOW), words: `${short(c.T, at(c, LOW))} · ${usd(c.T.close(at(c, LOW)))}` }, sorted ? { k: 'lamps', lit: LOW_2018.known, half: LOW_2018.undated, out: LOW_2018.later } : { k: 'lamps', lit: [...LOW_2018.known, ...LOW_2018.undated, ...LOW_2018.later] }]);
const highs = (c: Ctx, all: boolean): Scene => history(c, (Object.keys(HIGHS_LIT) as (keyof typeof HIGHS_LIT)[]).map((d): Mark => ({ k: 'flag', day: at(c, d), words: d !== HIGH || all ? String(HIGHS_LIT[d]) : '?', tone: d === HIGH ? 'accent' : 'plain' })));
const own = (c: Ctx): readonly { at: number; words: string }[] => c.m.sure1 === undefined ? [] : [{ at: c.m.sure1, words: t('at first') }];

export const CHAPTER6: Chapter = {
  n: 6, belief: () => t('28 signals say low. They can’t all be wrong.'), first: 'sure',
  questions: {
    sure: {
      lead: c => t('{day}: {n} of this page’s lamps say “low”. Each stands for an indicator that has been as low as now on at most 5 of 100 days in its past.', { day: day(c.T, c.T.x), n: ALL }),
      ask: () => t('How sure does that make you that the low is in?'),
      control: () => ({ do: 'bar', min: 0, max: 100, says: n => t('{n} of 100 sure', { n }) }), scene: c => see(c, '2017-01-01', c.T.x, c.T.x, [lamps(IDS)]),
      judge(a) {
        if (a.kind !== 'count') return { tag: 'dk', next: 'back', say: t('Then question the witnesses first.') };
        const w = { s: a.n, n: ALL }, keep = { sure1: a.n };
        if (a.n >= 70) return { tag: 'sure', next: 'back', keep, say: t('{s} of 100. {n} witnesses who all say the same: in court that would do. Let’s question them.', w) };
        return a.n >= 30 ? { tag: 'half sure', next: 'back', keep, say: t('{s} of 100. {n} witnesses, and you still have doubts. Let’s question them.', w) } : { tag: 'hardly sure', next: 'pull', keep, say: a.n ? t('Only {s}, with {n} witnesses? Then something must be wrong with them. Find it.', w) : t('Not at all, with {n} witnesses? Then something must be wrong with them. Find it.', w) };
      },
    },
    back: {
      lead: c => t('{few} lamps burned on {day}. Five days later there were {n}, and the price had fallen by {f} %.', { day: near(c.T, at(c, NOV)), few: LOWS_LIT[NOV], n: ALL, f: pct(c.T.now / nov(c) - 1) }),
      ask: c => t('What did the others find out? Put only the price back to that of {day}, {price}. No coin moves, nobody lets go. How many of the {n} stay lit?', { day: near(c.T, at(c, NOV)), price: about(nov(c)), n: ALL }),
      control: () => ({ do: 'bar', min: 0, max: ALL, says: lampCount }), scene: c => see(c, '2026-08-01', c.T.x, c.T.x, [lamps(IDS), { k: 'line', price: c.T.now, words: usd(c.T.now) }], { reach: [100_000] }),
      judge(a, c) {
        const n = litAt(nov(c)).length, w = { n }, shown = { next: 'pull', truth: n, look: pulled(c, nov(c)) }, tail = t('Half of them go out, though nothing has changed but the price.');
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: join(t('{n}.', w), tail) };
        if (a.n > n + 7) return { tag: 'too many', ...shown, say: join(t('You expect them to have seen something besides the price. {n} stay lit.', w), tail) };
        return a.n >= n - 3 ? { tag: 'about right', ...shown, say: join(t('{n}.', w), tail) } : { tag: 'too few', ...shown, say: t('Not so fast: {n} stay lit, for now. The other half goes out, though nothing has changed but the price.', w) };
      },
    },
    pull: {
      ask: () => t('Pull the price up yourself until no more lamps go out.'),
      control: c => ({ do: 'price', lo: c.T.now, hi: 100_000, start: c.T.now, live: price => pulled(c, price), says: price => `${usd(Math.round(price))} · ${lampCount(litAt(price).length)}`, until: price => litAt(price).length <= REST }),
      scene: c => pulled(c, c.T.now),
      judge(a) {
        const w = { price: usd(last()), rest: REST, copies: COPIES, n: ALL }, look = undefined, next = 'three';
        return a.kind === 'price' ? { tag: 'pulled', next, look, say: t('From {price} on nothing changes any more. {copies} of the {n} went out, though nothing but the price had changed.', w) } : { tag: 'dk', next, look, say: t('The chart pulls for you: {rest} are left at {price}. The other {copies} went out, though nothing but the price had changed.', w) };
      },
    },
    three: {
      ask: () => t('Three are still lit. Tap one to hear what it goes by.'),
      control: () => ({ do: 'lamps', ids: IDS }), scene: c => pulled(c, last()),
      judge(a, c) {
        const next = 'witness'; if (a.kind !== 'key') return { tag: 'dk', next, say: t('They all ask one thing: were the coins that moved lately moved at a gain or at a loss? At a loss.') };
        const i = indicator(a.key)!, w = { name: i.short(), asks: i.asks() };
        if (a.key === 'taken') return { tag: a.key, next, say: t('{name}. It asks: were the coins that moved lately moved at a gain or at a loss? Mostly at a loss. That’s about people, not about the price.', w) };
        if (a.key === 'sopr') return { tag: a.key, next, say: t('{name}. It asks: were the coins that moved this week worth more or less than on their sticker? Less. That’s about people, not about the price.', w) };
        if (a.key === 'sthsopr') return { tag: a.key, next, say: t('{name}. It asks the same as SOPR, only of coins that had lain for under five months. A twin of the lamp beside it.', w) };
        return !c.tries ? { tag: 'a dark lamp', next: 'three', say: t('{name}. It asks: “{asks}” One of the {n} that went out with the price alone.', { ...w, n: COPIES }) } : c.tries < 3 ? { tag: 'another dark lamp', next: 'three', say: t('{name}. It asks: “{asks}” Dark as well. Three are still lit.', w) } : { tag: 'a dark lamp, once more', next, say: t('{name} is one of the {n} that went out as well. The three that are lit all ask one thing: were the coins that moved lately moved at a gain or at a loss?', { ...w, n: COPIES }) };
      },
    },
    witness: {
      ask: () => t('So of the {n}: how many witnesses do you have who don’t copy from each other?', { n: ALL }),
      control: () => ({ do: 'bar', min: 1, max: ALL, says: n => tn(n, '{n} witness', '{n} witnesses') }), scene: c => pulled(c, last()),
      judge(a) {
        const next = 'highs', two = t('One says the price is low by its own past. The other says whoever lets go now does so at a loss, and that’s mostly because the price is low.');
        if (a.kind !== 'count') return { tag: 'dk', next, keep: { witnesses: 2 }, say: join(t('Two at most.'), two) };
        const keep = { witnesses: a.n };
        if (a.n === 1) return { tag: 'one', next, keep, say: t('You’re strict: the price is low by its own past. The three might pass as a second one: whoever lets go now does so at a loss. But that’s mostly because the price is low.') };
        if (a.n <= 3) return { tag: 'two or three', next, keep, say: join(t('About that.'), two) };
        return a.n < 10 ? { tag: 'a few', next, keep, say: t('Try to name them. One: the price is low by its own past. Two: whoever lets go now does so at a loss. A third is hard to find.') } : { tag: 'many', next, keep, say: t('{copies} of them went out when you moved the price and nothing else. They’re one witness in {copies} coats.', { copies: COPIES }) };
      },
    },
    highs: {
      ask: c => t('The lamps say “high” too: {a} of them on the highest close of 2013, {b} on that of 2017, {d} on that of April 2021, {e} on that of November 2021. And on {day}, the highest close ever?', { a: HIGHS_LIT['2013-12-04'], b: HIGHS_LIT['2017-12-16'], d: HIGHS_LIT['2021-04-13'], e: HIGHS_LIT['2021-11-08'], day: day(c.T, at(c, HIGH)) }),
      control: () => ({ do: 'bar', min: 0, max: 30, says: lampCount }), scene: c => highs(c, false),
      judge(a, c) {
        const n = HIGHS_LIT[HIGH], w = { n, b: HIGHS_LIT['2017-12-16'] }, shown = { next: 'when', truth: n, look: highs(c, true) };
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: t('{n}. From {b} down to {n}: whoever had waited for the old number would have heard nothing.', w) };
        if (a.n <= n + 2) return { tag: 'about right', ...shown, say: t('{n}. The swings have become smaller, so ever fewer lamps reach the marks of their own past. Will it go on like that? Nobody knows.', w) };
        return a.n <= 12 ? { tag: 'too many', ...shown, say: t('Fewer: {n}. Whoever had waited for 6, as in April 2021, would have heard nothing.', w) } : { tag: 'far too many', ...shown, say: t('{n}. Whoever had waited for 17, as in 2013, would have missed both highs of 2021 and this one.', w) };
      },
    },
    when: {
      ask: c => t('Go to the low of {day}: {n} lamps say “low” there. How many of them could somebody have read on that very day?', { day: day(c.T, at(c, LOW)), n: LOW_2018.known.length + LOW_2018.undated.length + LOW_2018.later.length }),
      control: () => ({ do: 'bar', min: 0, max: LOW_2018.known.length + LOW_2018.undated.length + LOW_2018.later.length, says: lampCount }), scene: c => then2018(c, false),
      judge(a, c) {
        const w = { n: LOW_2018.known.length, most: LOW_2018.known.length + LOW_2018.undated.length, later: LOW_2018.later.length }, shown = { next: 'most', truth: w.n, look: then2018(c, true) };
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: t('{n} for certain, {most} at most. The other {later} were invented later, by people who had that low in front of them.', w) };
        if (a.n > w.most) return { tag: a.n >= 25 ? 'nearly-all' : 'too-many', ...shown, say: a.n >= 25 ? t('Only {n} for certain, {most} at most. The other {later} didn’t exist yet: they were invented later, by people who had that low in front of them.', w) : t('Fewer: {n} for certain, {most} at most. The other {later} were invented later, by people who had that low in front of them.', w) };
        return { tag: 'about right', ...shown, say: t('{n} for certain, {most} at most. The other {later} were invented later. No wonder they burn at that low: whoever built them could see it.', w) };
      },
    },
    most: {
      lead: () => t('One thing speaks for them: at each low since 2015 the most lamps burned on the day of the lowest close, or a few days before.'),
      ask: c => t('So wait for the most. {day}: {n} burn, more than on any day since November 2022. Is that the most?', { day: day(c.T, c.T.x - 1), n: BEFORE.length }),
      control: () => ({ do: 'keys', keys: [{ key: 'yes', words: t('Yes') }, { key: 'no', words: t('No') }, { key: 'nobody', words: t('Nobody can know') }] }), dk: () => '', scene: c => see(c, '2026-08-01', c.T.x, c.T.x - 1, [{ k: 'flag', day: c.T.x - 1, words: `${near(c.T, c.T.x - 1)} · ${usd(c.T.close(c.T.x - 1))}` }, { k: 'lamps', lit: BEFORE }]),
      judge(a, c) {
        const w = { n: ALL, f: pct(c.T.now / c.T.close(c.T.x - 1) - 1) }, look = see(c, '2026-08-01', c.T.x, c.T.x, [{ k: 'flag', day: c.T.x, words: `${near(c.T, c.T.x)} · ${usd(c.T.now)}` }, lamps(IDS)]), next = 'sure2', once = t('You only know it once it’s over.');
        if (a.kind === 'key' && a.key === 'yes') return { tag: 'yes', next, look, say: join(t('The next day it was {n}, and the price {f} % lower. Is {n} the most? On that day nobody could know either.', w), once) };
        return a.kind === 'key' && a.key === 'no' ? { tag: 'no', next, look, say: join(t('Right, the next day it was {n}. And is that the most? On that day nobody could know.', w), once) } : { tag: 'nobody can know', next, look, say: join(t('Right. The next day it was {n}, and about that day nobody could know either.', w), once) };
      },
    },
    sure2: {
      ask: c => t('{day} once more, with the same {n} lamps. How sure are you now that the low is in?', { day: day(c.T, c.T.x), n: ALL }),
      control: c => ({ do: 'bar', min: 0, max: 100, says: n => t('{n} of 100 sure', { n }), marks: own(c) }), scene: c => see(c, '2017-01-01', c.T.x, c.T.x, [lamps(IDS)]),
      judge(a, c) {
        const next = 'words'; if (a.kind !== 'count') return { tag: 'dk', next, say: t('After all that, a fair answer. The lamps describe a day. They don’t say what comes next.') };
        const s = c.m.sure1, w = { s2: a.n, s1: s ?? 0 }, keep = { sure2: a.n };
        if (s === undefined) return { tag: 'for the first time', next, keep, say: t('{s2} of 100. Before, you had no number. Now you know what it would rest on.', w) };
        if (a.n <= s - 8) return { tag: 'lower', next, keep, say: t('From {s1} to {s2}. Not one lamp has changed. You count them differently.', w) };
        if (a.n >= s + 8) return { tag: 'higher', next, keep, say: t('From {s1} up to {s2}? Then something here has convinced you. Name it to yourself, and check whether it isn’t the price again.', w) };
        return { tag: 'the same', next, keep, say: s >= 50 ? t('Still about {s2}. Then it was never the 28 lamps that made you sure. Worth asking yourself what it is.', w) : t('Still about {s2}. Then you never counted the lamps one by one.', w) };
      },
    },
    words: {
      ask: () => t('Back to the sentence. Tap the words that go too far.'),
      control: c => ({ do: 'words', parts: [
        { id: 'signals', text: t('28 signals'), far: 'yes', say: t('28 lamps, and two witnesses at best.') }, { text: t('say') },
        { id: 'low', text: t('low.'), far: 'yes', say: t('A small word with two meanings. The price is low by its own past: that’s true. That it’s the low, none of the lamps says.') }, { text: t('They') },
        { id: 'cant', text: t('can’t'), far: 'yes', say: t('They can. On {day} {n} lamps said “low”, and the price fell another {f} %.', { day: day(c.T, at(c, '2018-11-24')), n: LOWS_LIT['2018-11-24'], f: pct(c.T.toCome(at(c, '2018-11-24'))) }) },
        { id: 'all', text: t('all'), far: 'yes', say: t('That’s just it: they’re right together or wrong together, because they look at the same thing.') }, { text: t('be wrong.') },
      ] }),
      scene: c => see(c, '2017-01-01', c.T.x, c.T.x, [lamps(IDS)]), judge: (): Verdict => ({ tag: 'done', next: END, say: '' }),
    },
  },
  end: c => c.m.sure1 === undefined || c.m.sure2 === undefined ? t('Two witnesses at best: that’s what {n} lamps come to.', { n: ALL }) : t('{s1} of 100 at first, {s2} at the end, with the same {n} lamps.', { s1: c.m.sure1, s2: c.m.sure2, n: ALL }),
  own: () => t('The price is low by its own past, and 25 lamps say so in 25 ways. Whether it’s the low, none of them says.'),
  names: () => t('Every lamp’s indicator is in the page’s bar, each with who published it and when.'),
  on: () => t('Afterwards everybody can see which day it was. Looking back, it was obvious. Was it? Now you get a day yourself.'),
};
