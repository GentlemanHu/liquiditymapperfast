import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FlowLink, type LinkScene } from '../src/app/panes/flow-link.ts';
import type { Print } from '../src/app/prints.ts';
import { FLOW_HOVER_MAX, FLOW_MORE_MAX, flowNote, isLiquidationOf, isOrderOf, pickOf, samePick, sideAt, type FlowLit, type FlowPick } from '../src/app/size-history/chart-link.ts';
import type { HistoryModel } from '../src/app/size-history/model.ts';
import type { Liquidation } from '../src/shared/liquidations.ts';

const H = 3_600_000, A = 'binance:BTCUSDT', B = 'okx:BTC-USDT-SWAP';
const part = (side: 1 | -1 | 0, ...values: number[]) => ({ side, values: Float64Array.from(values), sigma: new Float64Array(values.length), flag: new Uint8Array(values.length) });
const rows = [{ kind: 'liq', parts: [part(1, 5, 0), part(-1, 3, 4)] }, { kind: 'oi', parts: [part(0, 1, 1)] }, ...[0, 1, 2, 3, 4, 5].map(band => ({ kind: 'size', band, parts: [part(0, 7, -7)] }))] as unknown as HistoryModel['rows'];
const sides = [0, 1, 2, 3, 4, 5].map(band => ({ buy: [7, band === 5 ? 0 : 1, NaN], sell: [1, band === 5 ? 0 : 8, NaN] })) as unknown as HistoryModel['sides'], model = { rows, sides };
const print = (over: Partial<Print> = {}): Print => ({ id: A, t: 10 * H + 5, price: 50_000, usd: 60_000, side: 'buy', ...over }) as Print;
const pick = (row: number, held = false, side: FlowPick['side'] = null): FlowPick => pickOf(model, row, 0, 10 * H, H, side, [A, B], [B], held)!;

test('a size row\'s bar is its candle\'s orders of its sizes on its markets: the edges, the sides and the markets', () => {
  const p = pick(3);
  assert.deepEqual([p.kind, p.min, p.max], ['orders', 25_000, 100_000]);
  assert.ok(isOrderOf(p, print()) && isOrderOf(p, print({ usd: 25_000 })) && isOrderOf(p, print({ t: 10 * H, id: B })));
  assert.ok(!isOrderOf(p, print({ usd: 100_000 })) && !isOrderOf(p, print({ usd: 24_999 })), 'from its smallest size up to, not including, the next row\'s');
  assert.ok(!isOrderOf(p, print({ t: 11 * H })) && !isOrderOf(p, print({ t: 10 * H - 1 })), 'the candle\'s own: its end is the next one\'s start');
  assert.ok(!isOrderOf(p, print({ id: 'bybit:BTCUSDT' })), 'a market the row does not count lights nothing');
  assert.ok(!isOrderOf(pick(3, false, 'sell'), print()) && isOrderOf(pick(3, false, 'buy'), print()));
  assert.equal(pick(7).max, Infinity); assert.ok(isOrderOf(pick(7), print({ usd: 9e7 })));
  // Every order from the recording's smallest up is in exactly one row.
  for (const usd of [25_000, 99_999.99, 100_000, 499_999, 500_000, 999_999, 1_000_000, 4_999_999, 5_000_000]) assert.equal([2, 3, 4, 5, 6, 7].filter(r => isOrderOf(pick(r), print({ usd }))).length, 1, String(usd));
});

test('the liquidations\' bar is its candle\'s: shorts closed are forced buys (up), longs forced sales (down)', () => {
  const long: Liquidation = { t: 10 * H + 1, id: B, side: 'long', price: 1, usd: 10, reported: 1, kind: 'fill' }, short: Liquidation = { ...long, side: 'short' };
  assert.ok(isLiquidationOf(pick(0), long) && isLiquidationOf(pick(0), short));
  assert.ok(isLiquidationOf(pick(0, false, 'sell'), long) && !isLiquidationOf(pick(0, false, 'sell'), short) && isLiquidationOf(pick(0, false, 'buy'), short));
  assert.ok(!isLiquidationOf(pick(0), { ...long, id: A }), 'its own markets, not the size rows\'');
  assert.ok(!isOrderOf(pick(0), print()) && !isLiquidationOf(pick(3), long));
});

