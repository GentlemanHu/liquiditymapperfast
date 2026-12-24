import { t, tn } from '../../../i18n.ts';
import { asked, at, flag, price, sceneOf } from '../scenes.ts';
import { about, brief, change, day, join, list, month, pct, short, times, usd } from '../say.ts';
import { COUNTED, LOWS, LOW_IDS, TODAY, UNDER, type Low } from '../truth.ts';
import { END, type Chapter, type Ctx, type Mark, type Scene, type Tone, type Verdict } from '../types.ts';

/** "The price has never closed below this line." A line that is laid under the lows holds there because it was laid there: loose, it says nothing, and tight, it can break. */
const [FROM, FIRST] = UNDER;
/** Four lines that lie under every close as well as anybody's own, by where they end; and two of them whose ways part. */
export const OTHERS = [1_400, 5_000, 16_000, 40_000] as const, PARTING = [5_000, 74_000] as const;
/** Where the line ends that is drawn for somebody who won't guess, and how near to the highest one a line has to come. */
export const GIVEN = 53_000, ROOM = 0.8;
/** The day the best-known of these lines was published, the lows there had been, and those that came after. */
export const WROTE = '2019-09-03', BEFORE = ['2011', '2015', '2018'] as const, AFTER = ['2020', '2022'] as const;
/** The day the price fell through it and came back. */
export const DEEP = '2020-03-13';
const WEEKS = 1400;

const known = (c: Ctx): Float64Array => c.T.of('burger_power_law_floor');
const line = (c: Ctx, end: number, o: { readonly to?: string; readonly words?: string; readonly tone?: Tone } = {}): Mark => ({ k: 'curve', id: `line ${Math.round(end)}`, of: c.T.floor(end).at, from: at(c, FROM), to: at(c, o.to ?? TODAY), ...(o.words ? { words: o.words } : {}), ...(o.tone ? { tone: o.tone } : {}) });
const best = (c: Ctx, to: string, words = t('the best-known line')): Mark => ({ k: 'curve', id: 'known', of: known(c), from: at(c, FROM), to: at(c, to), words, dashed: true });
/** The days after 2015 that closed under a line, in the colour of a loss. */
const broken = (c: Ctx, of: ArrayLike<number>): Mark => ({ k: 'paint', tone: d => d > at(c, FIRST) && c.T.close(d) < of[d]! ? 'loss' : null });
const under = (c: Ctx, end: number): number[] => c.T.below(c.T.floor(end).at, at(c, FIRST) + 1, at(c, COUNTED));

