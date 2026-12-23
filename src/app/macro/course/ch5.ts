import { t } from '../../i18n.ts';
import { about, bn, day, join, near, pct, short, usd } from './say.ts';
import type { Wall } from './truth.ts';
import { END, type Chapter, type Ctx, type Mark, type Scene, type Verdict } from './types.ts';

/** 5 · "So many people bought here. This price will hold." Who made a wall, whether walls hold, and whether they last. */
const at = (c: Ctx, iso: string): number => c.T.at(iso);
const DAY0 = '2026-01-25', MADE = '2025-11-22', TOUCH = '2026-01-29';
/** The longest bar of the coins' column under the price on 25 January 2026. */
export const WALL = { lo: 83_176, hi: 85_114 } as const;
const OLD = { lo: 46_000, hi: 50_000, from: '2021-02-08', to: '2021-03-06' } as const;
/** Two stretches of one width under the price: the price stood in the first on far more days. */
const TWO = [{ lo: 60_000, hi: 65_000 }, { lo: 81_000, hi: 86_000 }] as const;
/** What was traded on Binance on a day, in dollars. */
const traded = (c: Ctx, day: number): number => c.T.days.v[day]!;
const see = (c: Ctx, a: string, b: string | number, cut: string | number, marks: readonly Mark[], more: Partial<Scene> = {}): Scene => { const i = (v: string | number): number => typeof v === 'string' ? c.T.at(v) : v; return { from: i(a), to: i(b), cut: i(cut), marks, ...more }; };
const wall = (words = true): Mark => ({ k: 'band', lo: WALL.lo, hi: WALL.hi, tone: 'accent', ...(words ? { words: t('1 million coins') } : {}) });
const heap = (c: Ctx, iso: string, price: number): number => c.T.between(at(c, iso), price * 0.985, price * 1.015);
const amount = (n: number): string => n >= 1e6 ? t('{n} million', { n: (n / 1e6).toFixed(1) }) : (Math.round(n / 1e4) * 1e4).toLocaleString('en-US');
/** The days the price passed the wall on, with the coins each left in it. */
const makers = (c: Ctx): readonly (readonly [number, number])[] => c.T.makers(at(c, DAY0), Math.sqrt(WALL.lo * WALL.hi));
const inWall = (c: Ctx, i: number): boolean => c.T.days.h[i]! >= WALL.lo && c.T.days.l[i]! <= WALL.hi;
const made = (c: Ctx, i: number): number => makers(c).find(q => q[0] === i)?.[1] ?? 0;
const share = (c: Ctx): number => { const all = makers(c), sum = all.reduce((n, q) => n + q[1], 0); return Math.round(10 * made(c, at(c, MADE)) / sum) * 10; };
const opened = (c: Ctx, marks: readonly Mark[] = []): Scene => see(c, '2024-03-01', DAY0, DAY0, [{ k: 'stickers', day: at(c, DAY0), lo: WALL.lo, hi: WALL.hi }, wall(), ...marks]);
const tested = (c: Ctx): { came: readonly Wall[]; broke: number; n: number; any: number } => { const w = c.T.walls(), came = w.walls.filter(q => q.came), broke = came.filter(q => q.broke).length; return { came, broke, n: Math.round(100 * broke / came.length), any: Math.round(w.any) }; };
const hung = (c: Ctx, told: boolean): Scene => see(c, '2012-01-01', c.T.x, c.T.x, tested(c).came.map((w): Mark => ({ k: 'band', from: w.day, to: w.day + 365, lo: w.price * 0.96, hi: w.price * 1.04, tone: !told ? 'plain' : w.broke ? 'loss' : 'profit' })));
const remain = (c: Ctx): { then: number; share: number } => { let then = 0, now = 0; const m = c.T.month(c.T.x), a = at(c, OLD.from), b = at(c, OLD.to), first = c.T.born(b); for (let i = a; i <= b; i++) { const p = c.T.close(i); if (p < OLD.lo || p > OLD.hi) continue; then += c.T.leftOf(i, first); now += c.T.leftOf(i, m); } return { then, share: Math.round(100 * now / then) }; };
/** What is counted where the question is how many coins haven’t moved since. */
const still = { says: (n: number): string => t('{n} of 100 still there', { n }), is: (n: number): string => t('{n} still there', { n }) };
const melt = (c: Ctx): Scene => see(c, '2020-10-01', c.T.x, c.T.x, [{ k: 'band', lo: OLD.lo, hi: OLD.hi, tone: 'accent' }, { k: 'days', from: at(c, OLD.from), to: at(c, OLD.to), tone: 'accent', words: t('Feb and Mar 2021') }]);
/** The day whose coins are followed to the end: the person's own, where the table knows what became of them. */
function followed(c: Ctx): { day: number; own: boolean; then: number; n: number } {
  const mine = c.m.coin === undefined ? null : c.T.fate(c.m.coin); if (c.m.coin !== undefined && mine && mine.then >= 200) return { day: c.m.coin, own: true, then: mine.then, n: Math.round(100 * mine.share) };
  const i = at(c, '2021-04-14'), f = c.T.fate(i)!; return { day: i, own: false, then: f.then, n: Math.round(100 * f.share) };
}
const coinbase = (): string => t('Coinbase said that day that it was moving coins to new wallets of its own.');

