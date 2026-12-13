import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { byStretch, GROUP_BUBBLES_ID, GroupBubbles, isEveryone, judge as judgeIn, litCounts, litLines, litText, wholeMinutes, type MinuteSource } from '../src/app/positions/group-bubbles.ts';
import { LiveFlows, ZERO_CELL, type LiveCell, type LiveFlowDataView, type LiveFlowPick, type LiveFlowRow } from '../src/app/live-flows.ts';
import { flowLanes, inLane, laneAt, laneBoxes } from '../src/app/live-lanes.ts';
import { paintGroupStrip } from '../src/app/positions/group-strip.ts';
import { PALETTES } from '../src/app/theme.ts';
import type { LiqAnswer } from '../src/app/liq-history.ts';
import { readWhole, withMore, type Print } from '../src/app/prints.ts';

const MIN = 60_000, T = 1_790_000_000_000 - 1_790_000_000_000 % MIN;

/** Bought and sold by each of the eight bands, and by the takers in none (made-up figures). */
const bought = (usd: number): LiveCell => [usd, 0, 0, 0, 0, 0], sold = (usd: number): LiveCell => [0, usd, 0, 0, 0, 0];
const row = (t: number, pnl: readonly LiveCell[], other: LiveCell = ZERO_CELL, o: Partial<LiveFlowRow> = {}): LiveFlowRow => {
  const full = Array.from({ length: 8 }, (_, i) => pnl[i] ?? ZERO_CELL), all = [...full, other].reduce<number[]>((a, c) => a.map((v, i) => v + c[i]!), [0, 0, 0, 0, 0, 0]) as unknown as LiveCell;
  return { t, coverMs: MIN, price: 100_000, all, pnl: full, pnlOther: other, size: full, sizeOther: other, makers: null, ...o };
};
const order = (usd: number, o: Partial<Print> = {}): Print => ({ t: T + 1_000, id: GROUP_BUBBLES_ID, side: 'buy', price: 100_000, usd, ...o });
/** An order against the row of its own minute alone. */
const judge = (p: Print, r: LiveFlowRow | undefined, pick: LiveFlowPick) => judgeIn(p, new Map(r ? [[Math.floor(p.t / MIN) * MIN, r]] : []), pick);
const band = (index: number, split: 'pnl' | 'size' = 'pnl'): LiveFlowPick => ({ kind: 'band', split, key: `${split}${index}`, index });
const OTHER: LiveFlowPick = { kind: 'other', split: 'pnl' }, PLUS: LiveFlowPick = { kind: 'preset', group: 'profitable' }, MINUS: LiveFlowPick = { kind: 'preset', group: 'losing' }, ALL: LiveFlowPick = { kind: 'preset', group: 'all' };

test('an order is held against its own minute and side: theirs, possibly theirs, not theirs', () => {
  const r = row(T, [bought(500_000), bought(90_000), sold(900_000)], bought(5_000));
  assert.deepEqual(judge(order(400_000), r, band(0)), { is: 'sure', why: 'most' }, 'everyone else bought less than half of it');
  assert.deepEqual(judge(order(150_000), r, band(0)), { is: 'sure', why: 'one' }, 'no other group bought as much, though together more than half');
  assert.deepEqual(judge(order(80_000), r, band(0)), { is: 'could', why: 'others', groups: 1 }, 'another group bought as much');
  assert.deepEqual(judge(order(80_000), r, band(1)), { is: 'could', why: 'others', groups: 1 });
  assert.deepEqual(judge(order(150_000), r, band(1)), { is: 'not', why: 'less' });
  assert.deepEqual(judge(order(150_000), r, band(2)), { is: 'not', why: 'less' }, 'its sales say nothing of a buy');
  assert.deepEqual(judge(order(800_000, { side: 'sell' }), r, band(2)), { is: 'sure', why: 'most' });
});

test('the traders in no group count as one more: an order may be theirs, and their lane lights as any other', () => {
  const r = row(T, [bought(200_000)], bought(300_000));
  assert.deepEqual(judge(order(150_000), r, band(0)), { is: 'could', why: 'others', groups: 1 });
  assert.deepEqual(judge(order(250_000), r, OTHER), { is: 'sure', why: 'one' });
  assert.deepEqual(judge(order(250_000), r, band(0)), { is: 'not', why: 'less' });
  // The makers the recorder could name are theirs too (`cellOfGroup`).
  assert.equal(judge(order(250_000), row(T, [bought(200_000)], bought(100_000), { makers: bought(200_000) }), OTHER).is, 'sure');
});