test('a bar with nothing in it is no bar to light: nothing was missed, so nothing is said', () => {
  assert.equal(pickOf(model, 7, 1, 11 * H, H, null, [A], [B], false)!.kind, 'empty'); assert.equal(pickOf(model, 6, 1, 11 * H, H, null, [A], [B], false)!.kind, 'orders');
  assert.equal(pickOf(model, 6, 2, 12 * H, H, null, [A], [B], false)!.kind, 'empty', 'a candle not recorded has no bar'); assert.equal(pickOf(model, 0, 2, 12 * H, H, null, [A], [B], false)!.kind, 'empty');
  assert.equal(flowNote(pickOf(model, 7, 1, 11 * H, H, null, [A], [B], false)!, { shown: 0, of: null, hidden: null, state: 'ready' }), '');
});

test('the side pointed at is asked for only where the row draws both', () => {
  assert.equal(sideAt({ rows }, 0, 0, true), 'buy'); assert.equal(sideAt({ rows }, 0, 0, false), 'sell');
  assert.equal(sideAt({ rows }, 0, 1, true), null, 'only longs were liquidated there: either half is that bar');
  assert.equal(sideAt({ rows }, 3, 0, true), null, 'a net bar is of both sides');
});

test('two bars are one only when everything they light is the same', () => {
  assert.ok(samePick(pick(3), pick(3)) && samePick(null, null) && !samePick(pick(3), null) && !samePick(pick(3), pick(4)) && !samePick(pick(3), pick(3, true)) && !samePick(pick(0, false, 'buy'), pick(0)));
  assert.ok(!samePick(pick(3), { ...pick(3), ids: [A] }));
});

/** A map of one pixel to a minute, its bubbles the orders from $100K up, and a clock the test moves. */
function map() {
  const said: (FlowLit & { pick: FlowPick | null })[] = [], at = { now: 1000, redraws: 0, still: false, asks: [] as boolean[], gone: 0 };
  let answer: { prints: Print[]; whole: boolean } | null = null, settle: ((ok: boolean) => void)[] = [];
  const link = new FlowLink({
    read: (_from, _to, _min, whole) => { at.asks.push(whole); return new Promise((resolve, reject) => { settle.push(ok => { if (ok) resolve(answer!); else reject(new Error('no answer')); }); }); },
    floor: () => 25_000, coin: () => 'BTC', redraw: () => { at.redraws++; }, again: () => {}, told: (pick, lit) => { said.push({ ...lit, pick }); }, still: () => at.still, now: () => at.now,
  });
  let held: Print[] = [print({ t: 10 * H + 1, usd: 200_000 }), print({ t: 10 * H + 2, usd: 150_000, side: 'sell' }), print({ t: 10 * H + 3, usd: 60_000 }), print({ t: 12 * H, usd: 300_000 })];
  const place = (p: { t: number; usd: number }) => ({ x: p.t / 60_000, y: 100, r: Math.sqrt(p.usd) / 50 });
  const rest = () => held.filter(o => o.usd >= 100_000).map(o => ({ ...place(o), print: o }));
  let off: FlowLit['hidden'] = null, drawn = rest(), least = 0;
  const scene = (p: FlowPick | null): LinkScene => ({ pick: p, drawn: q => q.kind === 'orders' ? drawn : [], held: q => q.kind === 'orders' ? held : [], allows: (_, o) => o.usd >= least, rule: () => String(least), place: (_, o) => { at.gone++; return place(o); }, hidden: () => off });
  return { link, at, said, find: (p: FlowPick | null) => { link.find(scene(p)); }, hide: (why: FlowLit['hidden']) => { off = why; }, from: (usd: number) => { least = usd; }, hold: (prints: Print[]) => { held = prints; drawn = rest(); },
    answers: async (prints: Print[], whole = true, ok = true) => { answer = { prints, whole }; for (const done of settle) done(ok); settle = []; await new Promise(r => setTimeout(r, 0)); } };
}