/** The line somebody pulls while all that is known is 2015; and the same with the years up to 2023 behind it. */
const pulled = (c: Ctx, end: number): Scene => sceneOf(c, FROM, TODAY, FIRST, [line(c, end, { tone: 'accent' }), ...c.T.floor(end).on.map((d): Mark => ({ k: 'flag', day: d, tone: 'accent' }))], { reach: [1, 5e6] });
const opened = (c: Ctx, end: number, marks: readonly Mark[] = []): Scene => sceneOf(c, FROM, TODAY, COUNTED, [line(c, end, { tone: 'accent' }), broken(c, c.T.floor(end).at), ...marks], { reach: [1, Math.max(3e5, end)] });
/** Drawn with every low in sight, nearer by: the first day under the line has a ring. */
function fitted(c: Ctx, end: number): Scene { const [first] = under(c, end); return sceneOf(c, '2014-06-01', TODAY, COUNTED, [line(c, end, { tone: 'accent' }), broken(c, c.T.floor(end).at), ...(first === undefined ? [] : [flag(c, first, short(c.T, first), 'loss')])], { reach: [150, 1e6] }); }
/** Their own line: the second one they drew, or the highest there is. */
const own = (c: Ctx): number => c.m.line2 ?? c.T.tight;
const crowd = (c: Ctx, to: string = TODAY, o: { readonly words?: string } = {}): Mark[] => OTHERS.map((end, i) => line(c, end, { to, ...(i || !o.words ? {} : { words: o.words }) }));
/** On the last day of 2023: how far the price would have to fall to reach a line. */
const down = (c: Ctx, end: number): number => 1 - c.T.floor(end).at[at(c, COUNTED)]! / c.T.close(at(c, COUNTED));
function loose(c: Ctx, told: boolean): Scene {
  const i = at(c, COUNTED), p = c.T.close(i), fall = (d: number, end: number): Mark => ({ k: 'drop', day: i + d, from: p, to: p * (1 - down(c, end)), words: change(-down(c, end)), tone: 'loss' });
  return sceneOf(c, '2015-01-01', '2024-09-30', i, [...crowd(c, '2024-09-30', { words: t('the lowest') }), line(c, own(c), { to: '2024-09-30', tone: 'accent', words: t('the highest') }), flag(c, i), ...(told ? [fall(150, OTHERS[0]), fall(70, own(c))] : [])]);
}
/** Two lines that both lie under every close up to 2015, on a day. */
const parting = (c: Ctx, to: string): Scene => sceneOf(c, FROM, TODAY, '2018-12-15', PARTING.map(end => line(c, end, { to, words: usd(Number(c.T.floor(end).at[at(c, to)]!.toPrecision(2))) })), { reach: [1, 1e5] });
const apart = (c: Ctx, day: string): [number, number] => PARTING.map(end => c.T.floor(end).at[at(c, day)]!) as [number, number];
const over = (c: Ctx, day: string): number => c.T.close(at(c, day)) / known(c)[at(c, day)]! - 1;
const storm = (c: Ctx, cut: string, marks: readonly Mark[] = []): Scene => sceneOf(c, '2020-03-01', '2020-04-05', cut, [{ k: 'spans', from: at(c, '2020-03-01'), to: at(c, '2020-04-05') }, best(c, '2020-04-05'), ...marks], { reach: [2_500, 10_000] });
const average = (c: Ctx, cut: string, marks: readonly Mark[] = []): Scene => sceneOf(c, '2014-06-15', COUNTED, cut, [{ k: 'curve', id: 'average', of: c.T.average(WEEKS), from: at(c, '2014-06-15'), to: at(c, cut), words: t('average of the last 200 weeks') }, ...marks], { reach: [100, 70_000] });
const days = (c: Ctx, from: string, to: string): number[] => c.T.below(c.T.average(WEEKS), at(c, from), at(c, to));
const share = (c: Ctx): number => Math.round(100 * days(c, '2022-01-01', COUNTED).length / (at(c, COUNTED) - at(c, '2022-01-01') + 1));
/** The first close under their line after the days it was drawn by, and how far the price stands under it on the course's day. */
const gave = (c: Ctx): number => c.T.below(c.T.floor(own(c)).at, at(c, COUNTED) + 1, c.T.x)[0]!;
const far = (c: Ctx): number => 1 - c.T.now / own(c);
const now = (c: Ctx, marks: readonly Mark[] = []): Scene => sceneOf(c, '2015-01-01', TODAY, TODAY, [line(c, own(c), { tone: 'accent', words: t('your line') }), broken(c, c.T.floor(own(c)).at), ...marks]);

