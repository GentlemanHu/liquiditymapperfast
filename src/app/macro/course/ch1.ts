import { t } from '../../i18n.ts';
import { day, hundred, join, list, mn, month, pct, short, usd } from './say.ts';
import { END, type Chapter, type Ctx, type Mark, type Scene, type Verdict } from './types.ts';

/** 1 · "The price has crashed. Almost everyone must be at a loss." Who is at a loss, and what decides it: the price of the day a coin last moved. */
const from = (c: Ctx, iso: string): number => c.T.at(iso);
const see = (c: Ctx, a: string | number, b: string | number, marks: readonly Mark[], more: Partial<Scene> = {}): Scene => ({ from: typeof a === 'string' ? c.T.at(a) : a, to: typeof b === 'string' ? c.T.at(b) : b, cut: c.T.x, marks, ...more });
const now = (c: Ctx, words = short(c.T, c.T.x)): Mark => ({ k: 'line', price: c.T.now, words: `${words} · ${usd(c.T.now)}` });
const coin = (c: Ctx, i: number, price = c.T.now): Mark => ({ k: 'coin', day: i, loss: c.T.close(i) > price, words: `${short(c.T, i)} · ${usd(c.T.close(i))}` });
const mine = (c: Ctx): Mark[] => c.m.coin === undefined ? [] : [coin(c, c.m.coin)];
const seen = (c: Ctx): number => c.T.seen[c.T.x]!;
const JULY = '2021-07-20', HIGH = '2025-10-06';
/** Coins of a hundred that haven't moved since 2020, and those that have moved since the last lower close. */
const old = (c: Ctx): number => Math.round(100 * c.T.moved(-9999, from(c, '2020-12-31')));
const young = (c: Ctx): number => Math.round(100 * c.T.moved(c.T.lastUnder(c.T.now) + 1, c.T.x));
/** The highest price of the years before 2021. */
const oldTop = (c: Ctx): number => Math.max(...[2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020].map(y => c.T.topOf(y)));
/** Whoever has looked at the old coins hasn't seen the young side yet, and the other way round. */
const edge = (c: Ctx): string => c.m.old ? 'youngest' : 'oldest';
const YEARS = Array.from({ length: 16 }, (_, i) => 2011 + i);
/** The years most of whose coins are at a loss. */
export const LOST = [2021, 2024, 2025, 2026] as const;
const yearDays = (c: Ctx, y: number): [number, number] => [from(c, `${y}-01-01`), Math.min(c.T.x, from(c, `${y}-12-31`))];
const whole = (c: Ctx, marks: readonly Mark[]): Scene => see(c, '2011-01-01', c.T.x, marks);
const dots = (c: Ctx): Mark[] => [now(c), { k: 'hundred', day: c.T.x }, { k: 'note', words: t('100 coins, each on the day it last moved, stacked where many share one') }];