/* By account size: whole stretches of a quarter of an hour, never an order (Karl, 2026-12-12). */
const Q = 15 * MIN, Q0 = Math.ceil(T / Q) * Q, SIZE_OTHER: LiveFlowPick = { kind: 'other', split: 'size' };
const sizePicks: readonly LiveFlowPick[] = [...Array.from({ length: 8 }, (_, i) => band(i, 'size')), SIZE_OTHER];
/** Fifteen whole minutes from `from`: what each band (and the traders in none, the ninth) bought and sold in each. */
const stretch = (from: number, of: (minute: number) => { bought?: readonly number[]; sold?: readonly number[] }): LiveFlowRow[] => Array.from({ length: 15 }, (_, m) => {
  const { bought: b = [], sold: s = [] } = of(m), cells = Array.from({ length: 9 }, (_, i): LiveCell => [b[i] ?? 0, s[i] ?? 0, 0, 0, 0, 0]);
  return row(from + m * MIN, cells.slice(0, 8), cells[8]!);
});
const held = (rows: readonly LiveFlowRow[]): Map<number, LiveFlowRow> => new Map(rows.map(x => [x.t, x]));

test('a group by account size lights the stretch it did most of, every order of that side alike, and no other', () => {
  const rows = held(stretch(Q0, () => ({ bought: [60_000, 50_000], sold: [10_000, 90_000] }))), lit = { is: 'could', why: 'stretch' }, quiet = { is: 'not', why: 'quiet' };
  for (const usd of [25_000, 55_000, 400_000]) for (const at of [0, 7 * MIN + 12_000, Q - 1]) {
    assert.deepEqual(judgeIn(order(usd, { t: Q0 + at }), rows, band(0, 'size')), lit, 'whatever its size and its minute');
    assert.deepEqual(judgeIn(order(usd, { t: Q0 + at }), rows, band(1, 'size')), quiet);
    assert.deepEqual(judgeIn(order(usd, { t: Q0 + at, side: 'sell' }), rows, band(1, 'size')), lit);
  }
  assert.deepEqual(judgeIn(order(50_000, { t: Q0 }), held(stretch(Q0, () => ({ bought: [50_000, 50_000] }))), band(0, 'size')), quiet, 'half is not most');
  assert.deepEqual(judgeIn(order(50_000, { t: Q0 }), held(stretch(Q0, () => ({ bought: [10_000, 0, 0, 0, 0, 0, 0, 0, 40_000] }))), SIZE_OTHER), lit, 'the traders in no group too');
  assert.equal(judgeIn(order(50_000, { t: Q0, id: 'binance:BTCUSDT' }), rows, band(0, 'size')).why, 'venue');
  // The same trades by all-time profit are matched to their minute, as ever.
  assert.deepEqual(judgeIn(order(55_000, { t: Q0 }), rows, band(0)), { is: 'sure', why: 'one' });
  assert.deepEqual([byStretch(band(0, 'size')), byStretch(SIZE_OTHER), byStretch(band(0)), byStretch(OTHER), byStretch(PLUS), byStretch(null)], [true, true, false, false, false, false]);
});

test('a stretch where one order could be told to be the group\'s is not lit, and nothing says that it is another reason', () => {
  // One minute of $2M against $1.4M by everyone else in the whole stretch: an order of $1.8M there could be nobody else's.
  const one = held(stretch(Q0, m => ({ bought: [m === 4 ? 2_000_000 : 10_000, 100_000] }))), none = held(stretch(Q0, () => ({ bought: [10_000, 100_000] })));
  for (const usd of [25_000, 1_800_000]) assert.deepEqual(judgeIn(order(usd, { t: Q0 + 4 * MIN }), one, band(0, 'size')), judgeIn(order(usd, { t: Q0 + 4 * MIN }), none, band(0, 'size')));
  const big = order(1_800_000, { t: Q0 + 4 * MIN }), box = (rows: Map<number, LiveFlowRow>): string[] => litLines(big, band(0, 'size'), judgeIn(big, rows, band(0, 'size'))).map(l => l.text);
  assert.deepEqual(box(one), box(none));
  // The same two millions over the stretch: no order can be more than everyone else's together.
  assert.equal(judgeIn(big, held(stretch(Q0, () => ({ bought: [150_000, 100_000] }))), band(0, 'size')).why, 'stretch');
});

test('a stretch short of a minute, or still under way, says nothing: a part of one would be a finer stretch', () => {
  const rows = stretch(Q0, () => ({ bought: [60_000, 50_000] }));
  for (const gone of [0, 8, 14]) assert.deepEqual(judgeIn(order(50_000, { t: Q0 + 3 * MIN }), held(rows.filter((_, m) => m !== gone)), band(0, 'size')), { is: 'unknown', why: 'open' });
  assert.deepEqual(judgeIn(order(50_000, { t: Q0 + 3 * MIN }), new Map(), band(0, 'size')), { is: 'unknown', why: 'open' });
});