export const CHAPTER5: Chapter = {
  n: 5, belief: () => t('So many people bought here. This price will hold.'), first: 'most',
  questions: {
    most: {
      lead: c => join(c.m.coin === undefined && !c.m.worst && c.m.limit === undefined && c.m.moved === undefined && t('Every coin wears a price sticker: the day it last moved, and the price of that day.'), t('It’s {day}, and the price is {price}. At some prices many coins have their sticker, at others hardly any.', { day: day(c.T, at(c, DAY0)), price: usd(c.T.close(at(c, DAY0))) })),
      ask: () => t('Where under the price do the most stickers lie close together? Drag the line there.'),
      control: c => ({ do: 'price', lo: 20_000, hi: c.T.close(at(c, DAY0)) }), scene: c => see(c, '2024-03-01', DAY0, DAY0, [{ k: 'flag', day: at(c, DAY0), words: usd(c.T.close(at(c, DAY0))) }], { reach: [30_000] }),
      judge(a, c) {
        const w = { lo: about(WALL.lo), hi: about(WALL.hi) }, next = 'day', look = opened(c), shared = t('Between {lo} and {hi} lie a million coins, right under the price. A wall, people say.', w);
        if (a.kind !== 'price') return { tag: 'dk', next: 'bands', say: t('Then choose between two stretches.') };
        if (a.price >= 82_000) return { tag: 'right', next, look, say: join(t('Yes.'), shared) };
        const n = heap(c, DAY0, a.price), q = { p: usd(Math.round(a.price / 100) * 100), n: amount(n) }; return n >= 5e4 ? { tag: 'fewer there', next, look, say: join(t('Around {p} lie some {n} coins.', q), t('Far more lie higher up.'), shared) } : { tag: 'hardly any there', next, look, say: join(t('Around {p} there are hardly any.', q), t('Far more lie higher up.'), shared) };
      },
    },
    bands: {
      ask: c => t('Between {a} and {b} the price closed on {n} days, between {x} and {y} on {m}. Which of the two holds more coins?', { a: usd(TWO[0].lo), b: usd(TWO[0].hi), n: inside(c, TWO[0]), x: usd(TWO[1].lo), y: usd(TWO[1].hi), m: inside(c, TWO[1]) }),
      control: () => ({ do: 'keys', keys: TWO.map((q, i) => ({ key: String(i), words: `${usd(q.lo)} – ${usd(q.hi)}` })) }),
      scene: c => see(c, '2024-03-01', DAY0, DAY0, TWO.map((q): Mark => ({ k: 'band', lo: q.lo, hi: q.hi, tone: 'plain' }))),
      judge(a, c) {
        const [p, q] = TWO.map(s => c.T.between(at(c, DAY0), s.lo, s.hi)) as [number, number], w = { many: amount(q), few: amount(p), lo: about(WALL.lo), hi: about(WALL.hi) }, next = 'day', look = opened(c), tail = t('A million of them lie between {lo} and {hi}, right under the price. A wall, people say.', w);
        if (a.kind !== 'key') return { tag: 'dk', next, look, say: join(t('The upper one: {many} coins against {few}, on far fewer days.', w), tail) };
        return a.key === '1' ? { tag: 'the upper one', next, look, say: join(t('Yes: {many} coins against {few}, and on far fewer days.', w), tail) } : { tag: 'the lower one', next, look, say: join(t('You went by the days. But it’s the upper one: {many} coins against {few}.', w), tail) };
      },
    },
    day: {
      ask: () => t('On which day did most of these coins get their sticker? Pick it.'),
      control: c => ({ do: 'day', from: at(c, '2024-11-01'), to: at(c, DAY0) - 1 }), scene: c => opened(c),
      judge(a, c) {
        const all = makers(c), top = at(c, MADE), w = { made: day(c.T, top), n: share(c) }, next = 'crowd', look = opened(c, [{ k: 'bars', of: all, tone: 'accent', at: top, words: t('coins in the wall, by the day they moved') }]);
        if (a.kind !== 'day') return { tag: 'dk', next, look, say: t('{made}, a Saturday. That one day made {n} of 100 coins in the wall.', w) };
        if (Math.abs(a.day - top) <= 2) return { tag: 'right', next, look, say: t('Yes: {made}. That one Saturday made {n} of 100 coins in the wall.', w) };
        const p = c.T.close(a.day), q = { day: day(c.T, a.day), p: usd(p), k: amount(made(c, a.day)), lo: about(WALL.lo), hi: about(WALL.hi), ...w }, touched = inWall(c, a.day);
        if (!touched && !c.tries) return { tag: 'another price', next: 'day', say: t('On {day} the price was {p}. Its coins lie there, not here.', q) };
        if (!touched && c.tries < 2) return { tag: 'another price again', next: 'day', say: t('{day}: {p}, outside the wall as well. Look for a day on which the price ran through it, between {lo} and {hi}.', q) };
        if (!touched) return { tag: 'another price, a third time', next, look, say: t('{day}: {p}, outside it again. It was {made}, a Saturday: that one day made {n} of 100 coins in the wall.', q) };
        return made(c, a.day) >= 5000 ? { tag: 'the price was there', next, look, say: t('The price was there on {day}, but that day left only some {k} coins. One single Saturday made {n} of 100: {made}.', q) } : { tag: 'the price was there', next, look, say: t('The price was there on {day}, but that day left hardly any coins. One single Saturday made {n} of 100: {made}.', q) };
      },
    },
    crowd: {
      ask: () => t('More than 600,000 coins on one Saturday. How many people does that take?'),
      control: () => ({ do: 'keys', keys: [{ key: 'many', words: t('Very many') }, { key: 'few', words: t('Very few') }] }), scene: c => opened(c, [{ k: 'flag', day: at(c, MADE), words: short(c.T, at(c, MADE)) }]),
      judge(a, c) {
        if (a.kind !== 'key') return { tag: 'dk', next: 'traded', say: t('Look at the trading, then.') };
        if (a.key === 'many') return { tag: 'very many', next: 'traded', say: t('Suppose so. Then trading must have been heavy that day.') };
        return { tag: 'very few', next: 'fall', say: c.m.moved !== undefined ? join(t('One was enough, as in chapter 4.'), coinbase()) : join(t('One was enough.'), coinbase(), t('The stickers are new, the owner is the same.')) };
      },
    },
    traded: {
      ask: c => t('On the Friday before, ${friday} billion were traded on Binance. On that Saturday coins worth at least ${moved} billion got a new sticker. How many billions were traded on Binance that day?', { friday: bn(traded(c, at(c, MADE) - 1)), moved: Math.floor(c.T.leftOf(at(c, MADE), c.T.born(at(c, MADE))) * c.T.close(at(c, MADE)) / 1e9) }),
      control: () => ({ do: 'bar', min: 0, max: 60, says: n => t('${n} billion', { n }) }), scene: c => opened(c, [{ k: 'flag', day: at(c, MADE), words: short(c.T, at(c, MADE)) }]),
      judge(a, c) {
        const v = traded(c, at(c, MADE)), w = { n: bn(v) }, next = 'fall', truth = Math.round(v / 1e9), tail = join(t('That was no crowd.'), coinbase());
        if (a.kind !== 'count') return { tag: 'dk', next, truth, say: join(t('${n} billion: a quiet Saturday.', w), tail) };
        return a.n <= 3 ? { tag: 'little', next, truth, say: join(t('Yes, only ${n} billion.', w), tail) } : { tag: 'much', next, truth, say: join(t('Only ${n} billion: a quiet Saturday.', w), tail) };
      },
    },
    fall: {
      lead: c => t('Still, the wall is there. On {day} the price reaches it from above: {price}.', { day: near(c.T, at(c, TOUCH)), price: usd(c.T.close(at(c, TOUCH))) }),
      ask: () => t('Drag the line to the lowest close of the two weeks that follow.'),
      control: () => ({ do: 'price', lo: 40_000, hi: 90_000 }), scene: c => see(c, '2025-11-01', '2026-02-20', TOUCH, [wall()], { reach: [50_000] }),
      judge(a, c) {
        const i = at(c, TOUCH), low = c.T.lowest(i, i + 14); let out = i + 1; while (c.T.close(out) >= WALL.lo) out++;
        const w = { low: usd(c.T.close(low)), day: near(c.T, low), n: out - i, through: usd(c.T.close(out)) }, next = 'hold', guess: Mark[] = a.kind === 'price' ? [{ k: 'line', price: a.price, words: usd(a.price), tone: 'plain', dashed: true }] : [], look = see(c, '2025-11-01', '2026-02-20', '2026-02-14', [wall(), { k: 'flag', day: low, words: `${near(c.T, low)} · ${w.low}`, tone: 'accent' }, ...guess]);
        if (a.kind !== 'price') return { tag: 'dk', next, look, say: t('{n} days later the price was through, and on {day} it closed at {low}.', w) };
        if (a.price >= WALL.lo * 0.995) return { tag: 'it holds', next, look, say: t('You let it hold. {n} days later the price was through, at {through}, and on {day} it closed at {low}.', w) };
        if (a.price > 68_000) return { tag: 'not far enough', next, look, say: t('Through it, yes, and further: {low} on {day}.', w) };
        return a.price >= 56_000 ? { tag: 'about right', next, look, say: t('About there: {low} on {day}. The wall held for {n} days.', w) } : { tag: 'too low', next, look, say: t('Not that far: {low} on {day}. But the wall only held for {n} days.', w) };
      },
    },
    hold: {
      lead: () => t('One wall proves nothing, and this one was special. So take them all.'),
      ask: c => t('At the end of every quarter since 2012 there was a largest wall under the price. To {n} of them the price came back within a year. How many of 100 gave way?', { n: tested(c).came.length }),
      control: () => ({ do: 'bar', min: 0, max: 100, says: n => t('{n} of 100 gave way', { n }) }), scene: c => hung(c, false),
      judge(a, c) {
        const q = tested(c), w = { k: q.broke, all: q.came.length, n: q.n, held: q.came.length - q.broke }, next = 'any', shown = { next, look: hung(c, true), truth: q.n };
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: t('{k} of the {all}, that’s {n} of 100. Is that many? You’d need something to compare it with.', w) };
        if (a.n <= 40) return { tag: 'you trust them', ...shown, say: t('You trust them. {k} of the {all} gave way, that’s {n} of 100.', w) };
        if (a.n < q.n - 7) return { tag: 'too few', ...shown, say: t('More: {k} of the {all}, that’s {n} of 100.', w) };
        return a.n <= q.n + 7 ? { tag: 'about right', ...shown, say: t('About that: {k} of the {all}, {n} of 100.', w) } : { tag: 'too many', ...shown, say: t('Not quite so many: {k} of the {all}, {n} of 100. {held} held.', w) };
      },
    },
    any: {
      ask: () => t('Now any price at all, just as far under the market, wall or no wall. The price comes back to it. How many of 100 give way?'),
      control: c => ({ do: 'bar', min: 0, max: 100, says: n => t('{n} of 100 give way', { n }), marks: [{ at: tested(c).n, words: t('walls') }] }), scene: c => hung(c, true),
      judge(a, c) {
        const n = tested(c).any, w = { n }, next = 'left', shown = { next, look: hung(c, true), truth: n };
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: t('{n} as well. With a wall or without, it made no difference.', w) };
        if (a.n > n + 5) return { tag: 'more without a wall', ...shown, say: t('You’d expect a price without a wall to give way more often. It’s {n}, the same. The walls made no difference.', w) };
        return a.n >= n - 5 ? { tag: 'the same', ...shown, say: t('Yes, {n}. The same with a wall and without. The walls made no difference.', w) } : { tag: 'fewer without a wall', ...shown, say: t('More: {n}, the same as for the walls. They made no difference.', w) };
      },
    },
    left: {
      ask: c => t('And do walls last? {n} coins got stickers between {lo} and {hi} in February and March 2021. How many of 100 were still there on {day}?', { n: (Math.round(remain(c).then / 1e4) * 1e4).toLocaleString('en-US'), lo: usd(OLD.lo), hi: usd(OLD.hi), day: day(c.T, c.T.x) }),
      control: () => ({ do: 'coins', of: still }), scene: melt,
      judge(a, c) {
        const n = remain(c).share, w = { n }, shown = { truth: n, look: melt(c) }, tail = t('The others have moved since, and now have another sticker.');
        if (a.kind !== 'count') return { tag: 'dk', next: 'month', ...shown, say: join(t('{n}.', w), tail) };
        if (a.n <= n + 5) return { tag: 'about right', next: 'yours', ...shown, say: join(t('{n}.', w), tail, t('A wall thins out while you wait for the price to come back.')) };
        return a.n >= 40 ? { tag: 'far too many', next: 'month', ...shown, say: join(t('Far fewer: {n}.', w), tail) } : { tag: 'too many', next: 'month', ...shown, say: join(t('Fewer: {n}.', w), tail) };
      },
    },
    month: {
      ask: () => t('How fast does that go? Of 100 coins that moved within the last month, how many move again within the next?'),
      control: () => ({ do: 'coins', of: { says: n => t('{n} of 100 move again', { n }), is: n => t('{n} moved again', { n }) } }), scene: melt,
      judge(a, c) {
        const { young, old } = c.T.again(), n = Math.round(young), w = { n }, next = 'yours', shown = { next, truth: n, look: melt(c) }, tail = old < 1 ? t('Of coins that have lain still for five years not even 1 of 100 does. The newest walls melt fastest.') : '';
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: join(t('About every second one: {n}.', w), tail) };
        if (Math.abs(a.n - n) <= 14) return { tag: 'about right', ...shown, say: join(t('{n}, about every second one.', w), tail) };
        return a.n < n ? { tag: 'too few', ...shown, say: join(t('More: {n}, about every second one.', w), tail) } : { tag: 'too many', ...shown, say: join(t('Not quite so many: {n}.', w), tail) };
      },
    },
    yours: {
      lead: c => { const f = followed(c); return c.m.coin === undefined ? t('Take a day everybody remembers: {day}, a high.', { day: day(c.T, f.day) }) : f.own ? t('Your coin from chapter 1 is from {day}.', { day: day(c.T, f.day) }) : t('Your coin from chapter 1 is from {day}. For so young a day the table doesn’t know yet what became of its coins, so take {other}, a high.', { day: day(c.T, c.m.coin), other: day(c.T, f.day) }); },
      ask: c => { const f = followed(c); return t('At the end of that month {n} coins had last moved on that day. How many of 100 were still there on {day}?', { n: (f.then >= 1000 ? Math.round(f.then / 1000) * 1000 : Math.round(f.then / 100) * 100).toLocaleString('en-US'), day: day(c.T, c.T.x) }); },
      control: () => ({ do: 'coins', of: still }), scene: c => { const f = followed(c); return { from: Math.min(f.day - 200, c.T.x - 500), to: c.T.x, cut: c.T.x, marks: [{ k: 'coin', day: f.day, loss: c.T.close(f.day) > c.T.now, words: `${short(c.T, f.day)} · ${usd(c.T.close(f.day))}` }] }; },
      judge(a, c) {
        const f = followed(c), w = { n: f.n }, next = 'words', shown = { next, truth: f.n, look: this.scene(c) };
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: !f.n ? t('Not even 1. If yours has really lain still, it’s a rare one.') : f.own ? t('{n}. If yours has really lain still, that’s where it belongs.', w) : t('{n}. The others have moved on.', w) };
        if (Math.abs(a.n - f.n) <= 6) return { tag: 'about right', ...shown, say: f.n ? t('{n}. You’ve got a feeling for it by now.', w) : t('Hardly any, that’s right: not even 1. You’ve got a feeling for it by now.') };
        return a.n > f.n ? { tag: 'too many', ...shown, say: !f.n ? t('Not even 1. A real coin from your day has most likely got another sticker by now.') : f.own && f.n < 40 ? t('Only {n}. A real coin from your day has most likely got another sticker by now.', w) : f.n <= 10 ? t('Only {n}. Nearly all of that day’s coins have moved on.', w) : t('Only {n}. The others have moved on.', w) } : { tag: 'too few', ...shown, say: f.n >= 40 ? t('More than that: {n}. Some days’ coins hardly move again; often a single owner is behind them.', w) : t('More than that: {n}. The others have moved on.', w) };
      },
    },
    words: {
      ask: () => t('Back to the sentence. Tap the words that go too far.'),
      control: c => { const q = tested(c); return { do: 'words', parts: [
        { text: t('So many') }, { id: 'people', text: t('people'), far: 'yes', say: t('A coin is not a person. {n} of 100 coins in that wall came from one Saturday, on which one exchange moved its own.', { n: share(c) }) },
        { id: 'bought', text: t('bought'), far: 'yes', say: t('The chain shows that they moved. Whether anybody bought, it doesn’t say.') },
        { id: 'here', text: t('here.'), far: 'no', say: t('That part stands: a million coins between {lo} and {hi}.', { lo: about(WALL.lo), hi: about(WALL.hi) }) }, { text: t('This price') },
        { id: 'hold', text: t('will hold.'), far: 'yes', say: t('{k} of {all} gave way, as often as any other price.', { k: q.broke, all: q.came.length }) },
      ] }; },
      scene: c => opened(c), judge: (): Verdict => ({ tag: 'done', next: END, say: '' }),
    },
  },
  end: c => t('The wall at $84,000 held for two days, and by {day} the price was {f} % under it.', { day: day(c.T, c.T.x), f: pct(1 - c.T.now / WALL.lo) }),
  own: () => t('Many coins last moved here. Who moved them the chain doesn’t say, and the price has passed such walls as often as any other price.'),
  names: () => t('Elsewhere the coins by the price of their last move are called “cost basis distribution”, or URPD.'),
  on: () => t('One count, one wall: each of them alone says little. But when 28 signals say the same thing on the same day?'),
};
function inside(c: Ctx, q: { lo: number; hi: number }): number { let n = 0; for (let i = 0; i <= at(c, DAY0); i++) if (c.T.close(i) >= q.lo && c.T.close(i) <= q.hi) n++; return n; }
