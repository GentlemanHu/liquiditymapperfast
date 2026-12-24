import { t } from '../i18n.ts';
import type { Days } from './candles.ts';
import { DAY } from './candles.ts';
import { ema, fallFromHigh, ratio, rsi, sma, swing, times } from './math.ts';
import { changeText, coinsText, macroPrice, multipleText, shareText } from './dates.ts';

/**
 * The indicators of the Macro view: what each asks, how it is made, who published it and when. Grouped by the question they answer, because most
 * of them answer the same few: fifteen readings of one price are not fifteen opinions. Every value is made from its own day and the days before
 * it. What a rule was tuned on is not its record: everything before the day it was published is hindsight, and the view draws it so.
 * Pure but for the words; tests/macro-catalog.test.mts holds every one of them to its own past.
 */
export type Group = 'price' | 'cost' | 'moves' | 'miners' | 'curves';
export const GROUPS: readonly Group[] = ['price', 'cost', 'moves', 'miners', 'curves'];
export const groupName = (g: Group): string => ({ price: t('Price'), cost: t('Cost'), moves: t('Holders'), miners: t('Miners'), curves: t('Curves') })[g];
export const groupAsks = (g: Group): string => ({
  price: t('Where is the price against its own past?'), cost: t('What did the coins cost the people who hold them?'), moves: t('Who is moving coins, and who sits still?'),
  miners: t('What do miners earn, and what were they ever paid?'), curves: t('Where would a long-run curve put the price?'),
})[g];

/** When a rule was published: `sure` to the day, to the month, or only that it was in print by then; null where no date could be found. */
export interface Published { readonly at: number | null; readonly by: string; readonly sure: 'day' | 'month' | 'year' | 'by' | 'none' | 'old' }
/** What an indicator is made from: the coin's days, and the on-chain series it names laid on the same days. */
export interface Input { readonly days: Days; chain(id: string): Float64Array }
export interface LineOut { readonly key: string; readonly name: string; readonly data: Float64Array; readonly dashed?: boolean }
export interface Made {
  /** Lines over the price, in dollars. */
  readonly lines: readonly LineOut[];
  /** The reading by day: what the strip shows and the gauge stands on. For a line, the multiple of it the price closed at. */
  readonly read: Float64Array;
  /** Bands above the first line at these multiples of it, each filled. */
  readonly bands?: readonly number[];
}
export interface Indicator {
  readonly id: string; readonly group: Group;
  /** Drawn over the price, or in a strip under it. */
  readonly over: boolean;
  /** Only for Bitcoin: its on-chain series. */
  readonly chain: readonly string[];
  /** Only where a curve was fitted to Bitcoin alone. */
  readonly btc?: boolean;
  name(): string; short(): string; asks(): string; how(): string;
  readonly since: Published;
  /** Its colour on light and on dark pages, always the same one. */
  readonly color: readonly [string, string];
  readonly log?: boolean; readonly marks?: readonly number[];
  /** Drawn through today's price until a hand sets its multiple. */
  readonly through?: boolean;
  say(v: number): string;
  make(x: Input): Made;
}

const BLUE = ['#257de0', '#4b9df5'], ORANGE = ['#e2611c', '#ee7a3d'], AQUA = ['#00947a', '#16b898'], GOLD = ['#c98200', '#e0a21b'], PINK = ['#d9488b', '#ee6aa6'], GREEN = ['#0b8a20', '#27b53d'], VIOLET = ['#6a4ce2', '#9887ef'], RED = ['#d93a3b', '#eb6263'];
export type Pair = readonly [string, string];
/** The hues a line may take, in the order they are given out where its own is taken. */
const HUES = [GOLD, PINK, AQUA, VIOLET, ORANGE, GREEN, RED, BLUE] as unknown as readonly Pair[];
/**
 * The colours of the lines over the price: each its own, but for one whose colour a line drawn before it already has, which takes the first that is
 * free. A line keeps what it was given (`had`) for as long as it is drawn, whatever comes and goes around it.
 */