test('a bar pointed at lights its own among the marks drawn, and the others step back over a tenth of a second', () => {
  const m = map();
  m.find(null); assert.equal(m.link.back, 0); assert.equal(m.at.redraws, 0, 'at rest the map is not drawn again');
  m.find(pick(4)); // $100K to $500K
  assert.deepEqual(m.link.marks.map(o => o.print!.usd), [200_000, 150_000]);
  assert.equal(m.link.back, 0); m.at.now += 55; assert.ok(m.link.back > 0.5 && m.link.back < 1); m.at.now += 55; assert.equal(m.link.back, 1);
  assert.deepEqual([m.said.at(-1)!.shown, m.said.at(-1)!.of, m.at.asks], [2, null, []], 'nothing is read for a bar whose orders the page holds');
  // To the next bar the others stay back, and the map is not drawn for it.
  m.find(pick(4)); m.at.redraws = 0;
  m.find(pickOf(model, 4, 0, 12 * H, H, null, [A], [B], false)); m.find(pickOf(model, 4, 0, 12 * H, H, null, [A], [B], false));
  assert.deepEqual([m.link.marks.map(o => o.print!.usd), m.link.back, m.at.redraws], [[300_000], 1, 0]);
});

test('a bar whose orders are too small to be drawn at rest lights the largest of those the page holds', () => {
  const m = map(); m.find(pick(3)); // $25K to $100K: the map at rest draws none of them
  assert.deepEqual([m.link.marks.map(o => o.print!.usd), m.at.asks], [[60_000], []]);
  m.hold(Array.from({ length: 200 }, (_, i) => print({ t: 10 * H + i, usd: 30_000 + i }))); m.find(pick(3));
  assert.equal(m.link.marks.length, FLOW_HOVER_MAX); assert.ok(m.link.marks.every(o => o.print!.usd >= 30_200 - FLOW_HOVER_MAX));
});

test('a bar of which the page holds no order is asked for once the pointer rests on it, its largest in one question', async () => {
  const m = map(), bar = pick(6);
  m.find(bar); assert.deepEqual([m.at.asks, m.said.at(-1)!.state], [[], 'reading']);
  m.at.now += 200; m.find(pick(5)); m.at.now += 200; m.find(bar); assert.deepEqual(m.at.asks, [], 'a pointer passing over bars asks for none');
  m.at.now += 310; m.find(bar); m.find(bar); assert.deepEqual(m.at.asks, [false], 'one question, not the whole candle');
  await m.answers([print({ t: 10 * H + 7, usd: 2e6 })], false); m.find(bar);
  assert.deepEqual([m.link.marks.map(o => o.print!.usd), m.said.at(-1)!.shown, m.said.at(-1)!.of], [[2e6], 1, null]);
  m.find(null); m.find(pick(6)); m.at.now += 400; m.find(pick(6)); assert.deepEqual(m.at.asks, [false], 'kept');
  // Clicked, the whole candle is read all the same.
  m.find(pick(6, true)); assert.deepEqual(m.at.asks, [false, true]);
  // A day-long candle is never read for a pointer, only for a click.
  const day = { ...pick(6), from: 0, to: 24 * H }; m.hold([]); m.find(day); m.at.now += 900; m.find(day); assert.deepEqual([m.at.asks.length, m.said.at(-1)!.state], [2, 'part']);
});

