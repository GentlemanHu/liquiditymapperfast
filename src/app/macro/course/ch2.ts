import { t } from '../../i18n.ts';
import { about, bn, brief, day, join, lowDay, lowMonth, mn, month, pct, short, usd } from './say.ts';
import { LOW_IDS, type Low } from './truth.ts';
import { END, type Chapter, type Ctx, type Mark, type Measure, type Pick, type Scene, type Verdict } from './types.ts';

/** 2 · "More coins at a loss than ever. The worst crash ever." What the count sees and what it doesn't; what "worst" is measured by. */
export const HISTORY = '2011-01-01';
export const rings = (c: Ctx, words: (id: Low) => string = id => brief(c.T, lowDay(c.T, id))): Pick[] => LOW_IDS.map(id => ({ id, day: lowDay(c.T, id), words: words(id) }));
const all = (c: Ctx, marks: readonly Mark[] = [], more: Partial<Scene> = {}): Scene => ({ from: c.T.at(HISTORY), to: c.T.x, cut: c.T.x, marks, ...more });
const see = (c: Ctx, a: string, b: string | number, marks: readonly Mark[], more: Partial<Scene> = {}): Scene => ({ from: c.T.at(a), to: typeof b === 'string' ? c.T.at(b) : b, cut: c.T.x, marks, ...more });
const now = (c: Ctx): Mark => ({ k: 'line', price: c.T.now, words: `${short(c.T, c.T.x)} · ${usd(c.T.now)}` });
const coin = (c: Ctx, i: number): Mark => ({ k: 'coin', day: i, loss: c.T.close(i) > c.T.now, words: `${short(c.T, i)} · ${usd(c.T.close(i))}` });
/** What a coin has lost, of a hundred dollars. */
const lost = (c: Ctx, price: number): number => 100 * (1 - c.T.now / price);
/** The price on the person's own coin; 0 where there is none, or where its loss would read as $0 of every $100. */
const yours = (c: Ctx): number => { const p = c.m.coin === undefined ? 0 : c.T.close(c.m.coin); return p > c.T.now && lost(c, p) < 0.5 ? 0 : p; };
const valued = (c: Ctx, by: Measure, id: Low): number => { const i = lowDay(c.T, id); return by === 'number' ? c.T.lost(i) : by === 'sticker' ? c.T.underSticker(i) : c.T.under(i); };
const first = (c: Ctx, by: Measure): Low => LOW_IDS.reduce((a, b) => valued(c, by, b) > valued(c, by, a) ? b : a);
const place = (c: Ctx, by: Measure, id: Low): number => 1 + LOW_IDS.filter(q => valued(c, by, q) > valued(c, by, id)).length;
const said = (c: Ctx, by: Measure, id: Low): string => by === 'number' ? t('{n} million coins', { n: mn(valued(c, by, id)) }) : by === 'sticker' ? t('{n} % under the average sticker', { n: pct(valued(c, by, id)) }) : t('{n} % under the high', { n: pct(valued(c, by, id)) });
/** From the price up to the average sticker of its time, at each of the six. */
const bars = (c: Ctx, named = true): Mark[] => LOW_IDS.map(id => { const i = lowDay(c.T, id); return { k: 'drop', day: i, from: c.T.sticker(i), to: c.T.close(i), ...(named ? { words: `${pct(c.T.underSticker(i))} %` } : {}), tone: 'loss' }; });
const A = ['2026-01-28', '2026-01-29'] as const, B = ['2026-01-29', '2026-02-05'] as const;
const january = (c: Ctx): Scene => see(c, '2026-01-10', '2026-02-10', [{ k: 'days', from: c.T.at(A[1]), to: c.T.at(A[1]), words: 'A', tone: 'accent' }, { k: 'days', from: c.T.at(B[0]) + 1, to: c.T.at(B[1]), words: 'B', tone: 'plain' }], { cut: c.T.at('2026-02-10') });
const counts = (c: Ctx): { n0: number; n1: number; n2: number } => ({ n0: c.T.seen[c.T.at(A[0])]!, n1: c.T.seen[c.T.at(A[1])]!, n2: c.T.seen[c.T.at(B[1])]! });
const PASSED = 88_000;
const stickers = (c: Ctx): Scene => see(c, '2019-01-01', c.T.x, [now(c)], { reach: [6000, 130_000] });
/** The gap between the price and the average sticker, once that is known. */
const gap = (c: Ctx, more: readonly Mark[] = []): Scene => { const s = c.T.sticker(c.T.x); return see(c, '2021-01-01', c.T.x, [now(c), ...more, { k: 'line', price: s, tone: 'accent', words: t('average sticker {price}', { price: about(s) }) }, { k: 'drop', day: c.T.x, from: s, to: c.T.now, words: `${pct(c.T.underSticker(c.T.x))} %`, tone: 'loss' }]); };
const under = (c: Ctx): string => pct(c.T.underSticker(c.T.x));