export const chapter: Chapter = {
  id: 'line', belief: () => t('The price has never closed below this line.'), first: 'draw',
  about: () => t('Draw a floor under the lows with your own hand, then see what comes.'),
  needs: { chain: ['burger_power_law_floor'] },
  questions: {
    draw: {
      lead: () => t('It’s the end of 2015. A day’s last price is its close, and this line lies under every close since July 2011. It touches the price twice. From here on it could run in many ways.'),
      ask: () => t('Pull its end to where it belongs in December 2026: as high as you can, but so that the price never closes below it.'),
      control: c => ({ do: 'price', lo: 500, hi: 5e6, start: 500, on: c.T.x, says: p => about(p), live: p => pulled(c, p) }),
      scene: c => pulled(c, 500),
      judge(a, c) {
        const { T } = c, end = a.kind === 'price' ? a.price : GIVEN, of = T.floor(end).at, [first] = under(c, end), low = at(c, LOWS[2022]), next = 'again', w = { price: about(end), day: first === undefined ? '' : day(T, first), month: month(T, low) };
        if (a.kind !== 'price') return { tag: 'dk', next, look: opened(c, end), say: t('Nobody could know. Here’s one that lets the growth slow down as Bitcoin gets older. It ends at {price}, and up to the end of 2023 the price never closed below it.', w) };
        const keep = { line1: end }; if (first !== undefined) {
          const look = opened(c, end, [flag(c, first, undefined, 'loss')]), year = T.year(first); if (year < 2018) return { tag: 'broke early', next, look, keep, say: t('It broke on {day} already. A line that steep expects the pace of the first years to go on.', w) };
          if (year < 2020) return { tag: 'broke after 2017', next, look, keep, say: t('It held through the rise of 2017. Then the growth slowed down, and on {day} the price closed below it.', w) };
          return year < 2022 ? { tag: 'broke in 2020', next, look, keep, say: t('It held for four years, and on {day} the price closed below it.', w) } : { tag: 'broke in 2022', next, look, keep, say: t('It held at the lows of 2018 and 2020. On {day}, the price closed below it.', w) };
        }
        const near = T.nearest(of, at(c, FIRST) + 1, at(c, COUNTED)), k = T.close(low) / of[low]!; if (near >= at(c, '2018-01-01')) return { tag: 'held, close', next, look: opened(c, end, [flag(c, near)]), keep, say: t('It held to the end of 2023. The price came nearest to it in {near}, {x} % above it.', { near: month(T, near), x: pct(T.close(near) / of[near]! - 1) }) };
        const look = opened(c, end, [flag(c, low)]); return k < 2 ? { tag: 'held, with room', next, look, keep, say: t('It held to the end of 2023. At the low of {month}, the price was still {x} % above it.', { ...w, x: pct(k - 1) }) } : { tag: 'held, far off', next, look, keep, say: t('It held, and it was never in danger. At the low of {month}, the price was {n} times as high as your line.', { ...w, n: times(k) }) };
      },
    },
    again: {
      lead: c => c.tries ? '' : c.m.line1 !== undefined && !under(c, c.m.line1).length ? t('It held. But could it have run higher up?') : t('Now you know every low up to the end of 2023.'),
      ask: () => t('Draw it once more, as high as it goes without one close below it up to the end of 2023.'),
      control: c => ({ do: 'price', lo: 500, hi: 1e6, start: start(c), on: c.T.x, snap: p => { const by = Math.log(p / c.T.tight); return by > -0.03 && by < 0.09 ? c.T.tight : p; }, says: p => { const n = under(c, p).length; return `${about(p)} · ${n ? tn(n, '{n} day below', '{n} days below') : t('no day below')}`; }, live: p => fitted(c, p) }),
      scene: c => fitted(c, start(c)),
      judge(a, c) {
        const { T } = c, top = T.tight, w = { price: about(top) }, next = 'others'; if (a.kind !== 'price') return { tag: 'dk', next, keep: { line2: top }, say: t('It can end as high as {price}. Then it touches the price in late 2022 and lies under every other close.', w) };
        const of = under(c, a.price), n = of.length, near = T.nearest(T.floor(a.price).at, at(c, FIRST) + 1, at(c, COUNTED)), x = pct(T.close(near) / T.floor(a.price).at[near]! - 1);
        if (n) return c.tries >= 2 ? { tag: 'too high, a third time', next, keep: { line2: top }, say: t('{price} is as far as it goes. There it touches the price in late 2022 and lies under all the rest.', w) } : { tag: 'too high', next: 'again', keep: { line2: a.price }, say: tn(n, 'With that end, the price closes below it on one day, {day}. Let it down a little.', 'With that end, the price closes below it on {n} days, the first one {day}. Let it down a little.', { day: day(T, of[0]!) }) };
        if (a.price >= ROOM * top) return { tag: 'right', next, keep: { line2: a.price }, say: T.close(near) / T.floor(a.price).at[near]! < 1.005 ? t('Now it touches the price in late 2022 and lies under every other close. Since July 2011, the price has never closed below this line.') : t('It holds on every day since July 2011, and in late 2022 the price came as near as {x} %. There’s little room left above it.', { x }) };
        return c.tries >= 2 ? { tag: 'room, a third time', next, keep: { line2: top }, say: t('It holds, and it could go all the way up to {price}. There it touches the price in late 2022.', w) } : { tag: 'room above it', next: 'again', keep: { line2: a.price }, say: t('That holds on every single day. But the price never came nearer to it than {x} %, so there’s still room.', { x }) };
      },
    },
    others: {
      ask: () => t('You could now say it: the price has never closed below this line. Of how many other lines could you say the same?'),
      control: () => ({ do: 'keys', keys: [{ key: 'none', words: t('Of no other') }, { key: 'few', words: t('Of a handful') }, { key: 'many', words: t('Of as many as I like') }] }),
      scene: c => opened(c, own(c)),
      judge(a, c) {
        const next = 'loose', look = opened(c, own(c), crowd(c)), w = { a: usd(OTHERS[0]), b: usd(OTHERS[OTHERS.length - 1]!), n: OTHERS.length }; if (a.kind !== 'key') return { tag: 'dk', next, look, say: t('Of any line that runs lower than yours. Here are {n}, ending between {a} and {b}.', w) };
        if (a.key === 'many') return { tag: 'right', next, look, say: t('Yes, of every line that runs lower than yours. Here are {n} of them, ending between {a} and {b}.', w) };
        return a.key === 'few' ? { tag: 'a handful', next, look, say: t('Far more than that. Any line that runs a little lower will do. Here are {n}, ending between {a} and {b}.', w) } : { tag: 'none', next, look, say: t('Let yours down by a dollar, and you can say it again. Here are {n} more, ending between {a} and {b}, and up to the end of 2023 the price never closed below any of them.', w) };
      },
    },
    loose: {
      lead: c => t('At the end of 2023, a bitcoin costs {price}, and all these lines have held.', { price: price(c, COUNTED) }),
      ask: () => t('How far could the price fall before the lowest of them breaks?'),
      control: () => ({ do: 'bar', min: 0, max: 100, says: n => change(-n / 100) }), scene: c => loose(c, false),
      judge(a, c) {
        const n = Math.round(100 * down(c, OTHERS[0])), w = { n, m: pct(down(c, own(c))) }, shown = { next: 'gap', truth: n, look: loose(c, true) };
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: t('By {n} %. The highest one breaks after {m} %. It says more, and so it can be wrong.', w) };
        return a.n >= n - 6 ? { tag: 'near', ...shown, say: t('By {n} %. A line that loose will hardly ever be wrong, and it hardly tells you anything. The highest one breaks after {m} %.', w) } : { tag: 'too little', ...shown, say: t('Much further, by {n} %. Nearly everything could be lost, and the line would still hold. The highest one breaks after {m} %.', w) };
      },
    },
    gap: {
      lead: c => { const [a, b] = apart(c, '2018-12-15'); return t('Here are two lines that lie under every close up to 2015. By December 2018, the upper one stood about twice as high as the lower one, {b} against {a}.', { a: about(a, 2), b: about(b, 2) }); },
      ask: () => t('How many times as high as the lower one will it stand in December 2026?'),
      control: () => ({ do: 'bar', min: 2, max: 30, says: n => t('{n} times as high', { n }) }), scene: c => parting(c, '2018-12-15'),
      judge(a, c) {
        const [lo, hi] = PARTING, n = Math.round(hi / lo), w = { n, a: usd(lo), b: usd(hi) }, shown = { next: 'known', truth: n, look: parting(c, TODAY) };
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: t('It will stand {n} times as high, {b} against {a}. In 2015 the two were still nearly one line. All that sets them apart is the bend.', w) };
        if (Math.abs(a.n - n) <= 3) return { tag: 'near', ...shown, say: t('{n} times, {b} against {a}. A bend you could hardly see in 2015 decides everything eleven years later.', w) };
        return a.n < n ? { tag: 'too few', ...shown, say: t('Far more, {n} times, {b} against {a}. The further a line runs on from the last low it touched, the more it shows the hand that drew it.', w) } : { tag: 'too many', ...shown, say: t('Not quite so many, but {n} times, {b} against {a}. And both of them lie under the same lows.', w) };
      },
    },
    known: {
      lead: c => t('The best-known line of this kind is by Harold Christopher Burger. On {day}, he wrote that the price had been below it only once, in 2010.', { day: day(c.T, at(c, WROTE)) }),
      ask: () => t('Which of these lows could he see when he drew it?'),
      control: c => ({ do: 'pick', of: [...BEFORE, ...AFTER].map(id => ({ id, day: at(c, LOWS[id]), words: brief(c.T, at(c, LOWS[id])) })), many: true }), scene: c => sceneOf(c, FROM, '2022-12-31', '2022-12-31', [best(c, '2022-12-31')]),
      judge(a, c) {
        const ids = a.kind === 'set' ? a.ids : [], name = (of: readonly Low[]): string => list(of.map(id => month(c.T, at(c, LOWS[id])))), late = AFTER.filter(id => ids.includes(id)), missed = BEFORE.filter(id => !ids.includes(id)), next = 'wick';
        const w = { a: pct(over(c, LOWS[2020])), b: pct(over(c, LOWS[2022])), late: name(late), missed: name(missed), p: name([AFTER[0]]), q: name([AFTER[1]]) }, look = sceneOf(c, FROM, '2022-12-31', '2022-12-31', [best(c, '2022-12-31'), { k: 'days', from: at(c, WROTE), to: at(c, WROTE), words: brief(c.T, at(c, WROTE)), tone: 'accent' }, ...[...BEFORE, ...AFTER].map((id): Mark => flag(c, LOWS[id], brief(c.T, at(c, LOWS[id])), (AFTER as readonly string[]).includes(id) ? 'accent' : 'plain'))]);
        const held = t('At the last two it held as well, with the price {a} % above it in {p} and {b} % in {q}.', w);
        if (a.kind !== 'set') return { tag: 'dk', next, look, say: join(t('The three before September 2019. He had let the line down until it lay under them, so there it had to hold.'), held) };
        if (late.length) return { tag: 'one too many', next, look, say: join(t('Not {late}, that was still to come. He saw the first three and let the line down until it lay under them.', w), held) };
        return missed.length ? { tag: 'one missing', next, look, say: join(t('He could see all of the first three, {missed} included. He let the line down until it lay under them, so there it had to hold.', w), held) } : { tag: 'right', next, look, say: join(t('Those three. He let the line down until it lay under them, so there it had to hold.'), held) };
      },
    },
    wick: {
      lead: c => t('On {day}, the price closed at {price}, {x} % above that line. Each bar shows how far the price ran within a day.', { day: day(c.T, at(c, LOWS[2020])), price: price(c, LOWS[2020]), x: pct(over(c, LOWS[2020])) }),
      ask: () => t('How low did it go on the next day? Drag the line there.'),
      control: c => ({ do: 'price', lo: 2_500, hi: 6_000, on: at(c, DEEP) }), scene: c => storm(c, LOWS[2020], [asked(c, DEEP)]),
      judge(a, c) {
        const i = at(c, DEEP), low = c.T.days.l[i]!, edge = known(c)[i]!, w = { low: usd(low), x: pct(1 - low / edge), close: price(c, i) }, next = 'avg', look = storm(c, '2020-04-05', [{ k: 'line', price: low, words: `${short(c.T, i)} · ${usd(low)}`, tone: 'accent', dashed: true }]);
        if (a.kind !== 'price') return { tag: 'dk', next, look, say: t('Down to {low}, {x} % below the line. By the end of the day it was back at {close}. So the sentence held, thanks to the word “closed”.', w) };
        if (a.price >= edge) return { tag: 'above the line', next, look, say: t('Lower than that, down to {low}, and that’s {x} % below the line. By the end of the day it was back at {close}. If you count only closes, nothing happened.', w) };
        return a.price >= low * 0.9 ? { tag: 'near', next, look, say: t('It went down to {low}, and by the end of the day it was back at {close}. So the price did fall below the line. It just didn’t close there.', w) } : { tag: 'too low', next, look, say: t('Not that low, but {low} is {x} % below the line all the same. By the end of the day the price was back at {close}, and a count of closes knows nothing of it.', w) };
      },
    },
    avg: {
      lead: c => t('Another floor isn’t drawn by hand at all. It’s the average price of the last 200 weeks. In the seven years from 2015 to 2021, the price closed below it on just {n} days.', { n: days(c, '2015-01-01', '2021-12-31').length }),
      ask: () => t('And in 2022 and 2023? On how many of 100 days?'),
      control: () => ({ do: 'bar', min: 0, max: 100, says: n => t('{n} of 100 days', { n }) }), scene: c => average(c, '2021-12-31'),
      judge(a, c) {
        const n = share(c), w = { n, k: days(c, '2015-01-01', '2021-12-31').length }, shown = { next: 'dec', truth: n, look: average(c, COUNTED, [{ k: 'paint', tone: d => d >= at(c, '2015-01-01') && c.T.close(d) < c.T.average(WEEKS)[d]! ? 'loss' : null }]) };
        if (a.kind !== 'count') return { tag: 'dk', ...shown, say: t('On {n} of 100. In all the seven years before, it had been {k} days.', w) };
        if (Math.abs(a.n - n) <= 6) return { tag: 'near', ...shown, say: t('On {n} of 100. An average is made of the price itself, so it can’t hold the price up. It only comes along behind.', w) };
        return a.n < n ? { tag: 'too few', ...shown, say: t('Far more, on {n} of 100. After seven years with hardly a day below it, the price spent much of the next two down there.', w) } : { tag: 'too many', ...shown, say: t('Not quite so many, on {n} of 100. Still, that’s more than eight times as many days as in the seven years before.', w) };
      },
    },
    dec: {
      lead: c => t('Now for your own line. You drew it with every low up to 2023 in sight, and in December 2026 it stands at {price}.', { price: about(own(c)) }),
      ask: c => t('Where does the price close on {day}? Drag it there.', { day: day(c.T, c.T.x) }),
      control: c => ({ do: 'price', lo: 5_000, hi: 500_000, on: c.T.x }), scene: c => sceneOf(c, '2015-01-01', TODAY, COUNTED, [line(c, own(c), { tone: 'accent', words: t('your line') })], { reach: [5_000, 500_000] }),
      judge(a, c) {
        const { T } = c, p = T.now, w = { price: usd(p), x: pct(far(c)), day: day(T, gave(c)) }, next = 'out', look = now(c, [...new Set([gave(c), T.x])].map(d => flag(c, d, undefined, 'loss')));
        if (a.kind !== 'price') return { tag: 'dk', next, look, say: t('At {price}. On {day}, the price closed below your line for the first time, and now it stands {x} % under it.', w) };
        if (a.price >= own(c)) return { tag: 'on the line or above', next, look, say: t('At {price}, {x} % below your line. The first close below it came on {day}.', w) }; if (a.price > 1.2 * p) return { tag: 'below the line, not by enough', next, look, say: t('Lower still, at {price}. That’s {x} % below your line, and it first gave way on {day}.', w) };
        return a.price >= p / 1.2 ? { tag: 'near', next, look, say: t('Close, at {price}. That’s {x} % below a line you had laid under every low yourself. You didn’t trust it, and on {day} it gave way.', w) } : { tag: 'far too low', next, look, say: t('Not that low, but at {price}. Your line gave way all the same, on {day}, and now the price stands {x} % under it.', w) };
      },
    },
    out: {
      lead: c => t('The best-known line has given way too. On {day}, the price closed {x} % below it.', { day: day(c.T, c.T.x), x: pct(over(c, TODAY)) }),
      ask: () => t('Somebody has trusted such a line for years. What would you tell them?'),
      control: () => ({ do: 'keys', keys: [{ key: 'slip', words: t('It’s only a slip, the line still holds') }, { key: 'broken', words: t('The line is broken') }, { key: 'again', words: t('The line has to be drawn again') }] }), scene: c => now(c, [best(c, TODAY)]),
      judge(a): Verdict {
        const next = 'hold'; if (a.kind !== 'key') return { tag: 'dk', next, say: t('They’d have to know what the line had promised them. It was laid under the lows there had been, and that’s all it could ever do.') };
        if (a.key === 'slip') return { tag: 'a slip', next, say: t('Then name the price at which it would no longer be a slip. If there’s no such price, nothing can break the line, and then it says nothing.') };
        return a.key === 'broken' ? { tag: 'broken', next, say: t('Then “never” was a word about the past. It was true of every day the line was laid under, and of a good many after that, but it promised nothing.') } : { tag: 'drawn again', next, say: t('That has been done. In November 2022, the price fell out of the rainbow, a chart of coloured bands, and its keeper drew a new one that fitted. He wrote himself that nobody can predict the price with a rainbow.') };
      },
    },
    hold: {
      ask: () => t('Still, such lines held for years. What kept the price above them?'),
      control: () => ({ do: 'keys', keys: [{ key: 'people', words: t('People who were waiting at the line') }, { key: 'grew', words: t('Bitcoin grew, and its lows grew with it') }, { key: 'luck', words: t('Luck') }] }), scene: c => sceneOf(c, FROM, TODAY, TODAY, LOW_IDS.map(id => flag(c, LOWS[id], price(c, LOWS[id])))),
      judge(a): Verdict {
        const next = 'words'; if (a.kind !== 'key') return { tag: 'dk', next, say: t('What can be seen is that each of these six lows came higher than the one before. A line takes that growth and simply carries it on.') };
        if (a.key === 'people') return { tag: 'people', next, say: t('Some may have been waiting there, but the chart doesn’t show them. What it does show is that each of these lows came higher than the one before.') };
        return a.key === 'grew' ? { tag: 'the growth', next, say: t('That fits what can be seen. Each of these lows came higher than the one before. How much higher the next one comes, a line can only guess.') } : { tag: 'luck', next, say: t('Luck may have had its share. But from low to low the price stood higher, five times in a row, and that growth was real. How it goes on, no line can know.') };
      },
    },
    words: {
      ask: () => t('Let’s revisit the sentence. Tap the words that claim too much.'),
      control: c => ({ do: 'words', parts: [
        { text: t('The price') },
        { id: 'never', text: t('has never'), far: 'yes', say: t('That’s true of every line that is laid under all the lows. It tells you how the line was made, and nothing about what comes.') },
        { id: 'closed', text: t('closed'), far: 'fine', say: t('This word does a lot of work. On {day}, the price was {x} % below the best-known line, and by the end of the day it was back above it.', { day: day(c.T, at(c, DEEP)), x: pct(1 - c.T.days.l[at(c, DEEP)]! / known(c)[at(c, DEEP)]!) }) },
        { text: t('below') },
        { id: 'this', text: t('this line.'), far: 'yes', say: t('Which one? You can draw as many as you like. Up to the end of 2023, every one of them held that ended no higher than {price}.', { price: about(c.T.tight) }) },
      ] }),
      scene: c => now(c, [best(c, TODAY)]), judge: (): Verdict => ({ tag: 'done', next: END, say: '' }),
    },
  },
  end: c => { const w = { a: about(c.m.line1 ?? GIVEN), b: about(own(c)), price: usd(c.T.now), day: day(c.T, c.T.x) }; return c.m.line1 === undefined ? t('Drawn with every low up to 2023 in sight, your line ended at {b}. On {day}, the price closed at {price}.', w) : t('Your first line, drawn at the end of 2015, ended at {a}. The second, drawn with every low up to 2023 in sight, ended at {b}. On {day}, the price closed at {price}.', w); },
  own: () => t('This line was laid under the lows there had been. The tighter it lies, the more it says, and the sooner it can break.'),
  names: () => t('Such lines are called power law, floor model or rainbow. The 200-week average, the bull-market support band, CVDD, balanced price and delta price are used as floors in the same way.'),
  on: () => t('So far we’ve only looked at the price. Every coin also carries a price of its own, the one from the day it last moved.'),
};
/** Where the second line starts from: their last try, or their first line, as far as the chart reaches. */
function start(c: Ctx): number { return Math.min(1e6, c.m.line2 ?? c.m.line1 ?? GIVEN); }