test('a frame that moves only the pointer works nothing out, with a bar clicked too', async () => {
  const m = map(), bar = pick(3, true);
  m.find(bar); await m.answers(Array.from({ length: 5000 }, (_, i) => print({ t: 10 * H + 1000 + i, usd: 30_000 + i }))); m.find(bar);
  const marks = m.link.marks; m.at.gone = 0;
  for (let i = 0; i < 50; i++) { m.at.now += 16; m.find(bar); }
  assert.equal(m.at.gone, 0); assert.equal(m.link.marks, marks);
  // Another load of the window that holds as many is another list.
  m.hold([print({ t: 10 * H + 1, usd: 99_000 }), print({ t: 10 * H + 2, usd: 99_001 }), print({ t: 10 * H + 3, usd: 99_002 }), print({ t: 12 * H, usd: 300_000 })]); m.find(bar);
  assert.deepEqual(m.link.marks.slice(0, 3).map(o => o.print!.usd), [99_002, 99_001, 99_000]);
});

test('orders the settings leave out are neither lit nor counted, also those after the reading', async () => {
  const m = map(), bar = pick(3, true); m.find(bar);
  await m.answers([print({ t: 10 * H + 1, usd: 90_000 }), print({ t: 10 * H + 2, usd: 40_000 })]);
  m.hold([print({ t: 10 * H + 1, usd: 90_000 }), print({ t: 10 * H + 5, usd: 45_000 }), print({ t: 10 * H + 6, usd: 95_000 })]);
  m.find(bar); assert.deepEqual([m.link.marks.length, m.said.at(-1)!.of], [4, 4], 'two read, two since');
  m.from(80_000); m.find(bar); assert.deepEqual([m.link.marks.map(o => o.print!.usd), m.said.at(-1)!.of], [[95_000, 90_000], 2]);
});

test('a reading that fails says so, and a bar clicked keeps what the page holds', async () => {
  const m = map(); m.find(pick(3, true)); await m.answers([], true, false); m.find(pick(3, true));
  assert.deepEqual([m.said.at(-1)!.state, m.said.at(-1)!.shown, m.said.at(-1)!.of], ['failed', 1, null]);
});

test('a bar with nothing to light fades nothing, and a passing one does not make the chart blink', () => {
  const m = map();
  m.find(pick(6)); assert.deepEqual([m.link.marks.length, m.link.back, m.said.at(-1)!.shown], [0, 0, 0]);
  m.at.now += 500; m.find(pick(6)); assert.equal(m.link.back, 0);
  m.find(pick(4)); m.at.now += 200; m.find(pick(4)); assert.equal(m.link.back, 1);
  m.find(pick(6)); m.at.now += 60; m.find(pick(6)); assert.equal(m.link.back, 1, 'still back while the pointer passes');
  assert.equal(m.link.marks.length, 2, 'the last bar\'s stay until the others come forward');
  m.at.now += 80; m.find(pick(6)); m.at.now += 200; m.find(pick(6)); assert.deepEqual([m.link.back, m.link.marks.length], [0, 0]);
  m.find(pick(4)); m.at.now += 200; m.find(null); m.at.now += 140; m.find(null); m.at.now += 200; m.find(null); assert.deepEqual([m.link.back, m.link.marks.length], [0, 0], 'and when the pointer leaves');
});

test('with reduced motion the step is at once', () => {
  const m = map(); m.at.still = true;
  m.find(pick(4)); assert.equal(m.link.back, 1); m.find(null); assert.equal(m.link.back, 0);
});

