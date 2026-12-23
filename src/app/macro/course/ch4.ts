import { t } from '../../i18n.ts';
import { bn, change, day, hundred, join, near, pct, short, usd } from './say.ts';
import { END, type Chapter, type Ctx, type Mark, type Scene, type Verdict } from './types.ts';

/** 4 · "Fewer coins at a loss: people are recovering." The count falls when a coin moves, not when a loss is healed; and a coin may move without anybody letting go. */
const at = (c: Ctx, iso: string): number => c.T.at(iso);
const see = (c: Ctx, a: string, b: string, cut: string, marks: readonly Mark[], more: Partial<Scene> = {}): Scene => ({ from: at(c, a), to: at(c, b), cut: at(c, cut), marks, ...more });
const P = '2014-09-17', Q = '2015-12-11', TOP = '2013-12-04', R = '2024-11-19', S = '2025-11-17', D0 = '2026-12-06', D1 = '2026-12-20', MOST = '2026-12-17';
const price = (c: Ctx, iso: string): string => usd(c.T.close(at(c, iso)));
const level = (c: Ctx, iso: string): Mark => ({ k: 'line', price: c.T.close(at(c, iso)), words: price(c, iso) });
const flag = (c: Ctx, iso: string, count = true): Mark => ({ k: 'flag', day: at(c, iso), words: count ? t('{day}: {n} of 100', { day: short(c.T, at(c, iso)), n: c.T.seen[at(c, iso)]! }) : short(c.T, at(c, iso)) });
/** The two days with one price, and the days between. */
const pair = (c: Ctx, marks: readonly Mark[] = [], both = true): Scene => see(c, '2013-09-15', '2015-12-31', Q, [level(c, P), flag(c, P), flag(c, Q, both), ...marks]);
const sticker = (c: Ctx, i: number, now: number): Mark => ({ k: 'coin', day: i, loss: c.T.close(i) > now, words: `${short(c.T, i)} · ${usd(c.T.close(i))}` });
const counts = (c: Ctx): { a: number; b: number } => ({ a: c.T.seen[at(c, P)]!, b: c.T.seen[at(c, Q)]! });
const taken = (c: Ctx, from: string, to: string): number => { let sum = 0; for (let i = at(c, from) + 1; i <= at(c, to); i++) sum += c.T.taken(i); return sum; };
const mirror = (c: Ctx, marks: readonly Mark[] = [], both = false): Scene => see(c, '2024-09-01', '2025-12-15', S, [level(c, R), flag(c, R), flag(c, S, both), ...marks]);
const above = (c: Ctx): number => Math.round(100 * c.T.over(at(c, R) + 1, at(c, S) - 1, c.T.close(at(c, R))) / (at(c, S) - at(c, R) - 1));
const losses = (c: Ctx): Mark => ({ k: 'bars', tone: 'loss', words: t('losses taken each day'), at: at(c, MOST), of: Array.from({ length: at(c, D1) - at(c, D0) + 1 }, (_, i) => [at(c, D0) + i, c.T.taken(at(c, D0) + i)] as const) });
const december = (c: Ctx, marks: readonly Mark[] = []): Scene => see(c, '2026-11-20', '2026-12-21', D1, [{ k: 'flag', day: at(c, D0), words: `${near(c.T, at(c, D0))} · ${price(c, D0)}` }, { k: 'flag', day: at(c, D1), words: `${near(c.T, at(c, D1))} · ${price(c, D1)}` }, ...marks]);
/** 650,000: how many fewer were at a loss, in round tens of thousands. */
const fewer = (c: Ctx): string => (Math.round((c.T.lost(at(c, D0)) - c.T.lost(at(c, D1))) / 1e4) * 1e4).toLocaleString('en-US');
/** What is known of those weeks, whichever way somebody comes to it. */
const known = (): string => t('This is known about these weeks: Coinbase had said it would move more of its coins to new wallets from the 16th on, and Upbit moved its own on the 10th.');