export const CHAPTER2: Chapter = {
  n: 2, belief: () => t('More coins at a loss than ever. The worst crash ever.'), first: 'worst',
  questions: {
    worst: {
      lead: c => join(c.m.coin === undefined && t('Every coin wears a price sticker: the day it last moved, and the price of that day. If the sticker shows more than the price now, the coin is at a loss.'), t('{n} million coins were at a loss on {day}, more than at any low before.', { n: mn(c.T.lost(c.T.x)), day: day(c.T, c.T.x) })),
      ask: () => t('Here are the lowest days of six great falls. Pick the one you’d call the worst.'),
      control: c => ({ do: 'pick', of: rings(c) }), scene: c => all(c),
      judge(a, c) {
        const coins = mn(c.T.coins(c.T.x)); if (a.kind !== 'key') return { tag: 'dk', next: 'share15', say: t('Then take the sentence at its word: most coins at a loss, so December 2026 is the worst. Only there were never so many coins either: {coins} million.', { coins }) };
        const id = a.key as Low, i = lowDay(c.T, id), w = { month: lowMonth(c.T, id), lost: mn(c.T.lost(i)), fewer: mn(c.T.lost(c.T.x) - c.T.lost(i)), fall: pct(c.T.under(i)), crash: pct(c.T.close(i) / c.T.close(i - 1) - 1) }, keep = { worst: id };
        if (id === '2026') return { tag: id, next: 'share15', keep, say: t('By the number of coins, yes. But there were never so many coins either: {coins} million.', { coins }) };
        const say = id === '2011' ? t('{month}, {fall} % under the high. Only {lost} million coins were at a loss then, a third of December 2026. So you didn’t go by the count.', w)
          : id === '2020' ? t('{month}: {crash} % lost in one day. But {lost} million coins were at a loss, {fewer} million fewer than in December 2026. So you didn’t go by the count.', w)
          : t('{month}. {lost} million coins were at a loss, {fewer} million fewer than in December 2026. So you didn’t go by the count.', w);
        return { tag: id, next: 'two', keep, say };
      },
    },
    share15: {
      ask: c => t('In January 2015 there were {coins} million coins. How many of 100 were at a loss then?', { coins: mn(c.T.coins(lowDay(c.T, '2015'))) }),
      control: c => ({ do: 'coins', mark: { at: c.T.seen[c.T.x]!, words: month(c.T, c.T.x) } }),
      scene: c => see(c, '2013-01-01', lowDay(c.T, '2015'), [{ k: 'flag', day: lowDay(c.T, '2015'), words: short(c.T, lowDay(c.T, '2015')) }], { cut: lowDay(c.T, '2015') }),
      judge(a, c) {
        const n = c.T.seen[lowDay(c.T, '2015')]!, m = c.T.seen[c.T.x]!, w = { n, m }, shown = { next: 'two', truth: n, look: this.scene(c) };
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: t('{n}, and in December 2026 {m}. By this count you can’t tell the two apart. Something else has to decide.', w) };
        if (a.n < n - 5) return { tag: 'fewer', ...shown, say: t('{n}. You expected fewer because there were fewer coins? As a share that makes no difference: {n} then, {m} in December 2026. Something else has to decide.', w) };
        return a.n > n + 5 ? { tag: 'more', ...shown, say: t('{n}. So by this count 2015 wasn’t worse either: {n} then, {m} in December 2026. Something else has to decide.', w) } : { tag: 'about right', ...shown, say: t('{n}, and in December 2026 {m}. As a share the two are the same to within one coin. Something else has to decide.', w) };
      },
    },
    two: {
      ask: c => {
        const p = yours(c), gone = Math.round(lost(c, p));
        if (p <= c.T.now) return t('Pick a day whose coin is at a loss on {day}, but by less than $10 of every $100.', { day: day(c.T, c.T.x) });
        return gone > 50 ? t('Your coin has lost ${gone} of every $100. Pick a day whose coin is at a loss too, but by less than $10 of every $100.', { gone }) : t('Your coin has lost ${gone} of every $100. Pick a day whose coin has lost more than $50 of every $100.', { gone });
      },
      control: c => ({ do: 'day', from: c.T.at('2021-01-01'), to: c.T.x - 1 }),
      scene: c => { const p = yours(c), big = p > c.T.now && lost(c, p) <= 50.5; return see(c, '2021-01-01', c.T.x, [now(c), ...(p > c.T.now ? [coin(c, c.m.coin!)] : []), ...(c.tries ? [{ k: 'band', tone: 'accent', lo: big ? c.T.now * 2 : c.T.now, hi: big ? 130_000 : c.T.now / 0.9 } as Mark] : [])]); },
      judge(a, c) {
        const p = yours(c), own = p > c.T.now, big = own && Math.round(lost(c, p)) <= 50, next = 'january';
        const small = c.T.x - 1, high = c.T.at('2025-10-06'), shown = (i: number, j: number): Scene => see(c, '2021-01-01', c.T.x, [now(c), coin(c, i), coin(c, j)]);
        const given = { a: day(c.T, small), pa: usd(c.T.close(small)), x: Math.round(lost(c, c.T.close(small))), b: day(c.T, high), pb: usd(c.T.close(high)), y: Math.round(lost(c, c.T.close(high))) };
        const gone = Math.round(lost(c, p)), alike = t('The count takes both the same way: one coin at a loss.');
        const dk: Verdict = !own ? { tag: 'dk', next, look: shown(small, high), say: join(t('Take {a}: {pa}, a loss of {x} %. And {b}: {pb}, a loss of {y} %.', given), alike) }
          : big ? { tag: 'dk', next, look: shown(c.m.coin!, high), say: join(t('Take {b}: {pb}, a loss of {y} %. Yours has lost {gone} %.', { ...given, gone }), alike) }
          : { tag: 'dk', next, look: shown(c.m.coin!, small), say: join(t('Take {a}: {pa}, a loss of {x} %. Yours has lost {gone} %.', { ...given, gone }), alike) };
        if (a.kind !== 'day') return dk;
        const q = c.T.close(a.day), x = Math.max(1, Math.round(lost(c, q))), w = { day: day(c.T, a.day), price: usd(q), x, gone, y: given.y, pb: given.pb };
        if (q > c.T.now && (big ? lost(c, q) >= 50 : lost(c, q) <= 10)) return own ? { tag: 'fits', next, look: shown(c.m.coin!, a.day), say: join(t('{day}: {price}, a loss of {x} %. Yours has lost {gone} %.', w), alike) } : { tag: 'fits', next, look: shown(high, a.day), say: join(t('{day}: {price}, a loss of {x} %. A coin from {pb} has lost {y} %.', w), alike) };
        if (c.tries >= 2) return { ...dk, tag: 'after three tries', say: join(q <= c.T.now ? t('{day}: in profit.', w) : t('{day}: a loss of {x} %.', w), dk.say) };
        if (q <= c.T.now) return { tag: 'in profit', next: 'two', say: t('{day}: {price}. That coin is in profit. The band shows where it would fit.', w) };
        return big ? { tag: 'too small a loss', next: 'two', say: t('{day}: {price}, a loss of {x} %. That’s less than half. The band shows where it would fit.', w) } : { tag: 'too large a loss', next: 'two', say: t('{day}: {price}, a loss of {x} %. That’s too much. The band shows where it would fit.', w) };
      },
    },
    january: {
      ask: c => t('January 2026. First the price fell {a} % in a day, then another {b} % in a week. In which of the two did more coins fall into a loss?', { a: pct(c.T.close(c.T.at(A[1])) / c.T.close(c.T.at(A[0])) - 1), b: pct(c.T.close(c.T.at(B[1])) / c.T.close(c.T.at(B[0])) - 1) }),
      control: () => ({ do: 'keys', keys: [{ key: 'a', words: t('A, the day') }, { key: 'b', words: t('B, the week') }] }), scene: january,
      judge(a, c) {
        const w = counts(c), next = 'average';
        if (a.kind !== 'key') return { tag: 'dk', next: 'passed', say: t('Then follow a single coin through both.') };
        return a.key === 'a' ? { tag: 'the day', next, say: t('In the small one: from {n0} to {n1} of 100 in that single day, and only to {n2} in the week after. A coin counts the moment the price passes its sticker. How far it falls after that, the count doesn’t see.', w) }
          : { tag: 'the week', next, say: t('It was the small one: from {n0} to {n1} of 100 in that single day, and only to {n2} in the week after. A coin counts the moment the price passes its sticker. How far it falls after that, the count doesn’t see.', w) };
      },
    },
    passed: {
      ask: () => t('Take a coin with a sticker of {price}. In which of the two falls did it turn from profit to loss?', { price: usd(PASSED) }),
      control: () => ({ do: 'keys', keys: [{ key: 'a', words: t('A, the day') }, { key: 'b', words: t('B, the week') }] }),
      scene: c => { const s = january(c); return { ...s, marks: [...s.marks!, { k: 'line', price: PASSED, words: usd(PASSED), tone: 'accent' }] }; },
      judge(a, c) {
        const w = { ...counts(c), price: usd(PASSED), hi: usd(c.T.close(c.T.at(A[0]))), lo: usd(c.T.close(c.T.at(A[1]))) }, next = 'average';
        if (a.kind !== 'key') return { tag: 'dk', next, say: t('In A: {price} lies between {hi} and {lo}. A took the count from {n0} to {n1} of 100, B only to {n2}. How far a coin falls after it has been counted, the count doesn’t see.', w) };
        return a.key === 'a' ? { tag: 'the day', next, say: t('In A, and it’s counted once, there. A took the count from {n0} to {n1} of 100, B only to {n2}. How far a coin falls after it has been counted, the count doesn’t see.', w) }
          : { tag: 'the week', next, say: t('When B began it was already at a loss: the price stood at {lo}. So it was counted in A. A took the count from {n0} to {n1} of 100, B only to {n2}: how far a coin falls after that, the count doesn’t see.', w) };
      },
    },
    average: {
      ask: c => t('So look for a number that does see how far. Put all 20 million stickers together and take their average. Where is it on {day}? Drag the line.', { day: day(c.T, c.T.x) }),
      control: () => ({ do: 'price', lo: 10_000, hi: 130_000 }), scene: c => see(c, '2021-01-01', c.T.x, [now(c)]),
      judge(a, c) {
        const s = c.T.sticker(c.T.x), q = c.T.stickers(), w = { avg: about(s), x: under(c), l: about(q.loss), n: c.T.seen[c.T.x]!, rest: 100 - c.T.seen[c.T.x]! }, next = 'under';
        if (a.kind !== 'price') return { tag: 'dk', next: 'halves', say: t('Then take the coins in two heaps.') };
        const mark: Mark = { k: 'line', price: a.price, words: usd(a.price), tone: 'plain', dashed: true }, look = gap(c, Math.abs(Math.log(a.price / s)) > 0.06 ? [mark] : []);
        if (a.price < c.T.now) return { tag: 'under the price', next, look, keep: { near: false }, say: t('Under the price? Then all coins together would be in profit. The average sticker says {avg}, and the price is {x} % under it.', w) };
        if (a.price < 46_000) return { tag: 'over the price, too low', next, look, keep: { near: false }, say: t('Over the price, that’s right, and a bit further up: the average sticker says {avg}. The price is {x} % under it.', w) };
        return a.price <= 60_000 ? { tag: 'close', next, look, keep: { near: true }, say: t('Close: the average sticker says {avg}. The price is {x} % under it.', w) }
          : { tag: 'too high', next, look, keep: { near: false }, say: t('That would fit the {n} at a loss: their stickers say {l} on average. The other {rest} come from cheap years and pull it down to {avg}. The price is {x} % under it.', w) };
      },
    },
    halves: {
      ask: c => { const q = c.T.stickers(), n = c.T.seen[c.T.x]!; return t('The {n} coins at a loss have stickers of {l} on average, the {rest} in profit under $10,000. Where is the average of all? Drag the line between the two.', { n, rest: 100 - n, l: about(q.loss) }); },
      control: c => ({ do: 'price', lo: 9000, hi: c.T.stickers().loss }),
      scene: c => { const q = c.T.stickers(), n = c.T.seen[c.T.x]!, s = stickers(c); return { ...s, marks: [{ k: 'line', price: q.loss, tone: 'loss', words: t('{n} coins at a loss: {price} on average', { n, price: about(q.loss) }) }, { k: 'line', price: q.profit, tone: 'profit', words: t('{n} coins in profit: {price} on average', { n: 100 - n, price: about(q.profit, 2) }) }] }; },
      judge(a, c) {
        const s = c.T.sticker(c.T.x), n = c.T.seen[c.T.x]!, w = { avg: about(s), x: under(c), n, rest: 100 - n }, base = this.scene(c), look: Scene = { ...base, marks: [...base.marks!, { k: 'line', price: s, tone: 'accent', words: t('average sticker {price}', { price: about(s) }) }] }, next = 'under', keep = { near: false };
        if (a.kind !== 'price') return { tag: 'dk', next, look, keep, say: t('At {avg}, a bit nearer to the {n}. On this day the price is {x} % under it.', w) };
        if (a.price > 60_000) return { tag: 'too high', next, look, keep, say: t('Not that far up: the {rest} pull it down to {avg}. On this day the price is {x} % under it.', w) };
        return a.price >= 45_000 ? { tag: 'close', next, look, keep, say: t('Right in there: {avg}. On this day the price is {x} % under it.', w) } : { tag: 'too low', next, look, keep, say: t('The {n} pull harder than the {rest}, so it lies in the upper half: {avg}. On this day the price is {x} % under it.', w) };
      },
    },
    under: {
      ask: () => t('At which of the six lows was the price furthest under the average sticker of its time?'),
      control: c => ({ do: 'pick', of: rings(c) }), scene: c => all(c),
      judge(a, c) {
        const v = (id: Low): string => pct(valued(c, 'sticker', id)), w = { a: v('2011'), b: v('2015'), d: v('2018') }, next = 'again', look = all(c, bars(c));
        if (a.kind !== 'key') return { tag: 'dk', next, look, say: t('The bars show it: {a} % in October 2011, {b} in January 2015, {d} in December 2018. December 2026, with the most coins at a loss, comes fifth of six.', w) };
        const id = a.key as Low, q = { month: lowMonth(c.T, id), x: v(id), ...w };
        if (id === '2011') return { tag: id, next: c.m.near ? 'more' : next, look, say: t('Yes, {a} %. January 2015 had {b} %, December 2018 {d}. December 2026, with the most coins at a loss, comes fifth of six.', w) };
        if (id === '2020') return { tag: id, next, look, say: t('{month}: {x} %, the least of the six. It was fast, not deep. October 2011 was deepest with {a} %, and December 2026 comes fifth.', q) };
        return id === '2026' ? { tag: id, next, look, say: t('{month}: {x} %, fifth of six. The most coins at a loss, and yet nearly the shallowest. October 2011 was deepest with {a} %.', q) } : { tag: id, next, look, say: t('{month}: {x} %. October 2011 was deepest with {a} %. December 2026, with the most coins at a loss, comes fifth of six.', q) };
      },
    },
    more: {
      ask: () => t('One more for you. Can the losses on paper of all coins add up to more than all coins are worth?'),
      control: () => ({ do: 'keys', keys: [{ key: 'no', words: t('No') }, { key: 'yes', words: t('Yes') }] }),
      scene: c => all(c, bars(c)),
      judge(a, c) {
        const i = lowDay(c.T, '2015'), w = { day: day(c.T, i), worth: bn(c.T.worth(i)), lost: bn(c.T.paper(i)), left: usd(c.T.close(i)), gone: usd(1000 - Math.round(c.T.close(i))) }, next = 'again';
        const look = see(c, '2013-06-01', i, [{ k: 'line', price: 1000, words: t('sticker {price}', { price: '$1,000' }), tone: 'plain' }, { k: 'drop', day: i, from: 1000, to: c.T.close(i), words: t('{lost} lost, {left} left', { lost: w.gone, left: w.left }), tone: 'loss' }], { cut: i, reach: [1000] });
        if (a.kind !== 'key') return { tag: 'dk', next, look, say: t('Take one coin: sticker $1,000, price {left}. It has lost {gone} and is worth {left}. On {day} that was so for all coins together: ${lost} billion lost, ${worth} billion left.', w) };
        return a.key === 'yes' ? { tag: 'yes', next, look, say: t('Yes, and they did: on {day} all coins were worth ${worth} billion, and the losses came to ${lost} billion. In December 2026 they came to about half of what all coins were worth.', w) } : { tag: 'no', next, look, say: t('They did. On {day} all coins were worth ${worth} billion, and the losses came to ${lost} billion. A coin with a sticker of $1,000 had lost {gone} and was worth {left}.', w) };
      },
    },
    again: {
      lead: () => t('You can compare the bars by eye: on this chart the same height is always the same percentage.'),
      ask: () => t('Once more, with all that: which of the six was the worst?'),
      control: c => ({ do: 'pick', of: rings(c, id => `${brief(c.T, lowDay(c.T, id))}: ${pct(c.T.underSticker(lowDay(c.T, id)))} %`) }), scene: c => all(c, bars(c, false)),
      judge(a, c) {
        if (a.kind !== 'key') return { tag: 'dk', next: 'words', say: t('A good place to be: it depends on what you measure, and the sentence doesn’t say what it measures.') };
        const id = a.key as Low, w = { month: lowMonth(c.T, id), before: c.m.worst ? lowMonth(c.T, c.m.worst) : '' }, next = 'why', keep = { worst2: id };
        if (!c.m.worst) return { tag: 'now decided', next, keep, say: t('{month}. Before, you left it open.', w) };
        return id === c.m.worst ? { tag: 'the same', next, keep, say: t('You stay with {month}.', w) } : { tag: 'another', next, keep, say: t('From {before} to {month}. Something has changed your mind.', w) };
      },
    },
    why: {
      ask: () => t('What did you go by?'),
      control: () => ({ do: 'keys', keys: [{ key: 'number', words: t('The number of coins') }, { key: 'sticker', words: t('How far under the average sticker') }, { key: 'high', words: t('How far under the high') }, { key: 'else', words: t('Something else') }] }),
      scene: c => all(c, bars(c)),
      judge(a, c) {
        const id = c.m.worst2 ?? c.m.worst ?? '2026', next = 'words';
        if (a.kind !== 'key') return { tag: 'dk', next, say: t('Then keep the question: by what? The sentence doesn’t answer it either.') };
        if (a.key === 'else') return { tag: 'something else', next, say: t('Fair. How fast it went, which exchange broke, what it cost you: those are measures too, and the sentence names none of them.') };
        const by = a.key as Measure, win = first(c, by), look = all(c, LOW_IDS.map((q): Mark => ({ k: 'flag', day: lowDay(c.T, q), words: by === 'number' ? `${mn(valued(c, by, q))}M` : `${pct(valued(c, by, q))} %`, tone: q === win ? 'accent' : 'plain' }))), keep = { by }, w = { month: lowMonth(c.T, id), winner: lowMonth(c.T, win), a: said(c, by, win), b: said(c, by, id) };
        if (win !== id) return { tag: 'doesn’t fit', next: 'clash', keep, look, say: t('By that measure {winner} comes first: {a}. {month}: {b}.', w) };
        return by === 'number' ? { tag: 'fits, by number', next, keep, look, say: t('By that measure {month} comes first: {b}. By the average sticker it comes fifth of six.', w) } : { tag: 'fits, by depth', next, keep, look, say: t('By that measure {month} comes first: {b}. By the number of coins it comes last.', w) };
      },
    },
    clash: {
      ask: () => t('One of the two has to go. Which?'),
      control: c => ({ do: 'keys', keys: [{ key: 'day', words: lowMonth(c.T, c.m.worst2 ?? c.m.worst ?? '2026') }, { key: 'measure', words: t('The measure') }] }),
      scene: c => all(c, LOW_IDS.map((q): Mark => { const by = c.m.by ?? 'number'; return { k: 'flag', day: lowDay(c.T, q), words: by === 'number' ? `${mn(valued(c, by, q))}M` : `${pct(valued(c, by, q))} %`, tone: q === first(c, by) ? 'accent' : 'plain' }; })),
      judge(a, c) {
        const next = 'words', w = { month: lowMonth(c.T, c.m.worst2 ?? c.m.worst ?? '2026'), winner: lowMonth(c.T, first(c, c.m.by ?? 'number')) }; if (a.kind !== 'key') return { tag: 'dk', next, say: t('Then leave it open. By that measure it’s {winner}, and for {month} you’d need another one.', w) };
        return a.key === 'day' ? { tag: 'the day', next, keep: { worst2: first(c, c.m.by ?? 'number') }, say: t('Then it’s {winner}, by a measure you can name. That’s more than the sentence can do.', w) } : { tag: 'the measure', next, say: t('Fair. How fast it went, which exchange broke, what it cost you: those are measures too, and the sentence names none of them.') };
      },
    },
    words: {
      ask: () => t('Back to the sentence. Tap the words that go too far.'),
      control: c => ({ do: 'words', parts: [
        { id: 'more', text: t('More coins'), far: 'no', say: t('That part stands: {n} million. There are also more coins than ever, {coins} million.', { n: mn(c.T.lost(c.T.x)), coins: mn(c.T.coins(c.T.x)) }) }, { text: t('at a loss') },
        { id: 'ever', text: t('than ever.'), far: 'yes', say: t('As a number it’s true. As a share it’s as good as a tie: {m} of 100, and {n} in January 2015.', { m: c.T.seen[c.T.x]!, n: c.T.seen[lowDay(c.T, '2015')]! }) },
        { id: 'worst', text: t('The worst'), far: 'yes', say: t('A word that needs a measure. By the average sticker December 2026 comes fifth of six.') },
        { id: 'crash', text: t('crash'), far: 'yes', say: t('A crash is a fall from the high, and by that it was the mildest of the six: {a} %. In 2011 it was {b}.', { a: pct(c.T.under(c.T.x)), b: pct(c.T.under(lowDay(c.T, '2011'))) }) }, { text: t('ever.') },
      ] }),
      scene: c => all(c, bars(c)), judge: (): Verdict => ({ tag: 'done', next: END, say: '' }),
    },
  },
  end: c => { const a = c.m.worst, b = c.m.worst2, named = c.m.by !== undefined && first(c, c.m.by) === (b ?? a); return !a && !b ? t('You left it open which was the worst. That depends on the measure.') : a && b && a !== b ? t('You called {a} the worst at first, and {b} at the end.', { a: lowMonth(c.T, a), b: lowMonth(c.T, b) }) : named ? t('You called {a} the worst, and now you can say by what.', { a: lowMonth(c.T, (a ?? b)!) }) : t('You called {a} the worst. By what, that’s still open.', { a: lowMonth(c.T, (a ?? b)!) }); },
  own: () => t('More coins at a loss than at any low before, but 2011, 2015, 2018 and 2022 went deeper.'),
  names: c => t('Elsewhere the average sticker is called “realized price”, and the price divided by it “MVRV”. On {day} that was {x}.', { x: (c.T.now / c.T.sticker(c.T.x)).toFixed(2), day: day(c.T, c.T.x) }),
  on: () => t('Still: at each of these six lows more than half of all coins were at a loss. Isn’t that a sign worth having?'),
};
export { all as history, place as rank };