export function inksOf(on: readonly Pick<Indicator, 'id' | 'color'>[], had: ReadonlyMap<string, Pair> = new Map()): Map<string, Pair> {
  const out = new Map<string, Pair>(), taken = new Set<string>(), give = (id: string, c: Pair): void => { out.set(id, c); taken.add(c[0]); };
  for (const i of on) { const c = had.get(i.id); if (c && !taken.has(c[0])) give(i.id, c); }
  for (const i of on) if (!out.has(i.id)) give(i.id, taken.has(i.color[0]) ? HUES.find(h => !taken.has(h[0])) ?? i.color : i.color);
  return out;
}
const day = (y: number, m: number, d = 1): number => Date.UTC(y, m - 1, d);
const on = (at: number, by: string, sure: Published['sure'] = 'day'): Published => ({ at, by, sure });
const undated = (by: string): Published => ({ at: null, by, sure: 'none' });
const OLD: Published = { at: 0, by: '', sure: 'old' };
/** The Cointime paper's lines all have its date. */
const COINTIME = on(day(2023, 8, 24), 'David Puell, James Check');

const x2 = (v: number): string => multipleText(v), num = (d: number) => (v: number): string => v.toFixed(Math.abs(v) >= 100 ? 0 : d).replace('-', '−'), pct = (v: number): string => shareText(v);
/** Hashes a second in the unit of their time: millions in 2010, exahashes, as miners count them, from 2016 on. */
const hashes = (v: number): string => { const k = Math.max(0, Math.min(6, Math.floor(Math.log10(v) / 3 + 1e-9))); return `${Number((v / 1000 ** k).toPrecision(3))} ${['', 'k', 'M', 'G', 'T', 'P', 'E'][k]!}H/s`; };
/** Which of the rainbow's nine bands a multiple of its lowest line is in. */
const BAND = 1.35, bandText = (v: number): string => v < 1 ? t('under band 1') : v >= BAND ** 9 ? t('over band 9') : t('band {n}', { n: Math.floor(Math.log(v) / Math.log(BAND) + 1e-9) + 1 });
const monthly = (a: Float64Array): Float64Array => times(sma(a.map(v => Number.isFinite(v) ? v : 0), 30), 30);
const zip = (a: Float64Array, b: Float64Array, f: (a: number, b: number) => number): Float64Array => Float64Array.from({ length: a.length }, (_, i) => { const v = f(a[i]!, b[i]!); return Number.isFinite(v) ? v : NaN; });
const sum = (all: readonly Float64Array[]): Float64Array => Float64Array.from({ length: all[0]!.length }, (_, i) => all.reduce((s, a) => s + (Number.isFinite(a[i]!) ? a[i]! : 0), 0));
/** A line over the price, and how many times it the price closed at. */
const lineOf = (key: string, name: string, data: Float64Array, x: Input, more: readonly LineOut[] = []): Made => ({ lines: [{ key, name, data }, ...more], read: ratio(x.days.c, data) });
const stripOf = (read: Float64Array): Made => ({ lines: [], read });
/** The closes of the weeks gone by and of the one under way, by day: what a weekly rule could know on each day. */
function everyNth(c: Float64Array, n: number, f: (a: Float64Array) => Float64Array): Float64Array {
  const out = new Float64Array(c.length).fill(NaN);
  // The value on day i is the rule over the closes of days i, i − n, i − 2n …: a week ends on each day of the week in turn.
  for (let k = 0; k < Math.min(n, c.length); k++) { const at: number[] = []; for (let i = k; i < c.length; i += n) at.push(i); const r = f(Float64Array.from(at, i => c[i]!)); at.forEach((i, j) => { out[i] = r[j]!; }); }
  return out;
}
const AGES = ['age_5y_to_6y', 'age_6y_to_7y', 'age_7y_to_8y', 'age_8y_to_10y', 'age_10y_to_12y', 'age_12y_to_15y', 'age_over_15y'].map(a => `${a}_transfer_volume`);
/** Coins that had lain for five years or more and moved that day. */
export const wokeBy = (x: Input): Float64Array => sum(AGES.map(a => x.chain(a)));
export const WOKE_SERIES: readonly string[] = AGES;

type Words = [name: () => string, short: () => string, asks: () => string, how: () => string];
function made(id: string, group: Group, over: boolean, chain: readonly string[], [name, short, asks, how]: Words, since: Published, color: Pair | readonly string[], say: (v: number) => string, make: (x: Input) => Made, more: Partial<Indicator> = {}): Indicator {
  return { id, group, over, chain, name, short, asks, how, since, color: color as Pair, say, make, ...more };
}
/** A cost line held ready by the chain's own series. */
const costLine = (id: string, series: string, words: Words, since: Published, color: readonly string[], group: Group = 'cost'): Indicator =>
  made(id, group, true, [series], words, since, color, x2, x => lineOf(id, words[0](), x.chain(series), x));