export const CHAPTER1: Chapter = {
  n: 1, belief: () => t('The price has crashed. Almost everyone must be at a loss.'), first: 'coin',
  questions: {
    coin: {
      lead: c => t('It’s {day}. A bitcoin costs {price}, {fall} % less than at its high {n} months before.', { day: day(c.T, c.T.x), price: usd(c.T.now), fall: pct(c.T.under(c.T.x)), n: Math.round((c.T.x - from(c, HIGH)) / 30.44) }),
      ask: () => t('Every coin wears a price sticker: the day it last moved, and the price of that day. Pick a day, and you get a coin that last moved then.'),
      control: c => ({ do: 'day', from: from(c, '2016-01-01'), to: c.T.x - 1 }), dk: () => t('Pick one for me'),
      scene: c => see(c, '2016-01-01', c.T.x, [{ k: 'flag', day: c.T.x, words: usd(c.T.now) }]),
      judge(a, c) {
        const at = a.kind === 'day' ? a.day : from(c, '2024-03-14'); return { tag: 'any day', next: 'plain', say: '', keep: { coin: at } };
      },
    },
    plain: {
      lead: c => t('Your coin last moved on {day}, at {price}. That’s its sticker, and it has lain still since.', { day: day(c.T, c.m.coin!), price: usd(c.T.close(c.m.coin!)) }),
      ask: c => t('Now a coin costs {price}. Is yours in profit or at a loss?', { price: usd(c.T.now) }),
      control: () => ({ do: 'keys', keys: [{ key: 'profit', words: t('In profit') }, { key: 'loss', words: t('At a loss') }] }),
      scene: c => see(c, '2016-01-01', c.T.x, [now(c), ...mine(c)]),
      judge(a, c) {
        const p = c.T.close(c.m.coin!), loss = p > c.T.now, price = usd(p), today = usd(c.T.now), next = 'guess', even = Math.round(100 * c.T.now / p) === 100;
        if (a.kind !== 'key') return { tag: 'dk', next, say: loss ? t('Look at the two prices: {price} when it moved, {today} now. So it’s at a loss.', { price, today }) : t('Look at the two prices: {price} when it moved, {today} now. So it’s in profit.', { price, today }) };
        if ((a.key === 'loss') !== loss) return { tag: 'the other way round', next, say: loss ? t('Compare the two: {price} on its sticker, {today} now. It’s worth less than on the day it moved, so it’s at a loss.', { price, today }) : t('Compare the two: {price} on its sticker, {today} now. It’s worth more than on the day it moved, so it’s in profit.', { price, today }) };
        if (even) return { tag: 'as good as even', next, say: loss ? t('At a loss, if only just: it came in at {price}.', { price }) : t('In profit, if only just: it came in at {price}.', { price }) };
        return { tag: loss ? 'at a loss' : 'in profit', next, say: loss ? t('At a loss: it came in at {price}, and of every $100 only {left} are left.', { price, left: hundred(p, c.T.now) }) : t('In profit: it came in at {price}, and every $100 has become {much}.', { price, much: hundred(p, c.T.now) }) };
      },
    },
    guess: {
      ask: () => t('There are 20 million coins, each with a sticker like that. Of 100 coins, how many are at a loss on this day?'),
      control: () => ({ do: 'coins' }), scene: c => see(c, '2016-01-01', c.T.x, [now(c), ...mine(c)]),
      judge(a, c) {
        const n = seen(c), fall = c.T.under(c.T.x), own = c.m.coin === undefined ? null : c.T.close(c.m.coin) > c.T.now;
        if (a.kind !== 'count') return { tag: 'dk', next: 'one', say: t('Then we count instead of guessing.') };
        const g = a.n, keep = { g1: g }, shown = { truth: n, look: this.scene(c) };
        if (g === 100) return { tag: 'all', next: 'old', keep: { ...keep, old: true }, say: own === false ? t('All of them? Yours isn’t, for one. Then even the oldest coins would have to be at a loss.') : t('All of them? Then even the oldest coins must be at a loss.') };
        if (g >= 75) return { tag: 'far too many', next: 'old', keep: { ...keep, old: true }, say: t('You said {g}. Then even old coins must be at a loss, from the years before 2021.', { g }) };
        if (g === n) return { tag: 'exact', next: 'again', keep, ...shown, say: t('{n}, exactly. Luck, or a way to get there?', { n }) };
        if (g > n + 4) return { tag: 'near the fall', next: 'again', keep, ...shown, say: t('It’s {n}. You came close, and even closer to another number: the price is {fall} % under its high.', { n, fall: pct(fall) }) };
        if (g >= n - 4) return { tag: 'near', next: 'again', keep, ...shown, say: t('It’s {n}. You’re off by {off}. Luck, or a way to get there?', { n, off: Math.abs(g - n) }) };
        if (g >= 44) return { tag: 'too few', next: 'lately', keep, say: t('You said {g}. Then even some of the youngest coins must be in profit.', { g }) };
        if (g >= 1) return { tag: 'far too few', next: 'lately', keep, say: t('You said {g}. Then most coins must have a sticker under {price}, many young ones among them.', { g, price: usd(c.T.now) }) };
        return { tag: 'none', next: 'lately', keep, say: own ? t('None at all? Yours is, for one. Then no other coin could have a sticker above {price}.', { price: usd(c.T.now) }) : t('None at all? Then no coin can have a sticker above {price}.', { price: usd(c.T.now) }) };
      },
    },
    old: {
      ask: () => t('Look for one: a day before 2021 whose coin would be at a loss today.'),
      control: c => ({ do: 'day', from: from(c, '2012-01-01'), to: from(c, '2020-12-31'), none: true }),
      scene: c => see(c, '2012-01-01', '2020-12-31', [now(c)], { reach: [c.T.now] }),
      judge(a, c) {
        const top = usd(oldTop(c)), look = (more: Mark[] = []): Scene => see(c, '2012-01-01', '2020-12-31', [now(c), ...more], { reach: [c.T.now] });
        if (a.kind === 'none') return { tag: 'there is none', next: 'atmost', say: t('There is none: the highest price of all those years was {top}.', { top }) };
        if (a.kind !== 'day') return { tag: 'dk', next: 'atmost', say: t('Look at the line of today’s price: up to the end of 2020 the chart stays under it, everywhere.'), look: look() };
        const p = c.T.close(a.day), w = { day: day(c.T, a.day), price: usd(p), much: hundred(p, c.T.now), top };
        return c.tries ? { tag: 'a second one', next: 'atmost', say: t('{day}: {price}. In profit again. The highest price of all those years was {top}.', w), look: look([coin(c, a.day)]) } : { tag: 'a day', next: 'old', say: t('{day}: {price}. In profit: every $100 has become {much}. Try another one.', w) };
      },
    },
    atmost: {
      lead: c => t('So whatever hasn’t moved since 2020 is in profit: {n} of 100 coins.', { n: old(c) }),
      ask: c => t('That leaves {rest}. Guess again: how many of the 100 are at a loss?', { rest: 100 - old(c) }),
      control: c => ({ do: 'coins', locked: { n: old(c), tone: 'profit' } }),
      scene: c => see(c, '2011-01-01', c.T.x, [now(c), { k: 'days', from: from(c, '2011-01-01'), to: from(c, '2020-12-31'), tone: 'profit', words: t('{n} of 100 coins', { n: old(c) }) }]),
      judge(a, c) {
        const n = seen(c), rest = 100 - old(c), g1 = c.m.g1 ?? 100, next = 'years';
        if (a.kind !== 'count') return { tag: 'dk', next, truth: n, look: this.scene(c), say: t('It’s {n}. So of the {rest} that could be at a loss, {not} are not.', { n, rest, not: rest - n }) };
        const g = a.n, w = { g, n, g1, rest, off: Math.abs(g - n), not: rest - n, x: rest - g }, shown = { next, truth: n, look: this.scene(c) };
        if (g === n) return { tag: 'exact', ...shown, say: t('{n}, exactly. You began with {g1} and worked out the rest.', w) };
        if (g >= rest - 5) return { tag: 'nearly all that are left', ...shown, say: t('{g}: nearly all that are left. It’s {n}, so {not} coins have moved since 2020 and are in profit all the same.', w) };
        if (g >= n - 4) return { tag: 'near', ...shown, say: t('{g}. It’s {n}, so you’re off by {off} now. You began with {g1}.', w) };
        return { tag: 'too few', ...shown, say: t('{g}? Then {x} of those {rest} would have to be in profit. It’s {n}, so only {not} are.', w) };
      },
    },
    one: {
      ask: c => t('Take a coin that last moved the day before, at {price}. Now a coin costs {today}. Is it in profit or at a loss?', { price: usd(c.T.close(c.T.x - 1)), today: usd(c.T.now) }),
      control: () => ({ do: 'keys', keys: [{ key: 'profit', words: t('In profit') }, { key: 'loss', words: t('At a loss') }] }),
      scene: c => see(c, '2026-11-20', c.T.x, [now(c), coin(c, c.T.x - 1)]),
      judge(a, c) {
        const w = { price: usd(c.T.close(c.T.x - 1)), today: usd(c.T.now) }, next = 'lately';
        if (a.kind !== 'key') return { tag: 'dk', next, say: t('{price} has become {today}: at a loss. And so is every coin from a day with a higher price.', w) };
        return a.key === 'loss' ? { tag: 'at a loss', next, say: t('At a loss. And so is every coin that moved on a day with a higher price than today’s.') } : { tag: 'the other way round', next, say: t('It came in at {price} and is worth {today}: at a loss. And so is every coin from a day with a higher price.', w) };
      },
    },
    lately: {
      ask: () => t('Go back in time: when did the price last close lower than today? Pick that day.'),
      control: c => ({ do: 'day', from: from(c, '2023-01-01'), to: c.T.x - 1 }),
      scene: c => see(c, '2023-01-01', c.T.x, [now(c)]),
      judge(a, c) {
        const last = c.T.lastUnder(c.T.now), w = { last: day(c.T, last) }, next = 'atleast', look = see(c, '2023-01-01', c.T.x, [now(c), { k: 'days', from: last + 1, to: c.T.x, tone: 'loss' }, coin(c, last)]);
        if (a.kind !== 'day') return { tag: 'dk', next, look, say: t('It was on {last}. Every close since then was higher than today’s.', w) };
        const d = { day: day(c.T, a.day), price: usd(c.T.close(a.day)), ...w };
        if (Math.abs(a.day - last) <= 3) return { tag: 'right', next, look, say: t('That’s it: on {last} it closed lower for the last time.', w) };
        if (c.T.close(a.day) < c.T.now) return { tag: 'lower, but earlier', next, look, say: t('{day}: {price}, lower. But the last time was {last}.', d) };
        return c.tries < 2 ? { tag: 'higher', next: 'lately', say: t('{day}: {price}. Higher than today, so its coins are at a loss. Go further back.', d) } : { tag: 'higher, a third time', next, look, say: t('{day}: {price}, higher again. It was on {last}, and every close since then was higher than today’s.', d) };
      },
    },
    atleast: {
      lead: c => t('So every coin that has moved since is at a loss: {n} of 100 coins already.', { n: young(c) }),
      ask: () => t('Guess again: how many are at a loss in all?'),
      control: c => ({ do: 'coins', locked: { n: young(c), tone: 'loss' } }),
      scene: c => see(c, '2023-01-01', c.T.x, [now(c), { k: 'days', from: c.T.lastUnder(c.T.now) + 1, to: c.T.x, tone: 'loss', words: t('{n} of 100 coins', { n: young(c) }) }]),
      judge(a, c) {
        const n = seen(c), y = young(c), w = { n, young: y, few: n - y }, shown = { next: 'years', truth: n, look: this.scene(c) };
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: t('It’s {n}: the {young}, and {few} older ones.', w) };
        const g = { g: a.n, ...w }, began = c.m.g1 === undefined ? '' : t('You began with {g1}.', { g1: c.m.g1 });
        if (a.n === n) return { tag: 'exact', ...shown, say: join(t('{n}, exactly: the {young}, and {few} older ones.', w), began) };
        if (a.n <= y) return { tag: 'only those', ...shown, say: t('Just those {young}? A few older ones come on top: it’s {n}.', w) };
        return a.n <= n + 4 ? { tag: 'near', ...shown, say: join(t('{g}. It’s {n}: the {young}, and {few} older ones.', g), began) } : { tag: 'too many', ...shown, say: t('{g}: so many old ones? Only {few} come on top. It’s {n}.', g) };
      },
    },
    again: {
      ask: c => t('Try the same on another day. On {day} the price stood {fall} % under its high. How many of 100 were at a loss?', { day: day(c.T, from(c, JULY)), fall: pct(c.T.under(from(c, JULY))) }),
      control: c => ({ do: 'coins', mark: { at: seen(c), words: month(c.T, c.T.x) } }),
      scene: c => see(c, '2020-01-01', JULY, [{ k: 'flag', day: from(c, JULY), words: `${short(c.T, from(c, JULY))} · ${usd(c.T.close(from(c, JULY)))}` }], { cut: from(c, JULY) }),
      judge(a, c) {
        const n = c.T.seen[from(c, JULY)]!, w = { n }, shown = { next: 'since', truth: n, look: this.scene(c) };
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: t('It’s {n}. The price had more than halved then too, and only about half as many coins were at a loss as in December 2026.', w) };
        if (a.n === n) return { tag: 'exact', ...shown, say: t('{n}, exactly. So you looked at more than the fall. At what?', w) };
        if (Math.abs(a.n - n) <= 7) return { tag: 'near', ...shown, say: t('It’s {n}. Close again, so you looked at more than the fall. At what?', w) };
        return a.n > n ? { tag: 'too many', ...shown, say: t('It’s {n}. The price had more than halved then too, and yet only about half as many coins were at a loss as in December 2026.', w) } : { tag: 'too few', ...shown, say: t('It’s {n}: more than you thought, and still only about half as many as in December 2026.', w) };
      },
    },
    since: {
      ask: c => t('For a coin to be at a loss, the price must have been higher on its day. Pick the first day in history with a price above that of {day}.', { day: day(c.T, from(c, JULY)) }),
      control: c => ({ do: 'day', from: from(c, '2020-01-01'), to: from(c, JULY) }),
      scene: c => see(c, '2020-01-01', JULY, [{ k: 'line', price: c.T.close(from(c, JULY)), words: `${short(c.T, from(c, JULY))} · ${usd(c.T.close(from(c, JULY)))}` }], { cut: from(c, JULY) }),
      judge(a, c) {
        const end = from(c, JULY), first = c.T.firstOver(c.T.close(end), 0), base = this.scene(c), look: Scene = { ...base, marks: [...base.marks!, { k: 'days', from: first, to: end, tone: 'loss', words: t('{n} days', { n: end - first }) }] };
        const w = { first: day(c.T, first), n: Math.round((end - first) / 10) * 10 }, next = 'years';
        if (a.kind !== 'day') return { tag: 'dk', next, look, say: t('It was {first}, only {n} days before. In December 2026 the days with a higher price add up to more than three years.', w) };
        const d = { day: day(c.T, a.day), price: usd(c.T.close(a.day)), ...w };
        if (Math.abs(a.day - first) <= 4) return { tag: 'right', next, look, say: t('Yes: {first}. So only coins from those {n} days could be at a loss. In December 2026 it’s more than three years’ worth.', w) };
        if (c.T.close(a.day) > c.T.close(end)) return { tag: 'higher, but later', next, look, say: t('{day} was above it, but not the first: that was {first}. So only coins from {n} days could be at a loss. In December 2026 it’s more than three years’ worth.', d) };
        if (a.day === end) return { tag: 'the day itself', next: c.tries < 2 ? 'since' : next, look: c.tries < 2 ? undefined : look, say: c.tries < 2 ? t('That’s the day itself. Go back to the first day that was higher.') : t('It was {first}, only {n} days before. In December 2026 the days with a higher price add up to more than three years.', w) };
        return c.tries < 2 ? { tag: 'lower', next: 'since', say: t('{day}: {price}. That’s lower. Come forward in time.', d) } : { tag: 'lower, a third time', next, look, say: t('{day}: {price}, lower again. It was {first}, only {n} days before. In December 2026 the days with a higher price add up to more than three years.', d) };
      },
    },
    years: {
      ask: c => t('{n} of 100 at a loss. In which years did those coins last move? Paint the years.', { n: seen(c) }),
      control: c => ({ do: 'years', years: YEARS, live: ids => whole(c, [now(c), ...ids.map((id): Mark => { const [a, b] = yearDays(c, Number(id)); return { k: 'days', from: a, to: b, tone: 'loss' }; })]) }),
      scene: c => whole(c, [now(c)]),
      judge(a, c) {
        const look = whole(c, dots(c));
        if (a.kind !== 'set') return { tag: 'dk', next: 'mid', look, say: t('The chart has painted them for you. 2021 is purple, and two younger years are teal.') };
        const ys = a.ids.map(Number).sort(), early = ys.filter(y => y < 2021), between = ys.filter(y => y === 2022 || y === 2023), missing = LOST.filter(y => !ys.includes(y)), late = missing.filter(y => y > 2021);
        if (early.length) { const y = early[early.length - 1]!; return { tag: 'a year before 2021', next: between.length ? 'mid' : edge(c), look, say: t('{year} can’t be one of them: its highest price was {top}.', { year: y, top: usd(c.T.topOf(y)) }) }; }
        if (between.length) return { tag: '2022 or 2023', next: 'mid', look, say: between.length > 1 ? t('You painted {years}. They’re younger than 2021, so it seems to fit.', { years: list(between.map(String)) }) : t('You painted {year}. It’s younger than 2021, so it seems to fit.', { year: between[0]! }) };
        if (late.length) { const y = late[0]!, [f, z] = yearDays(c, y), n = Math.min(z, c.T.x - 1) - f + 1, over = c.T.over(f, Math.min(z, c.T.x - 1), c.T.now); return { tag: 'a late year left out', next: edge(c), look, say: over === n ? t('{year} belongs to them: every one of its days closed higher than today.', { year: y }) : t('{year} belongs to them: {over} of its {n} days closed higher than today.', { year: y, over, n }) }; }
        if (missing.length) return { tag: '2021 left out', next: edge(c), look, say: t('2024, 2025 and 2026: right. But the purple starts earlier.') };
        return { tag: 'exactly those', next: edge(c), look, say: t('Exactly those. You left out 2022 and 2023, although they’re younger than 2021.') };
      },
    },
    mid: {
      ask: () => t('Look at 2022 and 2023. On how many of 100 days did the price close higher than today?'),
      control: () => ({ do: 'bar', min: 0, max: 100, says: n => t('{n} of 100 days', { n }) }),
      scene: c => see(c, '2022-01-01', '2023-12-31', [now(c)]),
      judge(a, c) {
        const [f, z] = [from(c, '2022-01-01'), from(c, '2023-12-31')], n = Math.round(100 * c.T.over(f, z, c.T.now) / (z - f + 1)), next = edge(c);
        const look = see(c, '2022-01-01', '2023-12-31', [now(c), { k: 'paint', tone: i => i < f || i > z ? null : c.T.close(i) > c.T.now ? 'loss' : 'profit' }]), shown = { next, look, truth: n };
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: t('Look above the line: {n} days of 100. The coins from all the others are in profit.', { n }) };
        if (a.n <= n + 6) return { tag: 'about right', ...shown, say: t('{n} of 100. That’s why nearly all coins from those two years are in profit.', { n }) };
        return a.n <= 40 ? { tag: 'too many', ...shown, say: t('Fewer: {n} of 100. Nearly all coins from those two years are in profit.', { n }) } : { tag: 'far too many', ...shown, say: t('Only {n} of 100. Most of the time the price was between $16,000 and $31,000, and coins from then are in profit now.', { n }) };
      },
    },
    oldest: {
      ask: () => t('Pick the oldest coin you can find that is at a loss today.'),
      control: c => ({ do: 'day', from: from(c, '2020-07-01'), to: c.T.x - 1 }),
      scene: c => see(c, '2020-07-01', c.T.x, [now(c)]),
      judge(a, c) {
        const first = c.T.firstOver(c.T.now), look = see(c, '2020-07-01', c.T.x, [now(c), { k: 'hundred', day: c.T.x }, coin(c, first)]), next = 'high', w = { first: day(c.T, first) };
        if (a.kind !== 'day') return { tag: 'dk', next, look, say: t('It’s from {first}, the first day above today’s price. Older than any coin of 2022, and at a loss: age doesn’t decide, the price of its day does.', w) };
        const p = c.T.close(a.day), d = { day: day(c.T, a.day), price: usd(p), ...w };
        if (p > c.T.now && a.day <= first + 35) return { tag: 'right', next, look: { ...look, marks: [...look.marks!.slice(0, 2), coin(c, a.day)] }, say: t('From {day}, at {price}: older than any coin of 2022 or 2023, and at a loss. So it isn’t age that decides, but the price of its day.', d) };
        if (c.tries < 1 || (c.tries < 2 && p <= c.T.now)) return p > c.T.now ? { tag: 'at a loss, but younger', next: 'oldest', say: t('{day}: at a loss, yes. But there are older ones.', d) } : c.tries ? { tag: 'in profit again', next: 'oldest', say: t('{day}: {price}, in profit too. Look for the first place where the price runs above today’s line.', d) } : { tag: 'in profit', next: 'oldest', say: t('{day}: {price}. That coin is in profit.', d) };
        return { tag: p > c.T.now ? 'at a loss, but younger, again' : 'in profit, a third time', next, look, say: join(p > c.T.now ? t('At a loss as well, and still not the oldest.') : t('{day}: in profit again.', d), t('That one is from {first}, the first day above today’s price. It’s older than any coin of 2022: age doesn’t decide, the price of its day does.', w)) };
      },
    },
    youngest: {
      ask: () => t('Pick the youngest coin you can find that is in profit today.'),
      control: c => ({ do: 'day', from: from(c, '2021-01-01'), to: c.T.x - 1 }),
      scene: c => see(c, '2021-01-01', c.T.x, [now(c)]),
      judge(a, c) {
        const last = c.T.lastUnder(c.T.now), look = see(c, '2021-01-01', c.T.x, [now(c), { k: 'hundred', day: c.T.x }, coin(c, last)]), next = 'high', w = { last: day(c.T, last), n: young(c) };
        if (a.kind !== 'day') return { tag: 'dk', next, look, say: t('It’s from {last}. Everything that moved later is at a loss: {n} of 100 coins. Age doesn’t decide, the price of its day does.', w) };
        const p = c.T.close(a.day), d = { day: day(c.T, a.day), price: usd(p), ...w };
        if (p < c.T.now && a.day >= last - 65) return { tag: 'right', next, look: { ...look, marks: [...look.marks!.slice(0, 2), coin(c, a.day)] }, say: t('From {day}, at {price}: younger than any coin of 2021, and in profit. Everything that moved later is at a loss, {n} of 100 coins.', { ...d }) };
        if (c.tries < 1 || (c.tries < 2 && p >= c.T.now)) return p < c.T.now ? { tag: 'in profit, but older', next: 'youngest', say: t('{day}: in profit, yes. But there are younger ones.', d) } : c.tries ? { tag: 'at a loss again', next: 'youngest', say: t('{day}: {price}, at a loss too. Look for the last place where the price runs under today’s line.', d) } : { tag: 'at a loss', next: 'youngest', say: t('{day}: {price}. That coin is at a loss.', d) };
        return { tag: p < c.T.now ? 'in profit, but older, again' : 'at a loss, a third time', next, look, say: join(p < c.T.now ? t('In profit as well, and still not the youngest.') : t('{day}: at a loss again.', d), t('That one is from {last}. Everything that moved later is at a loss, {n} of 100 coins: age doesn’t decide, the price of its day does.', w)) };
      },
    },
    high: {
      ask: c => t('Now the opposite day: {day}, the highest close ever, {price}. How many of 100 coins were at a loss?', { day: day(c.T, from(c, HIGH)), price: usd(c.T.close(from(c, HIGH))) }),
      control: () => ({ do: 'coins' }),
      scene: c => see(c, '2013-01-01', HIGH, [{ k: 'flag', day: from(c, HIGH), words: `${short(c.T, from(c, HIGH))} · ${usd(c.T.close(from(c, HIGH)))}` }], { cut: from(c, HIGH) }),
      judge(a, c) {
        if (a.kind !== 'count') return { tag: 'dk', next: 'none', say: t('Then look for a single one.') };
        const at = from(c, HIGH), look = see(c, '2013-01-01', HIGH, [{ k: 'line', price: c.T.close(at), words: `${short(c.T, at)} · ${usd(c.T.close(at))}` }, { k: 'hundred', day: at }], { cut: at });
        if (a.n <= 2) return { tag: 'right', next: 'words', truth: 0, look, say: t('Not even 1. On the day of a new high almost every coin is in profit. It can’t be otherwise, so it’s no news.') };
        return { tag: 'too many', next: 'none', say: t('You said {g}. Then there must be a day on which those coins moved at a higher price.', { g: a.n }) };
      },
    },
    none: {
      ask: c => t('Pick such a day: before {day}, with a price above {price}.', { day: day(c.T, from(c, HIGH)), price: usd(c.T.close(from(c, HIGH))) }),
      control: c => ({ do: 'day', from: from(c, '2013-01-01'), to: from(c, HIGH), none: true }),
      scene: c => see(c, '2013-01-01', HIGH, [{ k: 'line', price: c.T.close(from(c, HIGH)), words: `${short(c.T, from(c, HIGH))} · ${usd(c.T.close(from(c, HIGH)))}` }], { cut: from(c, HIGH) }),
      judge(a, c) {
        const at = from(c, HIGH), base = this.scene(c), look: Scene = { ...base, marks: [...base.marks!, { k: 'hundred', day: at }] };
        if (a.kind === 'day' && !c.tries) return a.day === at ? { tag: 'the day itself', next: 'none', say: t('That’s the day itself. Look before it.') } : { tag: 'a day', next: 'none', say: t('{day}: {price}. Lower, so its coins are in profit.', { day: day(c.T, a.day), price: usd(c.T.close(a.day)) }) };
        return { tag: a.kind === 'none' ? 'there is none' : a.kind === 'dk' ? 'dk' : 'a second one', next: 'words', truth: 0, look, say: join(a.kind === 'day' && a.day !== at && t('{day}: {price}, lower again.', { day: day(c.T, a.day), price: usd(c.T.close(a.day)) }), t('There is none: it was the highest close ever. Not even 1 of 100 coins was at a loss. On such a day it can’t be otherwise, so it’s no news.')) };
      },
    },
    words: {
      ask: () => t('Back to the sentence. Tap the words that go too far.'),
      control: c => ({ do: 'words', parts: [
        { text: t('The price') }, { id: 'crashed', text: t('has crashed.'), far: 'no', say: t('That part stands: {fall} % under the high.', { fall: pct(c.T.under(c.T.x)) }) },
        { id: 'almost', text: t('Almost'), far: 'yes', say: t('{n} of 100 is more than half, and far from almost all.', { n: seen(c) }) },
        { id: 'everyone', text: t('everyone'), far: 'yes', say: t('The chart counts coins, not people. One person can hold ten thousand of them, another a hundredth of one.') },
        { id: 'must', text: t('must'), far: 'yes', say: t('Nothing forces it. In July 2021 the price was {fall} % under its high, and {n} of 100 coins were at a loss.', { fall: pct(c.T.under(from(c, JULY))), n: c.T.seen[from(c, JULY)]! }) },
        { text: t('be') }, { id: 'loss', text: t('at a loss.'), far: 'fine', say: t('A fine point. The sticker says at which price a coin last moved, not what its owner paid. Chapter 4 comes back to that.') },
      ] }),
      scene: c => whole(c, dots(c)), judge: (): Verdict => ({ tag: 'done', next: END, say: '' }),
    },
  },
  end: c => c.m.g1 === undefined ? t('{n} of 100, and you know who they are.', { n: seen(c) }) : c.m.g1 === seen(c) ? t('You had the {n} right away. Now you know who they are.', { n: seen(c) }) : t('You began with {g1} of 100. It’s {n}, and you know who they are.', { g1: c.m.g1, n: seen(c) }),
  own: c => t('The price has crashed, and {n} of 100 coins last moved at a higher price.', { n: seen(c) }),
  names: c => t('Elsewhere the {n} % are called “supply in loss”, the other {rest} % “supply in profit”.', { n: seen(c), rest: 100 - seen(c) }),
  on: c => t('{n} of 100, that’s {coins} million coins. Never before were so many at a loss at a low. Then this must be the worst crash of all?', { n: seen(c), coins: mn(c.T.lost(c.T.x)) }),
};
