import assert from 'node:assert/strict';
import test from 'node:test';

import { bandNets, bandWidth, couldStand, ordersStand, rowSums, sameSums, slotName, slotOf, trackNets } from '../src/app/cvd/row-sums.ts';
import { rowNote } from '../src/app/cvd/row-note.ts';
import { rowPick } from '../src/app/cvd/row-pick.ts';
import type { SizeBars } from '../src/app/cvd/sizes.ts';
import { FlowTrack } from '../src/app/cvd/track.ts';
import { placeSums } from '../src/app/panes/row-marks.ts';
import type { FlowLit } from '../src/app/size-history/chart-link.ts';
import { FlowSeries } from '../src/shared/flow.ts';
import { SIZE_EDGES } from '../src/shared/footprint.ts';

const M = 60_000, H = 60 * M, DAY0 = 20_000 * 24 * H;
/** A bar that bought and sold these dollars in each size box. */
const bar = (buy: Record<number, number>, sell: Record<number, number>) => {
  const boxes = (of: Record<number, number>): number[] => SIZE_EDGES.map((_, i) => of[i] ?? 0);
  return { stats: { buyN: 1, sellN: 1, buy: boxes(buy), sell: boxes(sell), v: 2 } };
};
const bars = (held: [number, ReturnType<typeof bar> | { stats: null }][]): SizeBars => ({ bars: new Map(held) as unknown as SizeBars['bars'], answered: { from: DAY0, to: DAY0 + 24 * H } });

test('a slot is the shortest round length of whole bars wide enough to be seen', () => {
  assert.equal(slotOf(5 * M, 3 * 24 * H / 1300), 15 * M, 'three days on Karl\'s map');
  assert.equal(slotOf(M, M / 20), M, 'zoomed in: a bar\'s own length');
  assert.equal(slotOf(15 * M, 12 * M), H, 'whole bars');
  assert.equal(slotOf(4 * H, 40 * H), 24 * H, 'a day at the most');
  assert.deepEqual([slotName(20 * M), slotName(H), slotName(4 * H), slotName(24 * H)], ['20m', '1h', '4h', '1d']);
});

test('a size\'s band is what it bought less what it sold in each slot, both kinds of market added up', () => {
  const spot = bars([[DAY0, bar({ 3: 300 }, { 4: 100 })], [DAY0 + 5 * M, bar({}, { 3: 50 })], [DAY0 + 20 * M, { stats: null }]]), perp = bars([[DAY0, bar({ 0: 10 }, { 3: 500 })], [DAY0 + 25 * M, bar({ 4: 700 }, {})]]);
  const nets = bandNets([spot, perp], 5 * M, 20 * M, DAY0, DAY0 + 40 * M);
  assert.deepEqual([...nets.rows[2]!.net], [300 - 100 - 50 - 500, 700], '$100K-500K is boxes 3 and 4');
  assert.equal(nets.rows[2]!.gross, 300 + 100 + 50 + 500 + 700);
  assert.deepEqual([...nets.rows[0]!.net], [10, 0], 'and under $25K, which is recorded in no other way');
  const sums = rowSums(nets, 2, DAY0, DAY0 + 40 * M, t => 100 + (t - DAY0) / M, 'binance:BTCUSDT');
  assert.deepEqual(sums.steps, [
    { t: DAY0 + 10 * M, id: 'binance:BTCUSDT', side: 'sell', price: 110, usd: 350, from: DAY0, to: DAY0 + 20 * M, p0: 100, p1: 120 },
    { t: DAY0 + 30 * M, id: 'binance:BTCUSDT', side: 'buy', price: 130, usd: 700, from: DAY0 + 20 * M, to: DAY0 + 40 * M, p0: 120, p1: 140 },
  ], 'one after the other, each along the price of its slot');
  assert.equal(rowSums(nets, 2, DAY0, DAY0 + 40 * M, () => NaN, 'x').steps.length, 0, 'no price known: no place on the map');
  assert.deepEqual(rowSums(nets, 2, DAY0, DAY0 + 40 * M, t => t < DAY0 + 5 * M ? NaN : 7, 'x').steps.map(s => [s.p0, s.price, s.p1]), [[7, 7, 7], [7, 7, 7]], 'known from a little later: level until there');
  // The stretch begins and ends inside slots: the band is drawn over what it holds of them.
  assert.deepEqual(rowSums(bandNets([perp], 5 * M, 20 * M, DAY0 + 22 * M, DAY0 + 32 * M), 2, DAY0 + 22 * M, DAY0 + 32 * M, () => 1, 'x').steps.map(d => [d.from, d.t, d.to, d.usd]), [[DAY0 + 22 * M, DAY0 + 27 * M, DAY0 + 32 * M, 700]]);
});

test('in a replay a bar still under way is left out: it holds what came after', () => {
  const held = bars([[DAY0, bar({ 5: 900 }, {})], [DAY0 + 5 * M, bar({}, { 5: 100 })]]), net = (replay: boolean): number => bandNets([held], 5 * M, 10 * M, DAY0, DAY0 + 7 * M, replay).rows[3]!.net[0]!;
  assert.deepEqual([net(false), net(true)], [800, 900]);
});