export const INDICATORS: readonly Indicator[] = [
  // ---- the price against its own past ----------------------------------------------------------------------------------------------
  made('sma200w', 'price', true, [], [() => t('200-week average'), () => t('200W'), () => t('How far is the price from its average of almost four years?'), () => t('The average close of the last 1,400 days.')], OLD, GOLD, x2, x => lineOf('sma200w', t('200-week average'), sma(x.days.c, 1400), x)),
  made('sma200d', 'price', true, [], [() => t('200-day average'), () => t('200D'), () => t('Is the price above or below its average of the last 200 days?'), () => t('The average close of the last 200 days. Drag its tag on the price axis to ×2.4 for the best-known line of the Mayer Multiple.')], OLD, BLUE, x2, x => lineOf('sma200d', t('200-day average'), sma(x.days.c, 200), x)),
  made('mayer', 'price', false, [], [() => t('Mayer Multiple'), () => t('Mayer'), () => t('How stretched is the price against its 200-day average?'), () => t('The price divided by its 200-day average. Its author drew the line at 2.4.')], on(day(2017, 11, 28), 'Trace Mayer', 'by'), BLUE, x2, x => stripOf(ratio(x.days.c, sma(x.days.c, 200))), { log: true, marks: [1, 2.4] }),
  made('bmsb', 'price', true, [], [() => t('Bull-market support band'), () => t('Bull band'), () => t('Does the price hold its averages of five months?'), () => t('The plain average of 20 weeks and the exponential average of 21 weeks.')], undated('Benjamin Cowen'), GREEN, x2, x => { const c = x.days.c, s = sma(c, 140); return { lines: [{ key: 'bmsb', name: t('20-week average'), data: s }, { key: 'bmsb2', name: t('21-week average, exponential'), data: ema(c, 147), dashed: true }], read: ratio(c, s) }; }),
  made('golden', 'price', true, [], [() => t('Golden Ratio Multiplier'), () => t('Golden'), () => t('Which multiple of its yearly average has the price reached?'), () => t('The average of 350 days, and that times 1.6, 2, 3, 5, 8, 13 and 21. Each peak it was made from reached a lower one.')], on(day(2019, 6, 17), 'Philip Swift'), ORANGE, x2, x => { const c = x.days.c, s = sma(c, 350); return { lines: [1, 1.6, 2, 3, 5, 8, 13, 21].map((k, i) => ({ key: `golden${i || ''}`, name: k === 1 ? t('350-day average') : `×${k}`, data: times(s, k), dashed: i > 0 })), read: ratio(c, s) }; }),
  made('ma2y', 'price', true, [], [() => t('Two-year multiplier'), () => t('2Y'), () => t('Is the price under its two-year average, or five times over it?'), () => t('The average of 730 days, and five times that.')], undated('Philip Swift'), PINK, x2, x => { const c = x.days.c, s = sma(c, 730); return { lines: [{ key: 'ma2y', name: t('Two-year average'), data: s }, { key: 'ma2y5', name: '×5', data: times(s, 5), dashed: true }], read: ratio(c, s) }; }),
  made('picycle', 'price', true, [], [() => t('Pi Cycle Top'), () => t('Pi Cycle'), () => t('Has the price risen so fast that a short average passes twice a long one?'), () => t('The average of 111 days against twice that of 350 days. At 1 they cross: it did so within five days of both highs of 2013, of that of 2017 and of April 2021, and not at those of November 2021 and October 2025. Only the one of April 2021 came after it was published.')], on(day(2019, 4), 'Philip Swift', 'month'), RED, num(2), x => { const c = x.days.c, a = sma(c, 111), b = times(sma(c, 350), 2); return { lines: [{ key: 'picycle', name: t('111-day average'), data: a }, { key: 'picycle2', name: t('350-day average ×2'), data: b, dashed: true }], read: ratio(a, b) }; }),
  made('rsiw', 'price', false, [], [() => t('Weekly RSI'), () => t('RSI W'), () => t('Have the last weeks mostly risen or mostly fallen?'), () => t('The relative strength index over 14 weeks: near 100 the rises far outweigh the falls, near 0 it is the other way round.')], OLD, VIOLET, num(0), x => stripOf(everyNth(x.days.c, 7, a => rsi(a, 14))), { marks: [30, 70] }),
  made('rsim', 'price', false, [], [() => t('Monthly RSI'), () => t('RSI M'), () => t('Have the last months mostly risen or mostly fallen?'), () => t('The relative strength index over 14 months of 30 days.')], OLD, VIOLET, num(0), x => stripOf(everyNth(x.days.c, 30, a => rsi(a, 14))), { marks: [30, 70] }),
  made('fall', 'price', false, [], [() => t('Fall from the high'), () => t('From high'), () => t('How far is the price below the highest it has been?'), () => t('The close against the highest price so far.')], OLD, RED, changeText, x => stripOf(fallFromHigh(x.days.h, x.days.c)), { marks: [-0.5] }),
  made('swing', 'price', false, [], [() => t('Volatility of a year'), () => t('Volatility'), () => t('How wildly has the price moved?'), () => t('The spread of the daily moves of the last 365 days, as a yearly rate.')], OLD, ORANGE, pct, x => stripOf(swing(x.days.c, 365))),
  made('pace', 'price', false, [], [() => t('Growth over four years'), () => t('4Y growth'), () => t('What has holding for four years paid per year?'), () => t('The price against the price 1,461 days before, as a yearly rate. Four years is one halving to the next, so it compares like with like.')], OLD, AQUA, changeText, x => stripOf(Float64Array.from({ length: x.days.n }, (_, i) => i >= 1461 ? (x.days.c[i]! / x.days.c[i - 1461]!) ** 0.25 - 1 : NaN)), { marks: [0] }),

  // ---- what the coins cost their holders -------------------------------------------------------------------------------------------
  costLine('realized', 'realized_price', [() => t('Realized price'), () => t('Realized'), () => t('What did the average coin cost when it last moved?'), () => t('Every coin at the price of the day it last moved, added up and divided by the coins there are.')], on(day(2018, 9, 23), 'Antoine Le Calvez, Nic Carter'), PINK),
  costLine('median', 'median_realized_price', [() => t('Median cost'), () => t('Median'), () => t('What did the coin in the middle cost?'), () => t('Half of all coins last moved at a lower price, half at a higher one. A few very old or very dear coins cannot pull it, as they pull the average.')], undated('Bitview'), AQUA),
  costLine('sthcost', 'sth_realized_price', [() => t('Cost of the recent buyers'), () => t('Recent cost'), () => t('What did the coins that moved in the last five months cost?'), () => t('The average price at which the coins younger than 150 days last moved.')], on(day(2020, 3), 'Glassnode', 'month'), ORANGE),
  costLine('lthcost', 'lth_realized_price', [() => t('Cost of the long holders'), () => t('Holders’ cost'), () => t('What did the coins that have lain for five months or more cost?'), () => t('The average price at which the coins older than 150 days last moved.')], on(day(2020, 3), 'Glassnode', 'month'), BLUE),
  costLine('tmm', 'true_market_mean', [() => t('True market mean'), () => t('True mean'), () => t('What did the coins that really trade cost?'), () => t('The cost of all coins less what miners were ever paid, over the coins that are active and not lost or asleep.')], COINTIME, GREEN),
  costLine('active', 'active_price', [() => t('Active price'), () => t('Active'), () => t('What did the active part of the supply cost?'), () => t('The realized price divided by liveliness, the share of all holding time that has been spent.')], COINTIME, VIOLET),
  costLine('vaulted', 'vaulted_price', [() => t('Vaulted price'), () => t('Vaulted'), () => t('What would the price be if only the sleeping coins counted?'), () => t('The realized price divided by the share of all holding time that has not been spent.')], COINTIME, RED),
  costLine('cointime', 'cointime_price', [() => t('Cointime price'), () => t('Cointime'), () => t('What is the price where holding time was actually spent?'), () => t('The dollar value of all the holding time moves have ever ended, divided by the holding time still stored.')], COINTIME, AQUA),
  costLine('balanced', 'balanced_price', [() => t('Balanced price'), () => t('Balanced'), () => t('What did the coins cost, less the value already spent?'), () => t('The realized price less the transferred price, the average price weighed by the holding time ended there.')], on(day(2019, 1), 'David Puell', 'year'), GOLD),
  costLine('delta', 'delta_price', [() => t('Delta price'), () => t('Delta'), () => t('What did the coins cost, less the average value of all days so far?'), () => t('The realized cap less the average of all market values so far, for each coin.')], undated(''), GREEN),
  costLine('cvdd', 'cvdd', [() => t('Value of days destroyed'), () => t('CVDD'), () => t('What floor do old coins leave when they change hands?'), () => t('The dollar value of the holding time ended by every move so far, divided by Bitcoin’s age and six million.')], on(day(2019, 1), 'Willy Woo', 'year'), BLUE),
  costLine('terminal', 'terminal_price', [() => t('Terminal price'), () => t('Terminal'), () => t('How high is the average price weighed by holding time, for all 21 million coins?'), () => t('The transferred price, which is the average price weighed by the holding time ended there, times 21.')], on(day(2021, 11, 5), 'Checkmate', 'by'), RED),
  made('mvrv', 'cost', false, ['mvrv'], [() => t('Market value to realized value'), () => t('MVRV'), () => t('How many times their cost are the coins worth?'), () => t('The price divided by the realized price: under 1 the average coin is at a loss.')], on(day(2018, 10, 2), 'Murad Mahmudov, David Puell'), PINK, x2, x => stripOf(x.chain('mvrv')), { log: true, marks: [1] }),
  made('mvrvz', 'cost', false, ['mvrv_z'], [() => t('MVRV Z-score'), () => t('MVRV-Z'), () => t('How far is the market value from the coins’ cost, against how much it has ever moved?'), () => t('The market value less the realized value, divided by the spread of the market value over all days so far.')], on(day(2018, 10, 9), 'Awe & Wonder'), PINK, num(2), x => stripOf(x.chain('mvrv_z').map(v => v > 60 ? NaN : v)), { marks: [0, 7] }),
  made('nupl', 'cost', false, ['nupl'], [() => t('Net unrealized profit and loss'), () => t('NUPL'), () => t('What part of the market value is profit nobody has taken?'), () => t('The profit of the coins above their cost less the loss of those below it, as a share of the market value.')], on(day(2019, 2, 20), 'Adamant Capital'), GREEN, changeText, x => stripOf(x.chain('nupl')), { marks: [0, 0.75] }),
  made('lossshare', 'cost', false, ['supply_in_profit_share'], [() => t('Coins at a loss'), () => t('At a loss'), () => t('What share of all coins last moved at a higher price than now?'), () => t('Coins counted, not dollars: every coin whose last move was above the price.')], undated(''), VIOLET, pct, x => stripOf(x.chain('supply_in_profit_share').map(v => 1 - v / 100)), { marks: [0.5] }),
  made('sth', 'cost', false, ['sth_mvrv'], [() => t('Recent buyers’ profit'), () => t('Recent buyers'), () => t('Are the people who bought in the last five months up or down?'), () => t('The price divided by the average cost of the coins younger than 150 days.')], on(day(2020, 3), 'Glassnode', 'month'), ORANGE, x2, x => stripOf(x.chain('sth_mvrv')), { log: true, marks: [1] }),
  made('lthmvrv', 'cost', false, ['lth_mvrv'], [() => t('Long holders’ profit'), () => t('Holders’ profit'), () => t('How far above their cost are the coins that have lain for long?'), () => t('The price divided by the average cost of the coins older than 150 days.')], on(day(2020, 3), 'Glassnode', 'month'), BLUE, x2, x => stripOf(x.chain('lth_mvrv')), { log: true, marks: [1] }),
  made('aviv', 'cost', false, ['aviv'], [() => t('Active value to investor value'), () => t('AVIV'), () => t('How far is the price from the cost of the coins that really trade?'), () => t('The price divided by the true market mean.')], COINTIME, GREEN, x2, x => stripOf(x.chain('aviv')), { log: true, marks: [1] }),

  // ---- who is moving coins ---------------------------------------------------------------------------------------------------------
  made('woke', 'moves', false, AGES, [() => t('Old coins moving'), () => t('Old coins'), () => t('How many coins that had lain for five years or more moved in the last month?'), () => t('The coins last moved five or more years before, added up over 30 days. A move is not a sale: people also change wallets.')], undated(''), GOLD, v => coinsText(v), x => stripOf(monthly(wokeBy(x))), { log: true }),
  made('lth', 'moves', false, ['lth_supply', 'circulating_supply'], [() => t('Coins held for long'), () => t('Held long'), () => t('What share of all coins has not moved for five months?'), () => t('The coins older than 150 days, against all there are.')], on(day(2020, 3), 'Glassnode', 'month'), BLUE, pct, x => stripOf(ratio(x.chain('lth_supply'), x.chain('circulating_supply')))),
  made('sopr', 'moves', false, ['sopr_1w'], [() => t('Profit of the coins that move'), () => t('SOPR'), () => t('Do people who move coins do so at a gain or at a loss?'), () => t('What the coins moved in a week were worth, divided by what they had cost.')], on(day(2019, 4, 25), 'Renato Shirakashi'), GREEN, num(3), x => stripOf(x.chain('sopr_1w')), { marks: [1] }),
  made('sthsopr', 'moves', false, ['sth_sopr_1w'], [() => t('Profit of recent buyers who move'), () => t('Recent SOPR'), () => t('Do the recent buyers let go at a gain or at a loss?'), () => t('Of the coins moved in a week, those that had lain for under 150 days: what they were worth, divided by what they had cost.')], on(day(2020, 3), 'Glassnode', 'month'), ORANGE, num(3), x => stripOf(x.chain('sth_sopr_1w')), { marks: [1] }),
  made('lthsopr', 'moves', false, ['lth_sopr_1w'], [() => t('Profit of long holders who move'), () => t('Holders’ SOPR'), () => t('Do the long holders let go at a gain or at a loss?'), () => t('Of the coins moved in a week, those that had lain for more than 150 days: what they were worth, divided by what they had cost.')], on(day(2020, 3), 'Glassnode', 'month'), RED, x2, x => stripOf(x.chain('lth_sopr_1w')), { log: true, marks: [1] }),
  made('taken', 'moves', false, ['realized_profit_sum_24h', 'realized_loss_sum_24h'], [() => t('Gains against losses taken'), () => t('Gains taken'), () => t('Of all the gains and losses taken in a month, how much was gain?'), () => t('Coins that moved above their cost against coins that moved below it, in dollars of gain and of loss over 30 days.')], undated(''), AQUA, pct, x => { const p = monthly(x.chain('realized_profit_sum_24h')), l = monthly(x.chain('realized_loss_sum_24h')); return stripOf(zip(p, l, (a, b) => a / (a + b))); }, { marks: [0.5] }),
  made('liveliness', 'moves', false, ['liveliness'], [() => t('Liveliness'), () => t('Liveliness'), () => t('Are holders, as a whole, saving up or spending what they saved?'), () => t('The share of all holding time ever built up that has been ended by a move. It rises when old coins move and falls when coins rest.')], on(day(2018, 12, 29), 'Tamás Blummer'), VIOLET, num(3), x => stripOf(x.chain('liveliness'))),
  made('cdd', 'moves', false, ['coindays_destroyed', 'circulating_supply'], [() => t('Holding time ended'), () => t('Coin days'), () => t('How much holding time did the coins that moved bring to an end?'), () => t('The days that the coins moved in the last 30 days had lain, added up coin by coin and divided by all the coins there are: 10 is ten days for every coin.')], undated(''), PINK, num(2), x => stripOf(zip(monthly(x.chain('coindays_destroyed')), x.chain('circulating_supply'), (a, b) => a / b)), { log: true }),
  made('reserve', 'moves', false, ['reserve_risk'], [() => t('Reserve Risk'), () => t('Reserve Risk'), () => t('Is the price high for how firmly people hold?'), () => t('The price divided by the value of all the holding time people have chosen not to end.')], on(day(2019, 5, 30), 'Hans Hauge'), RED, v => v.toPrecision(2), x => stripOf(x.chain('reserve_risk')), { log: true }),
  made('rhodl', 'moves', false, ['rhodl_ratio'], [() => t('RHODL Ratio'), () => t('RHODL'), () => t('How much of the money in the market is days old, against a year or two?'), () => t('The cost of the coins last moved one to seven days ago against that of the coins one to two years old, weighed by Bitcoin’s age.')], undated('Philip Swift'), ORANGE, v => coinsText(v), x => stripOf(x.chain('rhodl_ratio')), { log: true }),
  made('exhaust', 'moves', false, ['seller_exhaustion'], [() => t('Seller exhaustion'), () => t('Exhaustion'), () => t('Are most coins at a loss while the price stands still?'), () => t('The share of coins in profit times the swing of the last 30 days: low when losses are wide and nobody moves.')], on(day(2021, 12, 30), 'Yassine Elmandjra, David Puell'), AQUA, num(3), x => stripOf(x.chain('seller_exhaustion').map(v => v > 0 ? v : NaN)), { log: true }),
  made('whales', 'moves', false, ['balance_1k_to_10k_btc_supply', 'balance_10k_to_100k_btc_supply', 'balance_over_100k_btc_supply', 'circulating_supply'], [() => t('Coins at the largest addresses'), () => t('Largest'), () => t('What share of all coins lies at addresses with a thousand or more?'), () => t('Addresses, not people: exchanges and funds hold the coins of many at a few.')], undated(''), BLUE, pct, x => stripOf(ratio(sum(['balance_1k_to_10k_btc_supply', 'balance_10k_to_100k_btc_supply', 'balance_over_100k_btc_supply'].map(a => x.chain(a))), x.chain('circulating_supply')))),
  made('small', 'moves', false, ['balance_10k_to_100k_sats_supply', 'balance_100k_to_1m_sats_supply', 'balance_1m_to_10m_sats_supply', 'balance_10m_to_100m_sats_supply', 'circulating_supply'], [() => t('Coins at small addresses'), () => t('Smallest'), () => t('What share of all coins lies at addresses with less than one?'), () => t('Addresses with 0.0001 to 1 bitcoin. Many small holders keep theirs at an exchange, which is not counted here.')], undated(''), GREEN, pct, x => stripOf(ratio(sum(['balance_10k_to_100k_sats_supply', 'balance_100k_to_1m_sats_supply', 'balance_1m_to_10m_sats_supply', 'balance_10m_to_100m_sats_supply'].map(a => x.chain(a))), x.chain('circulating_supply')))),
  made('nvt', 'moves', false, ['nvt_signal'], [() => t('NVT Signal'), () => t('NVT'), () => t('Is the network dear for the value it moves?'), () => t('The market value divided by the average value moved a day over 90 days.')], on(day(2018, 2), 'Dmitry Kalichkin', 'month'), GOLD, num(0), x => stripOf(x.chain('nvt_signal')), { log: true }),
  made('exposed', 'moves', false, ['exposed_address_supply', 'circulating_supply'], [() => t('Coins with a known key'), () => t('Known key'), () => t('What share of all coins could a quantum computer one day reach first?'), () => t('Coins at addresses whose public key can be read on the chain. No machine today can turn that into the private key.')], undated('Bitview'), RED, pct, x => stripOf(ratio(x.chain('exposed_address_supply'), x.chain('circulating_supply')))),

  // ---- the miners ------------------------------------------------------------------------------------------------------------------
  made('thermo', 'miners', true, ['thermo_cap', 'circulating_supply'], [() => t('Thermocap'), () => t('Thermocap'), () => t('How many times all that miners were ever paid in new coins is Bitcoin worth?'), () => t('The new coins miners were paid for every block, each at the price of its day, added up and divided by the coins there are; the fees they earned are not in it. The line is drawn through today’s price: wherever the price stood above it, Bitcoin was dearer in this measure than now. Drag its tag to any multiple.')], undated('Nic Carter'), GOLD, x2, x => lineOf('thermo', t('Thermocap'), ratio(x.chain('thermo_cap'), x.chain('circulating_supply')), x), { through: true }),
  made('puell', 'miners', false, ['puell_multiple'], [() => t('Puell Multiple'), () => t('Puell'), () => t('Do miners earn more or less than they did over the last year?'), () => t('The dollars miners were paid in new coins in a day, divided by the average day of the last 365.')], on(day(2019, 4), 'David Puell', 'month'), ORANGE, x2, x => stripOf(sma(x.chain('puell_multiple'), 7)), { log: true, marks: [0.5, 4] }),
  made('hash', 'miners', false, ['hashrate'], [() => t('Hash Ribbons'), () => t('Hash Ribbons'), () => t('Are miners switching machines off?'), () => t('The average computing power of 30 days divided by that of 60. Under 1, more machines are being switched off than on.')], on(day(2019, 10, 30), 'Charles Edwards'), GREEN, num(3), x => { const h = x.chain('hashrate'); return stripOf(ratio(sma(h, 30), sma(h, 60))); }, { marks: [1] }),
  made('hashrate', 'miners', false, ['hashrate'], [() => t('Computing power'), () => t('Hash rate'), () => t('How much computing power guards the network?'), () => t('Hashes a second, averaged over 14 days.')], OLD, VIOLET, hashes, x => stripOf(sma(x.chain('hashrate'), 14)), { log: true }),
  made('hashprice', 'miners', false, ['hash_price'], [() => t('Pay for computing power'), () => t('Hash price'), () => t('What does a unit of computing power earn a day?'), () => t('The dollars miners are paid a day for each petahash a second.')], undated('Luxor'), PINK, v => `$${coinsText(v)}`, x => stripOf(sma(x.chain('hash_price'), 7)), { log: true }),
  made('fees', 'miners', false, ['fees_usd', 'coinbase_usd'], [() => t('Fees in miners’ pay'), () => t('Fees'), () => t('What part of their pay do miners get from the people who send coins?'), () => t('Fees as a share of all that miners were paid, over 30 days.')], OLD, BLUE, pct, x => stripOf(zip(monthly(x.chain('fees_usd')), monthly(x.chain('coinbase_usd')), (a, b) => a / b)), { log: true }),

  // ---- long-run curves -------------------------------------------------------------------------------------------------------------
  made('power', 'curves', true, ['burger_power_law', 'burger_power_law_floor'], [() => t('Power law'), () => t('Power law'), () => t('Where is the price against the one curve that runs through all of its past?'), () => t('A curve in which the price grows with a power of Bitcoin’s age, and its floor. Fitted to the past: it says how the price grew, not that it must.')], on(day(2019, 9), 'Harold Christopher Burger', 'month'), VIOLET, x2, x => lineOf('power', t('Power law'), x.chain('burger_power_law'), x, [{ key: 'power2', name: t('Its floor'), data: x.chain('burger_power_law_floor'), dashed: true }])),
  made('floors', 'curves', true, ['mooij_power_law_floor', 'sminston_power_law_floor'], [() => t('Power-law floors'), () => t('Floors'), () => t('Where do two other power laws put the floor?'), () => t('Two floors fitted later by other authors.')], undated('Alexander Mooij, Sminston With'), BLUE, x2, x => lineOf('floors', t('Floor by Mooij'), x.chain('mooij_power_law_floor'), x, [{ key: 'floors2', name: t('Floor by Sminston'), data: x.chain('sminston_power_law_floor'), dashed: true }])),
  made('rainbow', 'curves', true, ['rainbow_lowest_band'], [() => t('Rainbow'), () => t('Rainbow'), () => t('In which colour of a nine-band curve does the price stand?'), () => t('A curve that grows with the logarithm of Bitcoin’s age and eight bands above it, each about a third higher than the last. Begun as a joke and refitted several times since.')], on(day(2014, 10, 22), 'trolololo, azop'), AQUA, bandText, x => ({ ...lineOf('rainbow', t('Rainbow, lowest band'), x.chain('rainbow_lowest_band'), x), bands: Array.from({ length: 10 }, (_, k) => BAND ** k) })),
  costLine('s2f', 'stock_to_flow_price', [() => t('Stock-to-flow'), () => t('Stock-to-flow'), () => t('What price would scarcity alone give?'), () => t('A price from the coins there are divided by the coins mined a year. Until 2021 the price stayed near it; since then it has fallen further and further below. Kept here as a warning about curves.')], on(day(2019, 3, 22), 'PlanB'), RED, 'curves'),
  made('ahr999', 'curves', false, [], [() => t('AHR999 index'), () => t('AHR999'), () => t('Is it cheap for someone who buys a little every day?'), () => t('The price against the average cost of buying every day for 200 days, times the price against a growth curve fitted to Bitcoin’s age. Its author drew lines at 0.45 and 1.2.')], on(day(2019, 11, 21), 'ahr999'), GREEN, num(2), x => { const c = x.days.c, cost = sma(c.map(v => 1 / v), 200).map(v => 1 / v), born = Date.UTC(2009, 0, 3); return stripOf(c.map((v, i) => (v / cost[i]!) * (v / 10 ** (5.84 * Math.log10((x.days.from - born) / DAY + i) - 17.01)))); }, { log: true, marks: [0.45, 1.2], btc: true }),
];