test('a bar clicked is read whole, once, and lights what the map leaves out too, the largest first and counted', async () => {
  const m = map(), bar = pick(3, true);
  m.find(bar); assert.equal(m.said.at(-1)!.state, 'reading'); assert.equal(m.link.marks.length, 1, 'what the page holds already is lit meanwhile');
  const more = Array.from({ length: 150 }, (_, i) => print({ t: 10 * H + 1000 + i, usd: 30_000 + i }));
  await m.answers([...more, print({ t: 10 * H + 3, usd: 60_000 }), print({ t: 10 * H + 9, usd: 400_000 })]);
  m.find(bar); m.find(bar);
  assert.deepEqual(m.at.asks, [true]); assert.equal(m.link.marks.length, FLOW_MORE_MAX); assert.deepEqual([m.said.at(-1)!.shown, m.said.at(-1)!.of, m.said.at(-1)!.state], [FLOW_MORE_MAX, 151, 'ready'], 'the one held already is counted once, another row\'s not at all');
  assert.ok(m.link.marks.every(o => o.print!.usd >= 30_031), 'the largest');
  assert.equal(m.link.at(m.link.marks[0]!.x, 100)?.print?.usd !== undefined, true, 'a mark it adds answers the pointer');
  m.find(null); m.find(bar); assert.equal(m.at.asks.length, 1, 'kept');
});

test('a layer switched off or a setting that leaves them out: nothing is lit, read or faded', () => {
  const m = map(); m.hide('off'); m.find(pick(4, true)); assert.deepEqual([m.link.marks.length, m.link.back, m.at.asks, m.said.at(-1)!.hidden], [0, 0, [], 'off']);
});

test('the header says what is lit, or why nothing is', () => {
  const lit = (over: Partial<FlowLit> = {}): FlowLit => ({ shown: 0, of: null, hidden: null, state: 'ready', ...over });
  assert.match(flowNote(pick(2), lit()), /under \$25K are not recorded one by one/);
  assert.match(flowNote(pick(1), lit()), /Open interest has no marks/);
  assert.match(flowNote(pick(4), lit({ hidden: 'off' })), /^Trades is off/); assert.match(flowNote(pick(0), lit({ hidden: 'off' })), /^Liquidations is off/);
  assert.equal(flowNote(pick(4), lit({ shown: 1 })), '1 order lit on the chart · click to keep'); assert.equal(flowNote(pick(0), lit({ shown: 3 })), '3 liquidations lit on the chart · click to keep');
  assert.equal(flowNote(pick(4), lit({ shown: FLOW_HOVER_MAX })), 'The largest 60 are lit on the chart · click to keep', 'a bar with more than are lit');
  assert.equal(flowNote(pick(4), lit({ shown: 2 }), false), '2 orders lit on the chart', 'a finger\'s tap is not a click to keep');
  assert.match(flowNote(pick(4), lit({ state: 'part' })), /click to show them/); assert.match(flowNote(pick(4), lit()), /None of these are in view/); assert.match(flowNote(pick(4), lit({ state: 'reading' })), /^Reading/);
  assert.match(flowNote(pick(4, true), lit({ state: 'reading', shown: 2 })), /^Reading/); assert.match(flowNote(pick(4, true), lit({ state: 'failed' })), /could not be read/);
  assert.equal(flowNote(pick(4, true), lit({ shown: 120, of: 148 })), 'The largest 120 of 148 are lit on the chart.'); assert.equal(flowNote(pick(4, true), lit({ shown: 9, of: 9 })), '9 orders lit on the chart');
  assert.equal(flowNote(pick(4, true), lit({ shown: 120, of: 400, state: 'part' })), 'The largest 120 are lit on the chart.');
});

test('the panes are wired to what they are made of: Flow history to the trades, Market orders to the groups\' positions', () => {
  const read = (p: string): string => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'), main = read('src/app/main.ts'), heat = read('src/app/panes/heat-pane.ts');
  assert.match(main, /heat\.flowPick = \(\) => sizes\.pick;/); assert.match(main, /heat\.paneBar = \(\) => sizes\.pick \?\? positions\?\.circles\.bar \?\? null;/);
  assert.match(main, /sizes\.onHold = \(\) => \{ positionsPane\?\.letGo\(\); \};/); assert.match(main, /pane\.onHold = \(\) => \{ sizes\.letGo\(\); \};/);
  assert.match(heat, /Math\.min\(this\.#back, 1 - \(1 - STEP_BACK\) \* this\.#link\.back\)/);
});