test('over any minutes: one answer for all of a stretch\'s buys and one for its sells, never about an order, and none that only the group can have placed is lit', () => {
  let seed = 7; const rnd = (): number => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
  let lit = 0, dropped = 0;
  for (let n = 0; n < 400; n++) {
    const lead = Math.floor(rnd() * 9), k = rnd() * 12, burst = rnd() < 0.5 ? Math.floor(rnd() * 15) : -1;
    const of = (m: number): number[] => Array.from({ length: 9 }, (_, i) => Math.round(1e5 * rnd() ** 3 * (i === lead ? k * (m === burst ? 25 : 1) : 1)));
    const rows = stretch(Q0, m => ({ bought: of(m), sold: of(m) })), minutes = held(rows);
    for (const pick of sizePicks) for (const side of ['buy', 'sell'] as const) {
      const orders = Array.from({ length: 8 }, () => order(Math.round(25_000 + rnd() ** 4 * 5e6), { t: Q0 + Math.floor(rnd() * Q), side })), said = orders.map(p => judgeIn(p, minutes, pick));
      assert.equal(new Set(said.map(v => `${v.is} ${v.why}`)).size, 1);
      assert.ok(['stretch', 'quiet'].includes(said[0]!.why) && said[0]!.groups === undefined);
      const cells = rows.map(r => [...r.size, r.sizeOther].map(c => c[side === 'buy' ? 0 : 1])), at = pick.kind === 'band' ? pick.index : 8;
      const own = cells.reduce((a, c) => a + c[at]!, 0), all = cells.reduce((a, c) => a + c.reduce((x, y) => x + y, 0), 0), top = Math.max(...cells.map(c => c[at]!));
      if (said[0]!.why === 'stretch') { lit++; assert.ok(own > all / 2); assert.ok(top <= all - own, 'the largest order it can have placed, anyone else can have placed too'); }
      else if (own > all / 2) dropped++;
    }
  }
  assert.ok(lit > 50 && dropped > 50, `${lit} lit, ${dropped} left dark`);
});

test('by account size a bar is the whole stretches it is in, pointed at or clicked, at any zoom', () => {
  const rows = [...stretch(Q0, () => ({ bought: [60_000, 50_000] })), ...stretch(Q0 + Q, () => ({ bought: [10_000, 50_000] }))];
  const bubbles = new GroupBubbles({ historyVersion: 1, tailAt: null, dataView: () => ({ dayRows: rows, tailRows: [], tailAt: null }) as unknown as LiveFlowDataView });
  const pick = band(0, 'size'), orders = [0, 4, 9, 14, 15, 22].map(m => order(40_000, { t: Q0 + m * MIN + 500 }));
  for (const only of [false, true]) for (const [from, to] of [[4, 5], [5, 10], [0, 15], [14, 15]] as const) {
    bubbles.say('lanes', null, { pick, bar: { from: Q0 + from * MIN, to: Q0 + to * MIN }, only }); bubbles.refresh();
    assert.deepEqual(bubbles.bar, { from: Q0, to: Q0 + Q });
    assert.deepEqual(orders.map(p => bubbles.of(p).is), ['could', 'could', 'could', 'could', 'not', 'not']);
  }
  bubbles.say('lanes', null, { pick, bar: { from: Q0 + 10 * MIN, to: Q0 + 20 * MIN }, only: true });
  assert.deepEqual(bubbles.bar, { from: Q0, to: Q0 + 2 * Q }, 'a bar over two');
  assert.equal(bubbles.say('lanes', null, { pick, bar: { from: Q0 + 11 * MIN, to: Q0 + 12 * MIN }, only: true }), true);
  assert.equal(bubbles.say('lanes', null, { pick, bar: { from: Q0 + 12 * MIN, to: Q0 + 13 * MIN }, only: true }), false, 'the next minute of the stretch lights nothing else');
  bubbles.say('lanes', null, { pick: band(0), bar: { from: Q0 + 4 * MIN, to: Q0 + 5 * MIN }, only: true });
  assert.deepEqual(bubbles.bar, { from: Q0 + 4 * MIN, to: Q0 + 5 * MIN }, 'by all-time profit the bar itself');
});