test('one scale for every row of the view, the few widest of all cut to one width', () => {
  const held = bars(Array.from({ length: 100 }, (_, i) => [DAY0 + i * 5 * M, bar({ 0: 100 + i, 7: i === 50 ? 1e9 : 0 }, {})]));
  const nets = bandNets([held], 5 * M, 5 * M, DAY0, DAY0 + 500 * M), small = rowSums(nets, 0, DAY0, DAY0 + 500 * M, () => 1, 'x'), large = rowSums(nets, 5, DAY0, DAY0 + 500 * M, () => 1, 'x');
  assert.equal(small.most, large.most, 'the same money is as wide in every row');
  assert.ok(small.most < 200, 'not judged against the one flush');
  assert.equal(bandWidth(1e9, small.most), bandWidth(small.most, small.most), 'which is drawn at the full width');
  assert.ok(Math.abs(bandWidth(50, 100) - bandWidth(100, 100) / 2) < 1e-9, 'half the money is half as wide');
  assert.ok(bandWidth(0.01, 100) >= 1.5 && bandWidth(0.01, 100) < 2, 'and a slot where the two sides traded about the same is a line');
});

test('markets added up read their running deltas, and nothing from before they were held', () => {
  const series = new FlowSeries(), s0 = DAY0 / 1000;
  for (let i = 0; i < 1200; i++) series.set(s0 + i, i < 600 ? 10 : 0, i < 600 ? 4 : 5, 100);
  const track = new FlowTrack(series, undefined), nets = trackNets([[track], [track, track]], 10 * M, DAY0 - 10 * M, DAY0 + 20 * M);
  assert.deepEqual([...nets.rows[0]!.net], [0, 3600, -3000]);
  assert.deepEqual([...nets.rows[1]!.net], [0, 7200, -6000]);
  assert.equal(nets.rows[0]!.gross, null);
});

test('a size row is drawn as orders only where those read are a third of what it traded, and stays so a little below', () => {
  // Karl's chart, 2026-12-17: three days of $100K-500K are some $25B, and an answer of 5,000 orders at most $2.5B of it.
  assert.equal(couldStand(25e9, 5_000 * 500_000), false, 'not even asked for');
  assert.equal(couldStand(11e9, 5_000 * 1_000_000), true, '$500K-1M, some $11B, may fit');
  assert.equal(couldStand(1e9, Infinity), true);
  assert.deepEqual([ordersStand(9e9, 3e9, 5000), ordersStand(9e9, 2.9e9, 5000), ordersStand(0, 0, 0), ordersStand(null, 1, 1), ordersStand(null, 0, 0)], [true, false, false, true, false]);
  // The map moves and the share with it: no going back and forth at the edge.
  assert.deepEqual([ordersStand(9e9, 2.9e9, 5000, true), couldStand(9e9, 2.9e9, true), ordersStand(9e9, 2.2e9, 5000, true)], [true, true, false]);
});

test('the same band is the same object to the map, and any difference is another', () => {
  const nets = bandNets([bars([[DAY0, bar({ 0: 5 }, {})]])], 5 * M, 5 * M, DAY0, DAY0 + 5 * M), of = (price: number) => rowSums(nets, 0, DAY0, DAY0 + 5 * M, () => price, 'x');
  assert.ok(sameSums(of(1), of(1))); assert.ok(!sameSums(of(1), of(2))); assert.ok(!sameSums(null, of(1)));
});

test('the band is placed along the price, and counted where it is out of view', () => {
  const step = (from: number, price: number, side: 'buy' | 'sell', usd: number) => ({ t: from + 5, id: 'x', side, price, usd, from, to: from + 10, p0: price - 1, p1: price + 1 });
  const found = placeSums({ most: 4, steps: [step(-20, 50, 'buy', 4), step(-5, 50, 'buy', 4), step(10, 500, 'sell', 1), step(90, 50, 'sell', 1)] }, { w: 100, h: 100, x: t => t, y: p => p, until: 92 });
  assert.deepEqual(found.marks.map(m => [m.band, m.r * 2, m.print!.side]), [[[-5, 49, 5, 51], bandWidth(4, 4), 'buy']], 'a slot half in view is drawn');
  assert.equal(found.of, 2, 'none past a replay\'s moment');
});

test('the box says what the band is, why there are no single orders, and how to see them', () => {
  const row = { key: 'size|BTC', min: 100_000, max: 500_000, ids: ['x'], orders: true }, at = { from: DAY0, end: DAY0 + H, to: Infinity, whole: true };
  const lit = (why: 'small' | 'many' | 'none', state: FlowLit['state'] = 'ready'): FlowLit => ({ shown: 3, of: 3, more: false, away: false, hidden: null, state, row: { floor: 0, shorter: false, sums: { slotMs: 20 * M, why } } });
  const said = (pick = rowPick(null, row, at), l = lit('many'), follows = true): string[] => rowNote({ pick, lit: l, follows }).map(x => x.text);
  assert.deepEqual(said(), ['The band on the chart adds up these orders, 20m at a time: its colour is the side that traded more, its width by how much.', 'Too many here to show one by one: zoom in to see the orders themselves.']);
  assert.match(said(undefined, undefined, false)[1]!, /choose a shorter span/);
  assert.match(said(undefined, lit('many', 'failed'))[1]!, /could not be read/);
  assert.match(said(undefined, lit('many', 'reading'))[1]!, /Reading/);
  assert.deepEqual(said(rowPick(null, { ...row, min: 0, max: 25_000, orders: false }, at), lit('small'))[1], 'Orders under $25K are not recorded one by one.');
  assert.deepEqual(said(rowPick(null, { ...row, key: 'venue|BTC', min: 25_000, max: Infinity }, at), lit('none'))[1], 'None of its orders here reached $25K, the smallest recorded one by one.');
  assert.deepEqual(said(rowPick(null, { ...row, key: 'all|BTC', min: 0, max: Infinity, orders: false }, at), lit('small')), ['The band on the chart adds up everything traded, 20m at a time: its colour is the side that traded more, its width by how much.']);
});