const byId = new Map(INDICATORS.map(i => [i.id, i]));
export const indicator = (id: string): Indicator | null => byId.get(id) ?? null;
/** Whether a coin has what an indicator needs: only Bitcoin's chain is read. */
export const hasFor = (i: Indicator, coin: string): boolean => coin === 'BTC' || (!i.chain.length && !i.btc);

/** Readings that say nothing of the price by themselves, however rare: how much is moving, how long coins are held, how much power there is. */
export const NEUTRAL_IDS: readonly string[] = ['swing', 'woke', 'lth', 'liveliness', 'cdd', 'exhaust', 'whales', 'small', 'exposed', 'hash', 'hashrate', 'hashprice', 'fees'];
const NEUTRAL: ReadonlySet<string> = new Set(NEUTRAL_IDS);
/** Which way a high reading leans: 1 where it says the price stands high, -1 where it says low, 0 where it says neither. */
export const leansOf = (id: string): -1 | 0 | 1 => NEUTRAL.has(id) ? 0 : id === 'lossshare' ? -1 : 1;

/** The place among a coin's days of the day a rule was published: 0 for one older than the coin, -1 where no date is known. */
export function sinceDay(i: Indicator, days: Days): number { const { at, sure } = i.since; return sure === 'none' || at === null ? -1 : Math.max(0, Math.round((at - days.from) / DAY)); }
/** A line's reading said with the price: "$49.7K · price at ×0.97 of it". */
export const lineSays = (p: number, k: number): string => t('{price}, the price is at {k} of it', { price: macroPrice(p), k: multipleText(k) });