test('the words for a group by account size never call an order its own', () => {
  const pick = band(0, 'size'), p = order(50_000, { t: Q0 + MIN }), counts = { orders: 30, sure: 0, could: 12, unknown: 3 };
  const line = litText(pick, 'ready', counts)!, dark = litText(pick, 'ready', { ...counts, could: 0 })!, open = litText(pick, 'ready', { orders: 3, sure: 0, could: 0, unknown: 3 })!;
  assert.match(line, /: 12\. They are everyone's in the 15-minute stretches/); assert.match(dark, /nothing lit on the chart\. By account size only whole 15-minute stretches/); assert.match(open, /have not ended yet/);
  const boxes = (['stretch', 'quiet', 'open'] as const).flatMap(why => (['buy', 'sell'] as const).flatMap(side => litLines({ ...p, side }, pick, { is: why === 'stretch' ? 'could' : why === 'quiet' ? 'not' : 'unknown', why })));
  assert.equal(boxes.length, 12); assert.ok(boxes.every(l => !l.bold));
  assert.ok(boxes.some(l => /more than half of the selling from \d\d:\d\d to \d\d:\d\d\. Which orders were its own is not said/.test(l.text)));
  for (const text of [line, dark, open, ...boxes.map(l => l.text)]) assert.doesNotMatch(text, /theirs|possibly|no other group/i);
});

test('+PnL and −PnL are four groups together: an order is held against the sum, and against each of them', () => {
  const r = row(T, [bought(100_000), bought(100_000), ZERO_CELL, ZERO_CELL, bought(60_000)]);
  assert.deepEqual(judge(order(90_000), r, PLUS), { is: 'sure', why: 'one' }, 'two groups could have, both of +PnL');
  assert.deepEqual(judge(order(90_000), r, MINUS), { is: 'not', why: 'less' });
  assert.deepEqual(judge(order(50_000), r, PLUS), { is: 'could', why: 'others', groups: 1 });
  // Together enough, none of them alone: filled in one piece it was one trader's, so none of theirs; in several it may be a few traders'.
  const thin = row(T, [bought(100_000), bought(100_000), ZERO_CELL, ZERO_CELL, bought(100_000)]);
  assert.deepEqual(judge(order(150_000), thin, PLUS), { is: 'not', why: 'each' });
  assert.deepEqual(judge(order(150_000, { n: 6, lo: 1, hi: 2 }), thin, PLUS), { is: 'could', why: 'each' });
});

test('Everyone is every order of Hyperliquid\'s, whatever its minute says; another exchange\'s is never matched', () => {
  assert.ok(isEveryone(ALL) && !isEveryone(PLUS) && !isEveryone(null));
  assert.deepEqual(judge(order(90_000), undefined, ALL), { is: 'sure', why: 'all' });
  for (const pick of [ALL, PLUS, band(0)]) assert.deepEqual(judge(order(90_000, { id: 'binance:BTCUSDT' }), row(T, [bought(1e6)]), pick), { is: 'unknown', why: 'venue' });
  assert.equal(judge(order(90_000, { id: 'hyperliquid:ETH-PERP' }), row(T, [bought(1e6)]), band(0)).why, 'venue', 'another coin\'s order neither');
});

test('rounding: a row a few dollars short of the order is the order\'s, and one that says too little says nothing', () => {
  assert.equal(judge(order(100_015), row(T, [bought(100_000)]), band(0)).is, 'sure');
  assert.equal(judge(order(100_050), row(T, [bought(100_000)]), band(0)).is, 'unknown', 'more than everyone traded: not the same trades');
  assert.deepEqual(judge(order(100_000), undefined, band(0)), { is: 'unknown', why: 'minute' });
});

test('which minutes an order can be held against: recorded whole and finished; the tail\'s word before the day file\'s', () => {
  const view = (o: Partial<LiveFlowDataView>): LiveFlowDataView => ({ dayRows: [], tailRows: [], tailAt: null, rollupRows: [], ...o });
  assert.equal(wholeMinutes(view({})).size, 0, 'nothing held');
  const whole = row(T, [bought(1)]), part = row(T + MIN, [bought(2)], ZERO_CELL, { coverMs: 40_000 });
  assert.deepEqual([...wholeMinutes(view({ dayRows: [whole, part] })).keys()], [T], 'a minute recorded in part is left out');
  // The tail at two seconds past the second minute's end: that minute is still being added to; at six it is done.
  const tail = [row(T, [bought(3)]), row(T + MIN, [bought(4)]), row(T + 2 * MIN, [bought(5)], ZERO_CELL, { coverMs: 2_000 })];
  assert.deepEqual([...wholeMinutes(view({ tailRows: tail, tailAt: T + 2 * MIN + 2_000 })).keys()], [T]);
  const held = wholeMinutes(view({ dayRows: [whole], tailRows: tail, tailAt: T + 2 * MIN + 6_000 }));
  assert.deepEqual([...held.keys()], [T, T + MIN]);
  assert.equal(held.get(T), tail[0], 'the tail\'s row, read later');
  // A minute the tail has in part (a restart) is not whole whatever the day file said of it.
  assert.equal(wholeMinutes(view({ dayRows: [whole], tailRows: [row(T, [bought(1)], ZERO_CELL, { coverMs: 20_000 })], tailAt: T + 5 * MIN })).size, 0);
});

/** A reader the test moves on by hand. */
class Flows implements MinuteSource {
  historyVersion = 1; tailAt: number | null = null; reads = 0;
  rows: LiveFlowRow[] = [];
  dataView(): LiveFlowDataView { this.reads++; return { dayRows: this.rows, tailRows: [], tailAt: this.tailAt, rollupRows: [] }; }
}

test('an order at a minute\'s edge is held against the minute it is in', () => {
  const flows = new Flows(), lit = new GroupBubbles(flows);
  flows.rows = [row(T, [bought(100_000)]), row(T + MIN, [ZERO_CELL, bought(100_000)])];
  lit.say('panel', { pick: band(0) }); lit.refresh();
  assert.equal(lit.of(order(90_000, { t: T + MIN - 1 })).is, 'sure');
  assert.equal(lit.of(order(90_000, { t: T + MIN })).is, 'not');
  assert.equal(lit.of(order(90_000, { t: T + 2 * MIN })).is, 'unknown');
});

test('one state for the pop-up and Market orders: what is pointed at before what is held, the pop-up before the lanes, and never unlit between two lanes', () => {
  const lit = new GroupBubbles(new Flows()), seen: (LiveFlowPick | null)[] = [];
  const say = (...a: Parameters<GroupBubbles['say']>): boolean => { const changed = lit.say(...a); if (changed) seen.push(lit.pick); return changed; };
  assert.equal(say('lanes', { pick: MINUS }), true);
  assert.equal(say('lanes', { pick: MINUS }), false, 'the same lane again asks for no drawing');
  assert.equal(say('lanes', { pick: OTHER }), true);
  assert.equal(say('lanes', null, { pick: PLUS }), true, 'the pointer gone: the lane locked');
  assert.equal(say('panel', null, { pick: band(3) }), true, 'a group chosen in the pop-up is held before it');
  assert.equal(say('lanes', { pick: ALL }, { pick: PLUS }), true, 'a lane pointed at goes before both');
  assert.equal(say('panel', { pick: band(5) }, null), true, 'and a row of the pop-up pointed at before the lane');
  assert.equal(say('panel', null), true);
  assert.equal(say('lanes', null, { pick: PLUS }), true);
  assert.equal(say('lanes', null), true);
  assert.deepEqual(seen, [MINUS, OTHER, PLUS, band(3), ALL, band(5), ALL, PLUS, null]);
});

test('a cell of one side lights that side alone; another bar of the same group asks for the pointer\'s layer only', () => {
  const flows = new Flows(), lit = new GroupBubbles(flows); let bars = 0; lit.onBar = () => { bars++; };
  flows.rows = [row(T, [[100_000, 100_000, 0, 0, 0, 0]])];
  lit.say('lanes', { pick: band(0), bar: { from: T, to: T + MIN } }); lit.refresh();
  assert.deepEqual([lit.of(order(90_000)).is, lit.of(order(90_000, { side: 'sell' })).is], ['sure', 'sure']);
  assert.equal(lit.say('lanes', { pick: band(0), bar: { from: T + MIN, to: T + 2 * MIN } }), false);
  assert.equal(bars, 1);
  assert.deepEqual(lit.bar, { from: T + MIN, to: T + 2 * MIN });
  assert.equal(lit.say('lanes', { pick: band(0), side: -1 }), true);
  const buy = order(90_000), verdict = lit.of(buy);
  assert.deepEqual([verdict, lit.of(order(90_000, { side: 'sell' })).is], [{ is: 'not', why: 'side' }, 'sure']);
  assert.deepEqual(litLines(buy, band(0), verdict), [], 'nothing is said of whose the other side\'s orders were');
  lit.say('lanes', { pick: ALL, side: 1 });
  assert.deepEqual([lit.of(buy).is, lit.of(order(1, { side: 'sell' })).is], ['sure', 'not'], 'Everyone\'s buys');
  assert.equal(lit.bar, null);
});

test('worked out once: neither a frame, nor the pointer, nor a reading of the tail inside a minute works an order out again', () => {
  const flows = new Flows(), lit = new GroupBubbles(flows);
  flows.rows = [row(T, [bought(100_000)])]; flows.tailAt = T + MIN + 10_000;
  lit.say('panel', { pick: band(0) });
  assert.equal(lit.stale, true);
  const first = lit.refresh(), print = order(90_000), verdict = lit.of(print);
  flows.tailAt += 10_000;
  assert.equal(lit.stale, false, 'the tail read again ten seconds later says nothing new of the minutes ended');
  assert.equal(lit.refresh(), first);
  assert.equal(lit.of(print), verdict);
  assert.equal(flows.reads, 1);
  flows.tailAt += MIN;
  assert.ok(lit.stale && lit.refresh() > first, 'a minute ended');
  flows.historyVersion++;
  assert.equal(lit.stale, true, 'a day file came');
  lit.say('panel', { pick: ALL });
  assert.equal(lit.stale, false, 'Everyone rests on no minute');
  lit.say('panel', null);
  assert.equal(lit.stale, false);
});

test('the line says what is drawn and never more', () => {
  const counts = (o: object): Parameters<typeof litText>[2] => ({ orders: 9, sure: 0, could: 0, unknown: 0, ...o });
  assert.match(litText(band(0), 'off', counts({ sure: 3 }))!, /^Trades is off/);
  assert.match(litText(band(0), 'failed', null)!, /could not be read/);
  assert.match(litText(band(0), 'failed', counts({ unknown: 9 }))!, /could not be read/);
  assert.match(litText(band(0), 'failed', counts({ sure: 2, unknown: 5 }))!, /2 theirs, 0 possibly theirs, 5 not known/, 'one day\'s file missing: what the others light is said');
  assert.equal(litText(band(0), 'ready', null), null, 'nothing before the map has drawn this group');
  assert.match(litText(band(0), 'ready', counts({ orders: 0 }))!, /^None of Hyperliquid's market orders are drawn here/);
  assert.equal(litText(band(0), 'reading', counts({ unknown: 9 })), 'Reading this group\'s market orders…');
  assert.match(litText(band(0), 'ready', counts({ unknown: 9 }))!, /not recorded/);
  assert.match(litText(PLUS, 'ready', counts({}))!, /^\+PnL · none of the market orders on the chart\. Only Hyperliquid's/);
  assert.match(litText(OTHER, 'ready', counts({ sure: 2, could: 4 }))!, /^Unlabelled · market orders lit on the chart: 2 theirs, 4 possibly theirs\. Only/);
  assert.match(litText(MINUS, 'ready', counts({ sure: 2, could: 4, unknown: 1 }))!, /4 possibly theirs, 1 not known\./);
  assert.equal(litText(ALL, 'ready', counts({ sure: 9 })), 'Everyone · Hyperliquid\'s market orders stand out on the chart: 9.', 'no claim of a group');
});

test('the counts are of what the map drew, and a bubble\'s box says how it stands and why', () => {
  const flows = new Flows(), lit = new GroupBubbles(flows);
  flows.rows = [row(T, [bought(100_000), bought(60_000)])];
  lit.say('panel', { pick: band(0) }); lit.refresh();
  const prints = [order(90_000), order(50_000), order(90_000, { side: 'sell' }), order(90_000, { t: T + MIN }), order(90_000, { id: 'okx:BTC-USDT-SWAP' })];
  assert.deepEqual(litCounts(lit, prints.map(print => ({ print }))), { orders: 4, sure: 1, could: 1, unknown: 2 }, 'a sell no one made in that minute is not known');
  const said = (p: Print): string => litLines(p, band(0), lit.of(p)).map(l => l.text).join(' | ');
  assert.match(said(prints[0]!), /^Theirs \| No other group bought this much in that minute\.$/);
  assert.match(said(prints[1]!), /^Possibly theirs \| 1 other group bought at least this much in that minute\.$/);
  assert.match(said(prints[4]!), /^Not known \| Only Hyperliquid's orders can be matched to a group\.$/);
  assert.deepEqual(litLines(prints[0]!, ALL, { is: 'sure', why: 'all' }), []);
});

test('the lane a height is of: the nearest, so the hairline between two never goes dark', () => {
  const boxes = laneBoxes(120, 4, flowLanes(false, 'pnl', false));
  assert.equal(laneAt([], 10), -1);
  boxes.forEach((b, i) => { assert.equal(laneAt(boxes, b.mid), i); assert.equal(laneAt(boxes, b.y0), i); });
  for (let y = -20; y < 160; y += 0.5) assert.notEqual(laneAt(boxes, y), -1, `${y}`);
  assert.deepEqual([laneAt(boxes, -20), laneAt(boxes, 500)], [0, boxes.length - 1]);
});

test('the rows of a lane: itself, or +PnL\'s and −PnL\'s four; none picked out of Everyone', () => {
  const of = (lane: LiveFlowPick): number[] => Array.from({ length: 8 }, (_, i) => i).filter(i => inLane(lane, band(i)));
  assert.deepEqual([of(PLUS), of(MINUS), of(ALL), of(band(6))], [[0, 1, 2, 3], [4, 5, 6, 7], [], [6]]);
  assert.ok(inLane(OTHER, OTHER) && !inLane(PLUS, OTHER) && !inLane(PLUS, band(0, 'size')), 'a size band is of no profit lane');
});

test('the map\'s minutes are read with the pane hidden, after what the pane wants, and not once it wants none', async () => {
  const asked: string[] = [], LEVELS = 'https://levels.liquiditymapper.com/v1/btc/liquidations.json';
  const answer = (): Promise<LiqAnswer> => Promise.resolve({ status: 200, body: new ArrayBuffer(0) } as unknown as LiqAnswer);
  const flows = new LiveFlows(url => { asked.push(url); return answer(); }, () => 'pass', () => LEVELS), now = T + 12 * 3_600_000;
  const want = { t0: now - 3_600_000, t1: now, now, visible: true, replayAt: null, coin: 'BTC', days: 8 };
  flows.ensureMinutes(null);
  assert.equal(asked.length, 0);
  flows.ensureMinutes({ ...want, visible: false });
  flows.ensureMinutes({ ...want, coin: 'ETH' });
  assert.equal(asked.length, 0, 'not while the page is hidden, and for BTC alone');
  flows.ensureMinutes(want);
  assert.equal(asked.length, 1, 'one request at a time');
  flows.ensureMinutes(want);
  assert.equal(asked.length, 1);
  flows.ensureMinutes(null);
  for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 0));
  assert.equal(asked.length, 1, 'the next is not asked once the map wants none');
});

test('the Groups strip says where its bars stand, so the map draws the lit group\'s bubbles over them; nothing where it is not drawn', () => {
  const panels: number[][] = [];
  const ctx = new Proxy({ measureText: (text: string) => ({ width: text.length * 6 }), fillRect: (...box: number[]) => { panels.push(box); } } as Record<string, unknown>, {
    get: (held, key: string) => key in held ? held[key] : () => undefined, set: (held, key: string, value) => { held[key] = value; return true; },
  }) as unknown as CanvasRenderingContext2D;
  const strip = { key: 'k', from: T, to: T + 60 * MIN, bars: [{ from: T, to: T + 30 * MIN, net: 5 }], caption: 'Made $1M+', tone: 1 as const };
  const view = { t0: T - 60 * MIN, t1: T + 60 * MIN, p0: 1, p1: 2 } as Parameters<typeof paintGroupStrip>[2];
  const box = paintGroupStrip(ctx, strip, view, 800, 500, PALETTES.dark);
  assert.deepEqual(box && [box.left, box.top, box.right - box.left, box.bottom - box.top], panels[0], 'the box is the one its panel fills');
  assert.deepEqual(box && [box.left, box.right], [400, 800]);
  assert.equal(paintGroupStrip(ctx, strip, { ...view, t0: T + 90 * MIN, t1: T + 120 * MIN }, 800, 500, PALETTES.dark), null, 'out of view');
  assert.equal(paintGroupStrip(ctx, strip, view, 800, 100, PALETTES.dark), null, 'no room over the foot');
});

test('a group locked from the Market orders table keeps its orders lit, before a lane shown alone, and what is pointed at still goes before it', () => {
  const pane = fs.readFileSync('src/app/panes/positions-pane.ts', 'utf8');
  assert.match(pane, /heldOpen = lock \?\? laneById\(this\.#solo\)\?\.pick \?\? null, kept = clickedPick \?\? heldOpen;/);
  const b = new GroupBubbles({} as MinuteSource);
  b.say('lanes', null, { pick: band(6) }); assert.deepEqual(b.pick, band(6), 'locked');
  b.say('lanes', { pick: band(2), side: 0, bar: null }, { pick: band(6) }); assert.deepEqual(b.pick, band(2), 'another pointed at');
  b.say('lanes', null, { pick: band(6) }); assert.deepEqual(b.pick, band(6), 'and back to the one locked');
  b.say('lanes', null, null); assert.equal(b.pick, null, 'let go');
});

test('a bar clicked lights that lane\'s orders inside it alone, before anything else held, and the pointer reads the other lanes in it', () => {
  const flows = new Flows(), lit = new GroupBubbles(flows), bar = { from: T, to: T + MIN }, next = { from: T + MIN, to: T + 2 * MIN };
  flows.rows = [row(T, [[100_000, 0, 0, 0, 0, 0], [0, 80_000, 0, 0, 0, 0]]), row(T + MIN, [[100_000, 0, 0, 0, 0, 0]])];
  const here = order(90_000), later = order(90_000, { t: T + MIN + 1_000 }), sold = order(70_000, { side: 'sell' });
  lit.say('panel', null, { pick: band(3) }); lit.refresh();
  assert.equal(lit.say('lanes', null, { pick: band(0), bar, only: true }), true);
  assert.deepEqual([lit.pick, lit.only, lit.bar], [band(0), true, bar], 'before the group the open pop-up holds');
  let standing = lit.refresh();
  assert.deepEqual([lit.of(here).is, lit.of(later)], ['sure', { is: 'not', why: 'bar' }]);
  assert.equal(lit.said(later).is, 'sure', 'its box still says whose it was');
  assert.deepEqual(litCounts(lit, [{ print: here }, { print: later }]), { orders: 1, sure: 1, could: 0, unknown: 0 }, 'the bar\'s own alone');
  // The next bar (an arrow key): other orders are lit, so the map draws again and its lists are made again.
  assert.equal(lit.say('lanes', null, { pick: band(0), bar: next, only: true }), true);
  assert.notEqual(lit.refresh(), standing); standing = lit.refresh();
  assert.deepEqual([lit.of(here).is, lit.of(later).is], ['not', 'sure']);
  assert.equal(lit.say('lanes', null, { pick: band(0), bar: next, only: true }), false, 'the same bar at every frame draws nothing again');
  // Another lane pointed at meanwhile is read in the bar clicked; the pointer gone, the bar clicked is back.
  lit.say('lanes', { pick: band(1), bar, only: true }, { pick: band(0), bar, only: true });
  assert.deepEqual([lit.of(sold).is, lit.of(here).is], ['sure', 'not']);
  lit.say('lanes', null, { pick: band(0), bar, only: true }); assert.deepEqual([lit.pick, lit.of(here).is], [band(0), 'sure']);
  // Let go: the pop-up's group again, over the whole chart. An order of another exchange is never of the bar.
  lit.say('lanes', null); assert.deepEqual([lit.pick, lit.only], [band(3), false]);
  lit.say('lanes', null, { pick: ALL, bar, only: true });
  assert.deepEqual([lit.of(here).is, lit.of(later).is, lit.of(order(90_000, { id: 'binance:BTCUSDT' })).why], ['sure', 'not', 'venue'], 'Everyone\'s too');
});

test('a click in Market orders: the lane it is on and the bar, let go everywhere together', () => {
  const pane = fs.readFileSync('src/app/panes/positions-pane.ts', 'utf8').replace(/\r\n/g, '\n');
  assert.match(pane, /this\.#moCell = this\.#moPin === null \? null : lane;/);
  for (const line of pane.split('\n').filter(l => /this\.#moPin = null/.test(l))) assert.match(line, /this\.#moCell = null/, line.trim());
  assert.match(pane, /t !== pinned\.t \? \(clicked \? 0\.3 : 0\.45\) : clicked && clicked\.id !== id \? 0\.3 : 1/);
  // The map frames the bar clicked and rings its orders with no pointer on the page: drawn with the pointer's layer of every full drawing.
  const map = fs.readFileSync('src/app/panes/heat-pane.ts', 'utf8');
  assert.match(map, /if \(lit\.only\) \{/);
  // The bar's own orders are asked for (the page holds the largest of every exchange's), and a click that lights none says why.
  assert.match(map, /this\.#ensureBarPrints\(lit\?\.only \? lit\.bar : null, /); assert.match(map, /const note = lit\.only \? this\.litNote/);
});

test('a bar\'s orders read again for the smaller ones: each order once, in time order, inside the bar alone', () => {
  const held = [order(900_000, { t: T - 1 }), order(800_000, { t: T + 500 }), order(700_000, { t: T + 40_000 }), order(600_000, { t: T + MIN })];
  const more = [order(30_000, { t: T + 100 }), order(800_000, { t: T + 500 }), order(26_000, { t: T + 50_000 }), order(27_000, { t: T + MIN + 5 })];
  const all = withMore(held, more, { from: T, to: T + MIN });
  assert.deepEqual(all.map(p => p.usd), [30_000, 800_000, 700_000, 26_000]);
  assert.equal(all[1], held[1], 'the one the page holds already, not a copy: it may be drawn among the largest');
});

test('a bar of more orders than one answer holds is asked for in halves, and what is still cut is said to be', async () => {
  // An exchange of large orders and Hyperliquid's small ones: each answer holds the five largest of its stretch, as the recording's holds its thousands.
  const all = Array.from({ length: 40 }, (_, i) => order(i % 2 ? 900_000 + i : 30_000 + i, { t: T + i * 2 * MIN, id: i % 2 ? 'binance:BTCUSDT' : GROUP_BUBBLES_ID })), asked: [number, number][] = [];
  const of = (most: number) => async (from: number, to: number): Promise<{ prints: Print[]; floor: number }> => {
    asked.push([from, to]);
    const here = all.filter(p => p.t >= from && p.t < to), kept = [...here].sort((a, b) => b.usd - a.usd).slice(0, most);
    return { prints: kept.sort((a, b) => a.t - b.t), floor: here.length >= most ? Math.min(...kept.map(p => p.usd)) : 25_000 };
  };
  const end = T + 80 * MIN, got = await readWhole(of(12), T, end, 25_000);
  assert.equal(got.whole, true); assert.deepEqual(got.prints, all, 'every order once, in time order');
  assert.equal(asked.length, 7, 'in quarters');
  asked.length = 0; const one = await readWhole(of(1_000), T, end, 25_000);
  assert.equal(one.whole, true); assert.equal(asked.length, 1, 'one question where one is enough');
  asked.length = 0; const cut = await readWhole(of(2), T, end, 25_000);
  assert.equal(cut.whole, false); assert.ok(asked.length <= 12 && cut.prints.length < all.length);
  assert.ok(asked.every(([a, b]) => b > a && (a - T) % MIN === 0), 'halved at whole minutes');
  await assert.rejects(readWhole(async () => { throw new Error('no answer'); }, T, end, 25_000));
});

test('the absorption squares and the liquidations step back for a lit group, without their figures, and its bubbles answer the pointer before them', () => {
  const pane = fs.readFileSync('src/app/panes/heat-pane.ts', 'utf8'), part = (from: string, to: string): string => pane.slice(pane.indexOf(from), pane.indexOf(to, pane.indexOf(from)));
  // At full strength with no group lit, none of its orders drawn or the bubbles off: every frame starts so, and only lit orders it has just drawn say otherwise.
  assert.match(pane, /this\.#bubbles = \[\]; this\.#litOver = null; this\.#marksAlpha = 1;\n    const lit = [^\n]*\n    this\.#ensureBarPrints[^\n]*\n    if \(!state\.show\.bubbles\) return;/);
  assert.match(pane, /lit\.drew\(n\); if \(n\.sure \+ n\.could \|\| lit\.only\) this\.#marksAlpha = LIT_ALPHA\.not; \}/);
  const order = ['this.#paintBubbles(ctx, state, pw, ph);', 'this.#paintLiquidations(ctx, state, pw, ph);', 'this.#paintAbsorption(ctx, state, pw, ph);'].map(call => pane.indexOf(call));
  assert.ok(order[0]! > 0 && order[0]! < order[1]! && order[1]! < order[2]!, 'the bubbles first, in the same frame');
  for (const [from, to, figures] of [['  #paintAbsorption(', '  /** The threshold each venue', /s\.volume && back === 1/], ['  #paintLiquidations(', '  /** The drawn liquidation', /s\.labels && back === 1/]] as const) {
    const painter = part(from, to);
    assert.match(painter, /back = this\.#marksAlpha/); assert.match(painter, figures);
    for (const [, alpha] of painter.matchAll(/globalAlpha = ([^;]+);/g)) assert.match(alpha!, /back/, `${from} ${alpha}`);
  }
  assert.match(pane, /const absorbed = [^;]*&& !litHere \? this\.#absorptionAt/); assert.match(pane, /const forced = [^;]*&& !litHere \? this\.#diamondAt/);
});