export const CHAPTER4: Chapter = {
  n: 4, belief: () => t('Fewer coins at a loss: people are recovering.'), first: 'same',
  questions: {
    same: {
      lead: c => join(c.m.coin === undefined && !c.m.worst && c.m.limit === undefined && t('Every coin wears a price sticker: the day it last moved, and the price of that day. If the sticker shows more than the price now, the coin is at a loss.'), t('{day}: a coin costs {price}, and {n} of 100 coins are at a loss.', { day: day(c.T, at(c, P)), price: price(c, P), n: counts(c).a })),
      ask: c => t('Fifteen months later, on {day}, the price is the same again, {price}. How many of 100 are at a loss now?', { day: day(c.T, at(c, Q)), price: price(c, Q) }),
      control: c => ({ do: 'coins', mark: { at: counts(c).a, words: short(c.T, at(c, P)) } }), scene: c => pair(c, [], false),
      judge(a, c) {
        const { a: before, b: n } = counts(c), look = pair(c), w = { n, before }; if (a.kind !== 'count') return { tag: 'dk', next: 'still', say: t('Then take a single coin.') };
        const q = { ...w, g: a.n }; if (a.n === n) return { tag: 'exact', next: 'helped', truth: n, look, say: t('{n}, exactly. And why?', q) };
        if (a.n < before - 5) return { tag: 'fewer', next: 'helped', truth: n, look, say: t('Fewer, yes: {n}. And why?', q) };
        return a.n <= before + 5 ? { tag: 'the same', next: 'move', truth: n, look, say: t('You said {g}: the same price, the same count. That’s how it would be if no coin had moved. It’s {n}.', q) } : { tag: 'more', next: 'still', truth: n, look, say: t('You said {g}. More, because they’ve waited so long? It’s {n}.', q) };
      },
    },
    helped: {
      ask: c => t('Perhaps the price was higher in between and let them out. Pick a day between the two on which it closed above {price}.', { price: price(c, Q) }),
      control: c => ({ do: 'day', from: at(c, P) + 1, to: at(c, Q) - 1, none: true }), scene: c => pair(c),
      judge(a, c) {
        const none = t('There is none: on none of the {n} days in between did it close higher. So it can’t be the price that made the count fall.', { n: at(c, Q) - at(c, P) - 1 });
        if (a.kind === 'day' && !c.tries) return { tag: 'a day', next: 'helped', say: t('{day}: {price}. Lower.', { day: day(c.T, a.day), price: usd(c.T.close(a.day)) }) };
        return { tag: a.kind === 'none' ? 'there-is-none' : a.kind === 'day' ? 'a-second-one' : 'dk', next: 'move', say: a.kind === 'day' ? join(t('{day}: {price}. Lower again.', { day: day(c.T, a.day), price: usd(c.T.close(a.day)) }), none) : none };
      },
    },
    still: {
      ask: c => t('Take one coin. It moved on {top}, at {high}. On {a} it’s at a loss. And on {b}, at the same price, if it has lain still?', { top: day(c.T, at(c, TOP)), high: price(c, TOP), a: day(c.T, at(c, P)), b: day(c.T, at(c, Q)) }),
      control: () => ({ do: 'keys', keys: [{ key: 'still', words: t('Still at a loss') }, { key: 'no', words: t('No longer') }] }), scene: c => pair(c, [sticker(c, at(c, TOP), c.T.close(at(c, Q)))], c.tries > 0),
      judge(a, c) {
        const w = { ...counts(c), high: price(c, TOP), now: price(c, Q) }, next = 'move';
        if (a.kind !== 'key') return { tag: 'dk', next, say: t('Sticker {high}, and a coin costs {now}: at a loss as before, by just as much. And yet the count went from {a} to {b}.', w) };
        return a.key === 'still' ? { tag: 'still', next, say: t('Still, and by just as much. Waiting changes nothing about a sticker. And yet the count went from {a} to {b}.', w) } : { tag: 'no longer', next, say: t('Its sticker still says {high}, and a coin costs {now}. Nothing has changed for it. And yet the count went from {a} to {b}.', w) };
      },
    },
    move: {
      ask: c => t('Make it happen. Here’s a coin from {top}, {high}. Get it out of the count by {b} without touching the price: pick the day on which it moves.', { top: day(c.T, at(c, TOP)), high: price(c, TOP), b: day(c.T, at(c, Q)) }),
      control: c => ({ do: 'day', from: at(c, TOP) + 1, to: at(c, Q) }), scene: c => pair(c, [sticker(c, at(c, TOP), c.T.close(at(c, Q)))]),
      judge(a, c) {
        const goal = c.T.close(at(c, Q)), dk = at(c, '2015-01-14'), to = a.kind === 'day' ? a.day : dk, p = c.T.close(to), w = { day: day(c.T, to), p: usd(p), b: day(c.T, at(c, Q)), now: usd(goal) }, look = pair(c, [sticker(c, to, goal)]);
        if (a.kind !== 'day') return { tag: 'dk', next: 'gone', look, keep: { moved: dk }, say: t('Only a move gives it a new sticker. Say it moves on {day}, at {p}. On {b} it counts as a coin in profit.', w) };
        if (p < goal && to > at(c, P)) return { tag: 'lower', next: 'gone', look, keep: { moved: to }, say: t('It moves on {day} and gets a new sticker: {p}. On {b} it counts as a coin in profit.', w) };
        if (c.tries >= 2) { const d = { ...w, day: day(c.T, dk), p: usd(c.T.close(dk)) }; return { tag: 'a third time', next: 'gone', look: pair(c, [sticker(c, dk, goal)]), keep: { moved: dk }, say: t('Not that one either. Say it moves on {day}, at {p}. On {b} it counts as a coin in profit.', d) }; }
        if (p < goal) return { tag: 'lower, but too early', next: 'move', say: t('{day}: {p}, low enough. But then the coin was in profit on {a} already, and the count has fallen since. Pick a day after {a}.', { ...w, a: day(c.T, at(c, P)) }) };
        return { tag: 'higher', next: 'move', say: t('It moves on {day} and gets a new sticker: {p}. That isn’t under {now}, so it doesn’t count as a coin in profit. Look for a lower day.', w) };
      },
    },
    gone: {
      ask: c => t('Out of the count. And the {loss} between {high} and {p}: where are they?', { loss: usd(Math.round(c.T.close(at(c, TOP))) - Math.round(c.T.close(movedOn(c)))), high: price(c, TOP), p: usd(c.T.close(movedOn(c))) }),
      control: () => ({ do: 'keys', keys: [{ key: 'gone', words: t('Gone') }, { key: 'before', words: t('With the one who let go') }, { key: 'after', words: t('With the one who has it now') }] }),
      scene: c => pair(c, [sticker(c, movedOn(c), c.T.close(at(c, Q))), { k: 'drop', day: movedOn(c), from: c.T.close(at(c, TOP)), to: c.T.close(movedOn(c)), words: `−${pct(1 - c.T.close(movedOn(c)) / c.T.close(at(c, TOP)))} %`, tone: 'loss' }]),
      judge(a, c) {
        const w = { high: price(c, TOP), p: usd(c.T.close(movedOn(c))) }, next = 'mirror', shared = t('Between the two days losses of ${sum} billion were taken like this, and {n} of 100 coins got a new sticker.', { sum: bn(taken(c, P, Q)), n: Math.round(100 * c.T.moved(at(c, P) + 1, at(c, Q), at(c, Q))) });
        if (a.kind !== 'key') return { tag: 'dk', next, say: join(t('Follow the money: in at {high}, out at {p}. The loss stayed with the one who let go. The count sees only the coin.', w), shared) };
        if (a.key === 'gone') return { tag: 'gone', next, say: join(t('The count has forgotten them, so it looks like that. But someone let go at {p} of what had come in at {high}. The loss was taken, not healed.', w), shared) };
        return a.key === 'before' ? { tag: 'the one who let go', next, say: join(t('Yes, for good. The coin starts afresh with its new sticker, and the count sees only the coin.'), shared) } : { tag: 'the one who has it now', next, say: join(t('Whoever has it now starts at {p} and has lost nothing. The loss stayed with the one who let go.', w), shared) };
      },
    },
    mirror: {
      ask: c => t('Now the other way. {day}: {price}, and {n} of 100 at a loss. A year later the price is the same again. How many are at a loss now?', { day: day(c.T, at(c, R)), price: price(c, R), n: c.T.seen[at(c, R)]! }),
      control: c => ({ do: 'coins', mark: { at: c.T.seen[at(c, R)]!, words: short(c.T, at(c, R)) } }), scene: c => mirror(c),
      judge(a, c) {
        const n = c.T.seen[at(c, S)]!, before = c.T.seen[at(c, R)]!, w = { n, before }, look = mirror(c, [{ k: 'paint', tone: i => i > at(c, R) && i < at(c, S) ? c.T.close(i) > c.T.close(at(c, R)) ? 'loss' : null : null }], true), next = 'december';
        if (a.kind !== 'count') return { tag: 'dk', next: 'stick', say: t('Then look at the days in between first.') };
        if (a.n <= 5) return { tag: 'as few', next: 'stick', say: t('As few as before? Then no coin can have moved at a higher price in between.') };
        if (a.n <= 20) return { tag: 'too few', next, truth: n, look, say: t('More, that’s right, and by far: {n}. In that year the price was mostly higher, and every coin that moved then got a higher sticker.', w) };
        return a.n <= 50 ? { tag: 'about right', next, truth: n, look, say: t('{n}. You’ve turned it round: the price was mostly higher in between, and every coin that moved then got a higher sticker.', w) } : { tag: 'too many', next, truth: n, look, say: t('Not quite so many: {n}. The price was mostly higher in between, but most coins didn’t move.', w) };
      },
    },
    stick: {
      ask: c => t('On how many of 100 days in between did the price close above {price}?', { price: price(c, R) }),
      control: () => ({ do: 'bar', min: 0, max: 100, says: n => t('{n} of 100 days', { n }) }), scene: c => mirror(c),
      judge(a, c) {
        const n = above(c), w = { n, a: c.T.seen[at(c, R)]!, b: c.T.seen[at(c, S)]! }, look = mirror(c, [{ k: 'paint', tone: i => i > at(c, R) && i < at(c, S) ? c.T.close(i) > c.T.close(at(c, R)) ? 'loss' : null : null }], true), next = 'december', tail = t('Whatever moved on one of them got a higher sticker. That’s how {a} of 100 became {b} at the same price.', w);
        if (a.kind !== 'count') return { tag: 'dk', next, truth: n, look, say: join(t('On {n}.', w), tail) };
        return a.n >= 60 ? { tag: 'most of them', next, truth: n, look, say: join(t('On {n}, most of them.', w), tail) } : { tag: 'too few', next, truth: n, look, say: join(t('On more than that: {n}.', w), tail) };
      },
    },
    december: {
      lead: c => t('So at the same price the count falls when losses are taken. Test it on the two weeks after {day}.', { day: day(c.T, c.T.x) }),
      ask: c => t('{a}: {pa}. {b}: {pb}, and {n} fewer coins at a loss. On which day in between were the most losses taken? Pick it.', { a: near(c.T, at(c, D0)), pa: price(c, D0), b: near(c.T, at(c, D1)), pb: price(c, D1), n: fewer(c) }),
      control: c => ({ do: 'day', from: at(c, D0), to: at(c, D1) }), scene: c => december(c),
      judge(a, c) {
        const most = at(c, MOST), rise = pct(c.T.close(most) / c.T.close(most - 1) - 1), w = { most: near(c.T, most), sum: bn(c.T.taken(most)), rise }, look = december(c, [losses(c)]), next = 'what';
        if (a.kind !== 'day') return { tag: 'dk', next, look, say: t('It was {most}: ${sum} billion, more than on any day before. And the price rose {rise} % that day.', w) };
        if (a.day === most) return { tag: 'right', next, look, say: t('Yes, {most}: ${sum} billion, more than on any day before. And on that day the price rose {rise} %.', w) };
        const move = c.T.close(a.day) / c.T.close(a.day - 1) - 1, q = { ...w, day: near(c.T, a.day), x: change(move), y: bn(c.T.taken(a.day)) };
        return move < -0.01 ? { tag: 'a day of falling prices', next, look, say: t('You looked for a day of fear: {day}, {x}, ${y} billion. The most came on {most}: ${sum} billion, more than on any day before. And the price rose {rise} %.', q) } : { tag: 'another day', next, look, say: t('{day}: ${y} billion. The most came on {most}: ${sum} billion, more than on any day before. And the price rose {rise} %.', q) };
      },
    },
    what: {
      ask: () => t('The largest losses up to then, on a quiet day. What could that be?'),
      control: () => ({ do: 'keys', keys: [{ key: 'up', words: t('People gave up') }, { key: 'own', words: t('Somebody moved their own coins') }] }), scene: c => december(c, [losses(c)]),
      judge(a) {
        if (a.kind !== 'key') return { tag: 'dk', next: 'then', say: t('Try the first thing that comes to mind: people gave up. Then an enormous number of coins changed hands.') };
        return a.key === 'up' ? { tag: 'people gave up', next: 'then', say: t('Suppose so. Then on that day an enormous number of coins changed hands.') } : { tag: 'their own coins', next: 'apart', say: join(t('That fits.'), known()) };
      },
    },
    then: {
      ask: () => t('What should the price have done on such a day?'),
      control: () => ({ do: 'keys', keys: [{ key: 'fall', words: t('Fallen hard') }, { key: 'still', words: t('Hardly moved') }] }), scene: c => december(c, [losses(c)]),
      judge(a, c) {
        const most = at(c, MOST), w = { rise: pct(c.T.close(most) / c.T.close(most - 1) - 1) }, next = 'apart';
        if (a.kind !== 'key') return { tag: 'dk', next, say: join(t('It rose {rise} %.', w), known()) };
        return a.key === 'fall' ? { tag: 'fallen', next, say: join(t('But it rose {rise} %.', w), known()) } : { tag: 'hardly moved', next, say: join(t('It rose {rise} %, so the price alone doesn’t rule it out.', w), known()) };
      },
    },
    apart: {
      lead: () => t('Each of those coins got a new sticker, and the chain booked a loss, though nobody had let go of anything.'),
      ask: c => t('{n} fewer coins at a loss in those two weeks. Of 100 of them, how many belonged to somebody who really gave up?', { n: fewer(c) }),
      control: () => ({ do: 'coins', of: { says: n => t('{n} of 100 gave up', { n }), is: n => t('{n} gave up', { n }) } }), scene: c => december(c, [losses(c)]),
      judge(a, c) {
        const next = 'words'; if (a.kind === 'count') return { tag: 'a number', next, say: t('You can’t know, and neither can this page. The chain shows that a coin moved, not why. This time “I don’t know” was the right answer.') };
        return c.m.dk > 2 ? { tag: 'dk, as so often', next, say: t('And this time it’s the right answer. The chain shows that a coin moved, not why. Whoever gives you a number here has made it up.') } : { tag: 'dk', next, say: t('That’s the right answer. The chain shows that a coin moved, not why. Whoever gives you a number here has made it up.') };
      },
    },
    words: {
      ask: () => t('Back to the sentence. Tap the words that go too far.'),
      control: c => ({ do: 'words', parts: [
        { id: 'fewer', text: t('Fewer coins'), far: 'no', say: t('That part can be counted, and it stands.') }, { text: t('at a loss:') },
        { id: 'people', text: t('people'), far: 'yes', say: t('The count sees coins, not people. Whoever let go of one at a loss keeps that loss for good, and the count has forgotten them.') },
        { id: 'recovering', text: t('are recovering.'), far: 'yes', say: t('Only a higher price makes a loss on paper smaller. From {a} to {b}, at the same price, coins left the count because they moved.', { a: counts(c).a, b: counts(c).b }) },
      ] }),
      scene: c => pair(c), judge: (): Verdict => ({ tag: 'done', next: END, say: '' }),
    },
  },
  end: c => c.m.moved === undefined ? '' : t('You got a coin out of the count yourself: at {p}, with {left} left of every $100.', { p: usd(c.T.close(movedOn(c))), left: hundred(c.T.close(at(c, TOP)), c.T.close(movedOn(c))) }),
  own: () => t('Fewer coins at a loss at the same price: coins have moved and got lower stickers. Why they moved, the chain doesn’t say.'),
  names: () => t('Elsewhere the losses taken on a day are called “realized loss”, those still on paper “unrealized loss”.'),
  on: () => t('So a sticker is only as good as a coin’s last move. And yet, where many stickers lie close together, people say: here the price will hold.'),
};
function movedOn(c: Ctx): number { return c.m.moved ?? c.T.at('2015-01-14'); }
