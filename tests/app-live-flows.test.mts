import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  LIVE_FLOW_DAYS_KEPT, LIVE_FLOW_PHONE_DAYS, LIVE_FLOW_ROLLUP_MS, LIVE_FLOW_TAIL_MS, LIVE_FLOW_TODAY_MS,
  LiveFlows, ZERO_CELL, cellBought, cellNet, cellOfGroup, cellSold,
  coinTableDecimals, coinTableText, liveFlowTableCells, liveFlowUrls, mergeLiveMinutes, mergeLiveRowsForTf,
  readLiveFlowDay, readLiveFlowRollup, readLiveFlowTail, utcDayName,
  type LiveCell, type LiveFlowDataView, type LiveFlowPick, type LiveFlowRow,
  type LiveFlowsEnsure,
} from '../src/app/live-flows.ts';
import { FlowSlotCache, buildSlots, flowLanes, laneFigures, samePick, slotCover, sumSlot, type FlowSlot } from '../src/app/live-lanes.ts';
import { FlowRangeCard } from '../src/app/positions/flow-range-card.ts';
import { FakeElement, FakeEvent, FakePage } from './fake-dom.mts';
import { LANE_TABLE_ROWS, focusLines, laneCardLines, laneRangeLines, laneStretch, rangeCardKey, laneTableCells, laneTableFoot, laneTableRowCap, laneTableRows, type LaneRangeHeld } from '../src/app/live-lanes-words.ts';
import type { LiqAnswer } from '../src/app/liq-history.ts';
import { POSITIONS_STORE, PositionsPrefs, readPositionsSettings } from '../src/app/positions/settings.ts';
import { paletteOf } from '../src/app/theme.ts';
import { setUnits } from '../src/app/units.ts';
import { flowBandOrder } from '../src/app/group-flows.ts';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const LEVELS_URL = 'https://levels.liquiditymapper.com/v1/btc/liquidations.json';
const CELL_NAMES = ['longOpened', 'longClosed', 'shortOpened', 'shortClosed', 'buyUnknown', 'sellUnknown'];
const PNL_IDS = [8, 9, 10, 11, 12, 13, 14, 15];
const SIZE_IDS = [16, 1, 2, 3, 4, 5, 6, 7];

const tick = (): Promise<void> => new Promise(r => setTimeout(r, 0));
const flush = async (n = 12): Promise<void> => { for (let i = 0; i < n; i++) await tick(); };

const addCells = (list: readonly LiveCell[]): LiveCell => {
  let u0 = 0, u1 = 0, u2 = 0, u3 = 0, u4 = 0, u5 = 0;
  for (const c of list) { u0 += c[0]; u1 += c[1]; u2 += c[2]; u3 += c[3]; u4 += c[4]; u5 += c[5]; }
  return [u0, u1, u2, u3, u4, u5];
};
const eight = (fill?: (i: number) => LiveCell): LiveCell[] => Array.from({ length: 8 }, (_, i) => fill ? fill(i) : ZERO_CELL);
/** The bars of `rows` at `ms` (from the first row's bar to the last's) and one group's figures in each, as the pane draws them. */
const barsOf = (rows: readonly LiveFlowRow[], ms: number, pick: LiveFlowPick, coins = false): (FlowSlot & { bought: number; sold: number; net: number; share: number })[] => {
  if (!rows.length) return [];
  const from = Math.floor(rows[0]!.t / ms) * ms, to = Math.floor(rows[rows.length - 1]!.t / ms) * ms + ms;
  return buildSlots(rows, ms, from, to).map(s => ({ ...s, ...laneFigures(s, { pick }, coins), share: s.coverMs / ms }));
};

function makeRow(t: number, o: Partial<{
  coverMs: number; price: number; pnl: LiveCell[]; pnlOther: LiveCell; size: LiveCell[]; sizeOther: LiveCell; makers: LiveCell | null; all: LiveCell;
}> = {}): LiveFlowRow {
  const pnl = o.pnl ?? eight();
  const pnlOther = o.pnlOther ?? ZERO_CELL;
  const makers = o.makers ?? null;
  const all = o.all ?? addCells([...pnl, pnlOther, ...(makers ? [makers] : [])]);
  const size = o.size ?? eight();
  const sizeOther = o.sizeOther ?? (() => {
    const s = addCells([...size, ...(makers ? [makers] : [])]);
    return [
      Math.max(0, all[0] - s[0]), Math.max(0, all[1] - s[1]), Math.max(0, all[2] - s[2]),
      Math.max(0, all[3] - s[3]), Math.max(0, all[4] - s[4]), Math.max(0, all[5] - s[5]),
    ] as LiveCell;
  })();
  return { t, coverMs: o.coverMs ?? MIN, price: o.price ?? 100_000, all, pnl, pnlOther, size, sizeOther, makers };
}

function encodeCell(c: LiveCell): unknown {
  if (c[0] === 0 && c[1] === 0 && c[2] === 0 && c[3] === 0 && c[4] === 0 && c[5] === 0) return 0;
  if (c[4] === 0 && c[5] === 0) return [c[0], c[1], c[2], c[3]];
  return [c[0], c[1], c[2], c[3], c[4], c[5]];
}

function encodeRow(r: LiveFlowRow): unknown[] {
  return [
    r.t, r.coverMs, r.price, encodeCell(r.all),
    r.pnl.map(encodeCell), encodeCell(r.pnlOther),
    r.size.map(encodeCell), encodeCell(r.sizeOther),
    r.makers === null ? null : encodeCell(r.makers),
  ];
}

function tailJson(rows: readonly LiveFlowRow[], at: number, since: number | null): Record<string, unknown> {
  return { v: 1, coin: 'BTC', cell: CELL_NAMES, pnl: PNL_IDS, size: SIZE_IDS, at, since, rows: rows.map(encodeRow) };
}

function dayJson(day: string, rows: readonly LiveFlowRow[]): Record<string, unknown> {
  return { v: 1, coin: 'BTC', day, cell: CELL_NAMES, pnl: PNL_IDS, size: SIZE_IDS, rows: rows.map(encodeRow) };
}

function rollupJson(rows: readonly LiveFlowRow[]): Record<string, unknown> {
  return { v: 1, coin: 'BTC', hours: 1, cell: CELL_NAMES, pnl: PNL_IDS, size: SIZE_IDS, rows: rows.map(encodeRow) };
}

/* ----------------------------------------------------------- URLs & parsing -- */

test('liveFlowUrls derives tail, day and 1h rollup URLs beside the levels URL', () => {
  const u = liveFlowUrls(LEVELS_URL)!;
  assert.equal(u.tail, 'https://levels.liquiditymapper.com/v1/plus/btc/live-flows.json');
  assert.equal(u.day('2026-12-08'), 'https://levels.liquiditymapper.com/v1/plus/btc/live-flows/2026-12-08.json');
  assert.equal(u.rollup, 'https://levels.liquiditymapper.com/v1/plus/btc/live-flows-1h.json');
  assert.equal(liveFlowUrls('http://127.0.0.1:8791/v1/btc/liquidations.json')!.tail, 'http://127.0.0.1:8791/v1/plus/btc/live-flows.json');
  assert.equal(liveFlowUrls('http://localhost:8790/other.json'), null);
});

test('strict parsing accepts 0, 4-element and 6-element cells and makers null or cell, and refuses any malformed file whole', () => {
  const dayStart = Date.UTC(2026, 11, 8, 0, 0, 0);
  const r0 = makeRow(dayStart, { coverMs: MIN, price: 95_000, pnl: eight(i => i === 0 ? [100, 20, 30, 40, 0, 0] : ZERO_CELL) });
  const r1 = makeRow(dayStart + MIN, {
    coverMs: 45_000, price: 96_000,
    pnl: eight(i => i === 7 ? [10, 20, 30, 40, 5, 6] : ZERO_CELL),
    makers: [1, 2, 3, 4, 0, 0],
  });

  // Tail valid
  const tParsed = readLiveFlowTail(tailJson([r0, r1], dayStart + 2 * MIN, dayStart));
  assert.ok(tParsed);
  assert.equal(tParsed.rows.length, 2);
  assert.deepEqual(tParsed.rows[0]!.pnl[0], [100, 20, 30, 40, 0, 0]);
  assert.deepEqual(tParsed.rows[0]!.pnl[1], [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(tParsed.rows[1]!.pnl[7], [10, 20, 30, 40, 5, 6]);
  assert.deepEqual(tParsed.rows[1]!.makers, [1, 2, 3, 4, 0, 0]);
  assert.equal(tParsed.rows[0]!.makers, null);

  // Day valid
  const dParsed = readLiveFlowDay(dayJson('2026-12-08', [r0, r1]), '2026-12-08');
  assert.ok(dParsed);
  assert.equal(dParsed.dayStart, dayStart);
  assert.equal(dParsed.rows.length, 2);

  // Rollup valid
  const h0 = makeRow(dayStart, { coverMs: HOUR, price: 95_500 });
  const h1 = makeRow(dayStart + HOUR, { coverMs: 30 * MIN, price: 96_000 });
  const hParsed = readLiveFlowRollup(rollupJson([h0, h1]));
  assert.ok(hParsed);
  assert.equal(hParsed.rows.length, 2);

  // Refusals: whole file becomes null on ANY bad field or row
  const badRowCases: unknown[][] = [
    // wrong row length
    [dayStart, MIN, 95_000, 0, eight().map(encodeCell), 0, eight().map(encodeCell), 0],
    // non-minute t
    [dayStart + 1_000, MIN, 95_000, 0, eight().map(encodeCell), 0, eight().map(encodeCell), 0, null],
    // coverMs > MIN
    [dayStart, MIN + 1, 95_000, 0, eight().map(encodeCell), 0, eight().map(encodeCell), 0, null],
    // negative coverMs
    [dayStart, -1, 95_000, 0, eight().map(encodeCell), 0, eight().map(encodeCell), 0, null],
    // non-finite price
    [dayStart, MIN, NaN, 0, eight().map(encodeCell), 0, eight().map(encodeCell), 0, null],
    // negative price
    [dayStart, MIN, -5, 0, eight().map(encodeCell), 0, eight().map(encodeCell), 0, null],
    // 5-element cell (only 0, 4 or 6 allowed)
    [dayStart, MIN, 95_000, [1, 2, 3, 4, 5], eight().map(encodeCell), 0, eight().map(encodeCell), 0, null],
    // negative cell entry
    [dayStart, MIN, 95_000, [1, -2, 3, 4], eight().map(encodeCell), 0, eight().map(encodeCell), 0, null],
    // wrong pnl band count (7 instead of 8)
    [dayStart, MIN, 95_000, 0, eight().slice(0, 7).map(encodeCell), 0, eight().map(encodeCell), 0, null],
    // bad makers (string instead of null or cell)
    [dayStart, MIN, 95_000, 0, eight().map(encodeCell), 0, eight().map(encodeCell), 0, 'bad'],
  ];
  for (const bad of badRowCases) {
    assert.equal(readLiveFlowTail({ v: 1, coin: 'BTC', cell: CELL_NAMES, pnl: PNL_IDS, size: SIZE_IDS, at: dayStart + MIN, since: dayStart, rows: [encodeRow(r0), bad] }), null, 'tail must refuse whole file on bad row');
  }
  // Non-ascending t refused whole (duplicate and decreasing)
  assert.equal(readLiveFlowTail(tailJson([r0, r0], dayStart + 2 * MIN, dayStart)), null);
  assert.equal(readLiveFlowTail(tailJson([r1, r0], dayStart + 2 * MIN, dayStart)), null);
  // Day mismatch or row outside UTC day refused whole
  assert.equal(readLiveFlowDay(dayJson('2026-12-08', [r0]), '2026-12-09'), null);
  assert.equal(readLiveFlowDay(dayJson('2026-12-08', [makeRow(dayStart + DAY)]), '2026-12-08'), null);
  assert.equal(readLiveFlowDay(dayJson('2026-02-30', []), '2026-02-30'), null);
  // Rollup rejects minute-aligned non-hour t and hours !== 1
  assert.equal(readLiveFlowRollup(rollupJson([makeRow(dayStart + MIN, { coverMs: MIN })])), null);
  assert.equal(readLiveFlowRollup({ ...rollupJson([h0]), hours: 4 }), null);
  // Wrong version / coin / headers refused
  assert.equal(readLiveFlowTail({ ...tailJson([r0], dayStart, dayStart), v: 2 }), null);
  assert.equal(readLiveFlowTail({ ...tailJson([r0], dayStart, dayStart), coin: 'ETH' }), null);
  assert.equal(readLiveFlowTail({ ...tailJson([r0], dayStart, dayStart), cell: CELL_NAMES.slice(0, 4) }), null);
  assert.equal(readLiveFlowTail({ ...tailJson([r0], dayStart, dayStart), since: dayStart + 123 }), null);
});

/* ------------------------------------------------ deduplication & bucketing -- */

test('no minute counted twice across day file, tail and 1h rollup', () => {
  const h10 = Date.UTC(2026, 11, 8, 10, 0, 0);
  const h11 = h10 + HOUR;
  const h12 = h11 + HOUR;

  // Tail replaces same minute in day file
  const dayM0 = makeRow(h11, { pnl: eight(i => i === 0 ? [100, 0, 0, 0, 0, 0] : ZERO_CELL) });
  const tailM0 = makeRow(h11, { pnl: eight(i => i === 0 ? [250, 0, 0, 0, 0, 0] : ZERO_CELL) });
  const tailM1 = makeRow(h11 + MIN, { pnl: eight(i => i === 0 ? [50, 0, 0, 0, 0, 0] : ZERO_CELL) });
  const mergedMins = mergeLiveMinutes([dayM0], [tailM0, tailM1]);
  assert.equal(mergedMins.length, 2);
  assert.equal(mergedMins[0]!.all[0], 250, 'tail replaces day file for the same minute');
  assert.equal(mergedMins[1]!.all[0], 50);

  // 1h rollup vs minutes for tfMs >= HOUR:
  // - h10: only in rollup (bought = 1000) -> rollup used
  // - h11: in rollup (bought = 2000, coverMs = HOUR) AND all 60 minutes in day+tail (bought = 3000, coverMs = HOUR) -> minutes used (3000, NOT 5000!)
  // - h12: only in minutes (10 minutes, bought = 600) -> minutes used
  const rollupH10 = makeRow(h10, { coverMs: HOUR, pnl: eight(i => i === 0 ? [1000, 0, 0, 0, 0, 0] : ZERO_CELL) });
  const rollupH11 = makeRow(h11, { coverMs: HOUR, pnl: eight(i => i === 0 ? [2000, 0, 0, 0, 0, 0] : ZERO_CELL) });
  const minsH11 = Array.from({ length: 60 }, (_, m) => makeRow(h11 + m * MIN, { pnl: eight(i => i === 0 ? [50, 0, 0, 0, 0, 0] : ZERO_CELL) }));
  const minsH12 = Array.from({ length: 10 }, (_, m) => makeRow(h12 + m * MIN, { pnl: eight(i => i === 0 ? [60, 0, 0, 0, 0, 0] : ZERO_CELL) }));

  const data: LiveFlowDataView = { dayRows: [...minsH11.slice(0, 55), ...minsH12.slice(0, 5)], tailRows: [...minsH11.slice(55), ...minsH12.slice(5)], tailAt: h12 + 10 * MIN, rollupRows: [rollupH10, rollupH11] };
  const merged = mergeLiveRowsForTf(data, HOUR, null);
  const bars = barsOf(merged, HOUR, { kind: 'preset', group: 'all' });
  assert.equal(bars.length, 3);
  assert.equal(bars[0]!.t, h10); assert.equal(bars[0]!.bought, 1000); assert.equal(bars[0]!.coverMs, HOUR);
  assert.equal(bars[1]!.t, h11); assert.equal(bars[1]!.bought, 3000, 'minutes replace rollup for h11 without double counting'); assert.equal(bars[1]!.coverMs, HOUR);
  assert.equal(bars[2]!.t, h12); assert.equal(bars[2]!.bought, 600); assert.equal(bars[2]!.coverMs, 10 * MIN);

  // If tail only overlaps the last 10 min of h11 while today's day file hasn't arrived yet, rollup (60 min) wins without double counting
  const partialOverlap: LiveFlowDataView = { dayRows: [], tailRows: [...minsH11.slice(50), ...minsH12], tailAt: h12 + 10 * MIN, rollupRows: [rollupH10, rollupH11] };
  const barsPartial = barsOf(mergeLiveRowsForTf(partialOverlap, HOUR, null), HOUR, { kind: 'preset', group: 'all' });
  assert.equal(barsPartial[1]!.bought, 2000, 'full rollup hour is not clobbered or double-counted by partial tail overlap');
  assert.equal(barsPartial[1]!.coverMs, HOUR);
});

test('bars add up to the minutes across groups (+PnL, −PnL, Everyone, single band, No group)', () => {
  const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
  const rows = [
    makeRow(t0, {
      pnl: eight(i => i === 0 ? [100, 10, 20, 30, 5, 2] : i === 4 ? [10, 50, 40, 5, 0, 3] : ZERO_CELL),
      pnlOther: [7, 8, 9, 10, 1, 2],
    }),
    makeRow(t0 + MIN, {
      pnl: eight(i => i === 1 ? [200, 30, 40, 10, 0, 0] : i === 6 ? [0, 20, 80, 15, 4, 1] : ZERO_CELL),
      pnlOther: [3, 2, 1, 0, 0, 0],
    }),
    makeRow(t0 + 2 * MIN, {
      pnl: eight(i => i === 3 ? [50, 5, 5, 25, 2, 1] : ZERO_CELL),
    }),
  ];
  const picks: LiveFlowPick[] = [
    { kind: 'preset', group: 'profitable' },
    { kind: 'preset', group: 'losing' },
    { kind: 'preset', group: 'all' },
    { kind: 'band', split: 'pnl', key: 'pnl8', index: 0 },
    { kind: 'other', split: 'pnl' },
  ];
  for (const pick of picks) {
    const [bar] = barsOf(rows, 5 * MIN, pick);
    assert.ok(bar);
    const sumBought = rows.reduce((s, r) => s + cellBought(cellOfGroup(r, pick)), 0);
    const sumSold = rows.reduce((s, r) => s + cellSold(cellOfGroup(r, pick)), 0);
    const sumNet = rows.reduce((s, r) => s + cellNet(cellOfGroup(r, pick)), 0);
    assert.equal(bar.bought, sumBought);
    assert.equal(bar.sold, sumSold);
    assert.equal(bar.net, sumNet);
  }
  // Profitable + losing + other === Everyone
  const [pos] = barsOf(rows, 5 * MIN, { kind: 'preset', group: 'profitable' });
  const [neg] = barsOf(rows, 5 * MIN, { kind: 'preset', group: 'losing' });
  const [oth] = barsOf(rows, 5 * MIN, { kind: 'other', split: 'pnl' });
  const [all] = barsOf(rows, 5 * MIN, { kind: 'preset', group: 'all' });
  assert.equal(pos!.bought + neg!.bought + oth!.bought, all!.bought);
  assert.equal(pos!.sold + neg!.sold + oth!.sold, all!.sold);
  assert.equal(pos!.net + neg!.net + oth!.net, all!.net);
});

test('a bar recorded in part is short, a bar with no rows is a gap, and the foot says how much was recorded', () => {
  const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
  const c0 = Array.from({ length: 5 }, (_, m) => makeRow(t0 + m * MIN, { coverMs: MIN, pnl: eight(i => i === 0 ? [100, 0, 0, 0, 0, 0] : ZERO_CELL) }));
  // Bar 1: only 3 of 5 minutes recorded -> 60 %
  const c1 = Array.from({ length: 3 }, (_, m) => makeRow(t0 + 5 * MIN + m * MIN, { coverMs: MIN, pnl: eight(i => i === 0 ? [100, 0, 0, 0, 0, 0] : ZERO_CELL) }));
  // Bar 2: no rows -> gap. Bar 3: 5 minutes, one with a 30 s outage -> 90 %
  const c3 = Array.from({ length: 5 }, (_, m) => makeRow(t0 + 15 * MIN + m * MIN, { coverMs: m === 2 ? 30_000 : MIN, pnl: eight(i => i === 0 ? [100, 0, 0, 0, 0, 0] : ZERO_CELL) }));

  const bars = barsOf([...c0, ...c1, ...c3], 5 * MIN, { kind: 'preset', group: 'all' });
  assert.deepEqual(bars.map(b => b.t), [t0, t0 + 5 * MIN, t0 + 15 * MIN], 'gap bar produces no slot');
  assert.deepEqual(bars.map(b => b.share), [1, 0.6, 0.9]);
  const since = t0 - DAY, edge = t0 + DAY;
  const covers = bars.map(b => slotCover(b.t, 5 * MIN, b.coverMs, since, edge));
  assert.deepEqual(covers.map(c => c.state), ['whole', 'short', 'short']);
  assert.equal(slotCover(t0 + 10 * MIN, 5 * MIN, 0, since, edge).state, 'missing');
  assert.match(laneTableFoot(bars[1]!, covers[1]!), /60% recorded/);
  assert.doesNotMatch(laneTableFoot(bars[0]!, covers[0]!), /recorded/);
});

test('units: coins divide each row by its own price before summing, never total dollars over one price', () => {
  const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
  const r0 = makeRow(t0, { price: 100_000, pnl: eight(i => i === 0 ? [100_000, 0, 0, 0, 0, 0] : ZERO_CELL) }); // 1.0 BTC bought
  const r1 = makeRow(t0 + MIN, { price: 50_000, pnl: eight(i => i === 0 ? [100_000, 0, 0, 0, 0, 0] : ZERO_CELL) }); // 2.0 BTC bought
  const [bar] = barsOf([r0, r1], 5 * MIN, { kind: 'preset', group: 'all' });
  assert.ok(bar);
  assert.equal(bar.bought, 200_000);
  const [coinBar] = barsOf([r0, r1], 5 * MIN, { kind: 'preset', group: 'all' }, true);
  assert.ok(coinBar && Math.abs(coinBar.bought - 3) < 1e-12, `expected 3 BTC, got ${coinBar?.bought}`);
  assert.ok(Math.abs(coinBar.net - 3) < 1e-12);

  const lanes = flowLanes(false, 'pnl', false), cover = slotCover(bar.t, 5 * MIN, bar.coverMs, t0 - DAY, t0 + DAY);
  try {
    setUnits('usd');
    const usdCard = laneCardLines({ slot: bar, lanes, hidden: new Set(), pointed: 2, cover, split: 'pnl', labels: null, coins: false });
    assert.equal(usdCard.find(l => l.label === 'Everyone')?.text, '+$200K');
    setUnits('coin');
    const coinCard = laneCardLines({ slot: bar, lanes, hidden: new Set(), pointed: 2, cover, split: 'pnl', labels: null, coins: true });
    assert.equal(coinCard.find(l => l.label === 'Everyone')?.text, '+3 BTC');
    // In words: the lane under the pointer, else the lane shown alone, else Everyone.
    const said = (pointed: number, solo: string | null): string | undefined => laneCardLines({ slot: bar, lanes, hidden: new Set(), pointed, solo, cover, split: 'pnl', labels: null, coins: false }).find(l => l.wrap)?.label;
    assert.equal(said(-1, null), 'Everyone');
    assert.equal(said(-1, 'minus'), '−PnL');
    assert.equal(said(0, 'minus'), '+PnL');
    // How unusual: each lit lane's σ in neutral ink, a flat baseline in words, nothing for an unlit bar or a lane switched off.
    const unusualOf = (unusual?: (number | undefined)[], hidden = new Set<string>()) => laneCardLines({ slot: bar, lanes, hidden, pointed: 2, cover, split: 'pnl', labels: null, coins: false, unusual })
      .filter(l => l.label === 'Unusual').map(l => [l.text, l.color ?? null]);
    assert.deepEqual(unusualOf([2.43, undefined, 0, undefined]), [['+PnL · 2.4σ above its baseline', null], ['Everyone · Above a flat baseline', null]]);
    assert.deepEqual(unusualOf(undefined), []);
    assert.deepEqual(unusualOf([undefined, undefined, undefined, undefined]), []);
    assert.deepEqual(unusualOf([2.43, undefined, 3.1, undefined], new Set(['plus'])), [['Everyone · 3.1σ above its baseline', null]]);
  } finally {
    setUnits('usd');
  }
});

/* ------------------------------------------- table, colours, sign & Range -- */

test('table rows add up to Everyone across both PnL and size splits, full and capped', () => {
  const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
  const pnl = eight(i => [100 * (i + 1), 10 * (i + 1), 20 * (i + 1), 30 * (i + 1), i, 1]);
  const size = eight(i => [50 * (i + 1), 5 * (i + 1), 10 * (i + 1), 15 * (i + 1), 0, 0]);
  const pnlOther: LiveCell = [55, 44, 33, 22, 11, 9];
  const makers: LiveCell = [12, 8, 6, 4, 0, 0];
  const row = makeRow(t0, { price: 80_000, pnl, pnlOther, size, makers });
  const totalBought = cellBought(row.all), totalSold = cellSold(row.all), totalNet = cellNet(row.all);

  for (const split of ['pnl', 'size'] as const) {
    for (const cap of [9, 6, 3, 1]) {
      const rows = laneTableRows(barsOf([row], MIN, { kind: 'preset', group: 'all' })[0]!, split, cap, 'Unlabelled');
      assert.equal(rows.length, Math.min(9, cap));
      const sumB = rows.reduce((s, r) => s + r.bought, 0);
      const sumS = rows.reduce((s, r) => s + r.sold, 0);
      const sumN = rows.reduce((s, r) => s + r.net, 0);
      assert.equal(sumB, totalBought, `${split} cap=${cap} bought adds up to Everyone`);
      assert.equal(sumS, totalSold, `${split} cap=${cap} sold adds up to Everyone`);
      assert.equal(sumN, totalNet, `${split} cap=${cap} net adds up to Everyone`);
      const sumBC = rows.reduce((s, r) => s + r.boughtCoin, 0);
      const sumSC = rows.reduce((s, r) => s + r.soldCoin, 0);
      assert.ok(Math.abs(sumBC - totalBought / 80_000) < 1e-9);
      assert.ok(Math.abs(sumSC - totalSold / 80_000) < 1e-9);
      if (cap < 9) assert.equal(rows.filter(r => r.pick === null).length, 1, 'one row of the bands added up, which is not pickable');
      if (cap >= 3 && cap < 9) assert.equal(rows[rows.length - 1]!.pick?.kind, 'other', 'the takers in no band keep the last row');
    }
  }
});

test('two-sided colours: positive buy, negative sell, tie neutral; the sentence names no minus sign; what cannot be told apart said only when non-zero', () => {
  const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
  const p = paletteOf('dark');
  const lanes = flowLanes(false, 'pnl', false);
  const cardOf = (row: LiveFlowRow): ReturnType<typeof laneCardLines> => {
    const slot = barsOf([row], MIN, { kind: 'preset', group: 'all' })[0]!;
    return laneCardLines({ slot, lanes, hidden: new Set(), pointed: 2, cover: slotCover(slot.t, MIN, slot.coverMs, t0 - DAY, t0 + DAY), split: 'pnl', labels: null, coins: false });
  };
  setUnits('usd');
  // Tie bar: bought === sold (1000 === 1000), nothing unknown
  const tieRow = makeRow(t0, { pnl: eight(i => i === 0 ? [600, 300, 700, 400, 0, 0] : ZERO_CELL) });
  const tieCard = cardOf(tieRow);
  assert.equal(tieCard.find(l => l.label === 'Everyone')?.color, 'text', 'tie has neither buy nor sell colour');
  const said = tieCard.filter(l => l.wrap).map(l => l.text).join(' ');
  assert.match(said, /As much bought as sold/);
  assert.doesNotMatch(said, /could not be told apart/, 'nothing unknown, nothing said');
  assert.doesNotMatch(said, /[−]/, 'no minus sign beside named opened or closed parts');
  const tCells = laneTableCells(laneTableRows(barsOf([tieRow], MIN, { kind: 'preset', group: 'all' })[0]!, 'pnl', 9, 'Unlabelled'), true, p, false);
  assert.equal(tCells[0]![3]!.color, undefined, 'table Net tie cell has neither colour');

  // Buying and selling lanes take the buy and sell colours.
  const buyCard = cardOf(makeRow(t0, { pnl: eight(i => i === 0 ? [900, 0, 0, 100, 0, 0] : i === 4 ? [0, 300, 200, 0, 0, 0] : ZERO_CELL) }));
  assert.equal(buyCard.find(l => l.label === '+PnL')?.color, 'below');
  assert.equal(buyCard.find(l => l.label === '−PnL')?.color, 'above');

  // A bar with something unknown says it.
  const unkCard = cardOf(makeRow(t0, { pnl: eight(i => i === 0 ? [500, 100, 200, 50, 75, 25] : ZERO_CELL) }));
  assert.match(unkCard.filter(l => l.wrap).map(l => l.text).join(' '), /\$75 could not be told apart/);
});

test('Range summary snaps to whole bars and sums each lane, the four parts and the share recorded', () => {
  setUnits('usd');
  const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
  const r0 = makeRow(t0, { coverMs: MIN, pnl: eight(i => i === 0 ? [1000, 200, 300, 400, 50, 0] : ZERO_CELL) });
  const r1 = makeRow(t0 + MIN, { coverMs: 30_000, pnl: eight(i => i === 0 ? [500, 100, 100, 200, 0, 20] : ZERO_CELL) });
  const slots = buildSlots([r0, r1], MIN, t0, t0 + 2 * MIN);
  const lanes = flowLanes(false, 'pnl', false);
  const held: LaneRangeHeld = { key: 'k', step: MIN, slots, lanes, hidden: new Set(), split: 'pnl', since: t0, edge: t0 + HOUR, replayAt: null, known: () => true };
  const sel = { t0: t0 + 10_000, t1: t0 + 2 * MIN - 5_000, p0: null, p1: null, draft: false, live: false, pane: 'positions' as const };
  const stretch = laneStretch(held, sel);
  assert.equal(stretch.t0, t0, 'snapped to the bar the selection starts in');
  assert.equal(stretch.bars, 2);
  const plus = laneFigures(stretch.slot, lanes[0]!, false);
  assert.equal(plus.bought, 2150);
  assert.equal(plus.sold, 720);
  assert.equal(plus.net, 1430);
  assert.equal(stretch.slot.coverMs, 90_000);

  const lines = laneRangeLines(sel, held, true, false);
  assert.ok(lines.length > 3);
  const plusLine = lines.find(l => l.cells[0] === '+PnL');
  assert.ok(plusLine, 'a line per lane');
  assert.equal(plusLine.tone, 'buy');
  assert.equal(lines.find(l => l.key === 'ml-cover')?.cells[1], '75% of 2 min', 'time recorded of the time selected, never rounded up to the whole');
});

/* ------------------------------------------- incremental bar cache -- */

test('FlowSlotCache reuses closed bars and rebuilds only the bar under way on a tail tick', () => {
  const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
  const c0 = Array.from({ length: 5 }, (_, m) => makeRow(t0 + m * MIN, { pnl: eight(i => i === 0 ? [100, 0, 0, 0, 0, 0] : ZERO_CELL) }));
  const c1 = Array.from({ length: 5 }, (_, m) => makeRow(t0 + 5 * MIN + m * MIN, { pnl: eight(i => i === 0 ? [200, 0, 0, 0, 0, 0] : ZERO_CELL) }));
  const open1 = [makeRow(t0 + 10 * MIN, { coverMs: 20_000, pnl: eight(i => i === 0 ? [50, 0, 0, 0, 0, 0] : ZERO_CELL) })];
  const open2 = [makeRow(t0 + 10 * MIN, { coverMs: 40_000, pnl: eight(i => i === 0 ? [175, 0, 0, 0, 0, 0] : ZERO_CELL) })];
  const cache = new FlowSlotCache();
  const q = { historyVersion: 1, tailVersion: 1, tailChangedFrom: t0 + 10 * MIN, step: 5 * MIN, replayAt: null, from: t0, to: t0 + 15 * MIN };

  const bars1 = cache.get(q, () => ({ dayRows: [...c0, ...c1], tailRows: open1, tailAt: t0 + 10 * MIN + 20_000, rollupRows: [] }));
  assert.equal(bars1.length, 3);
  assert.equal(cache.lastBuilt, 3);

  const barsSame = cache.get(q, () => ({ dayRows: [...c0, ...c1], tailRows: open1, tailAt: t0 + 10 * MIN + 20_000, rollupRows: [] }));
  assert.deepEqual(barsSame.map((b, i) => b === bars1[i]), [true, true, true], 'a repeat frame does no work');
  assert.equal(cache.lastBuilt, 0);

  const bars2 = cache.get({ ...q, tailVersion: 2 }, () => ({ dayRows: [...c0, ...c1], tailRows: open2, tailAt: t0 + 10 * MIN + 40_000, rollupRows: [] }));
  assert.equal(cache.lastBuilt, 1, 'only the bar under way is rebuilt on a tail tick');
  assert.equal(bars2[0], bars1[0], 'closed bar 0 keeps object identity');
  assert.equal(bars2[1], bars1[1], 'closed bar 1 keeps object identity');
  assert.notEqual(bars2[2], bars1[2]);
  assert.equal(laneFigures(bars2[2]!, { pick: { kind: 'preset', group: 'all' } }, false).bought, 175);
});

/* ------------------------------------------- reader gate, clock, queue -- */

test('what the files held speak for: nothing before they are read, a day once read (today up to the read), the tail its half hour, never a failed file', async () => {
  const day = Date.UTC(2026, 11, 8, 0, 0, 0), now = day + 12 * HOUR;
  const tailUrl = liveFlowUrls(LEVELS_URL)!.tail, todayUrl = liveFlowUrls(LEVELS_URL)!.day('2026-12-08');
  let failDay = true;
  const lf = new LiveFlows(async url => {
    if (url === tailUrl) return { status: 200, body: tailJson([makeRow(now - 10 * MIN)], now, day - DAY) };
    if (url === todayUrl) return failDay ? { status: 500, body: null } : { status: 200, body: dayJson('2026-12-08', [makeRow(day + HOUR)]) };
    return { status: 404, body: null };
  }, () => 'pass-1', () => LEVELS_URL);
  assert.equal(lf.knows(day + 2 * HOUR, day + 2 * HOUR + 5 * MIN, 5 * MIN), false, 'nothing read: nothing known');
  lf.ensure({ t0: day + HOUR, t1: now + MIN, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.equal(lf.knows(now - 20 * MIN, now - 15 * MIN, 5 * MIN), true, 'the tail speaks for its half hour');
  assert.equal(lf.knows(day + 2 * HOUR, day + 2 * HOUR + 5 * MIN, 5 * MIN), false, 'a day file that failed speaks for nothing');
  failDay = false;
  lf.accessChanged();
  lf.ensure({ t0: day + HOUR, t1: now + MIN, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.equal(lf.knows(day + 2 * HOUR, day + 2 * HOUR + 5 * MIN, 5 * MIN), true, 'a day read: an empty bar in it was recorded empty');
  assert.equal(lf.knows(day - 2 * HOUR, day - HOUR, 5 * MIN), false, 'a day never asked');
});

test('gate: nothing asked when not a member, hidden, other coin or other view', async () => {
  const asked: string[] = [];
  let pass: string | null = 'pass-1';
  const lf = new LiveFlows(async url => { asked.push(url); return { status: 200, body: null }; }, () => pass, () => LEVELS_URL);
  const now = Date.UTC(2026, 11, 8, 12, 0, 0);
  const base = { t0: now - 2 * HOUR, t1: now + 10 * MIN, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' };

  // Not a member
  pass = null;
  lf.ensure(base);
  await flush();
  assert.equal(asked.length, 0, 'nothing asked without pass');

  // Hidden page
  pass = 'pass-1';
  lf.ensure({ ...base, visible: false });
  await flush();
  assert.equal(asked.length, 0, 'nothing asked while hidden');

  // Other coin
  lf.ensure({ ...base, coin: 'ETH' });
  await flush();
  assert.equal(asked.length, 0, 'nothing asked on other coin');

  // Other view (New positions)
  lf.ensure({ ...base, active: false });
  await flush();
  assert.equal(asked.length, 0, 'nothing asked in another view');
});

test('tail clock (a minute live reaching present), today (5m), ended day (once) and rollup (15m)', async () => {
  const asked: string[] = [];
  const day = Date.UTC(2026, 11, 8, 0, 0, 0);
  let now = day + 12 * HOUR + 30_000;
  const tailUrl = liveFlowUrls(LEVELS_URL)!.tail;
  const todayUrl = liveFlowUrls(LEVELS_URL)!.day('2026-12-08');
  const yestUrl = liveFlowUrls(LEVELS_URL)!.day('2026-12-07');
  const rollupUrl = liveFlowUrls(LEVELS_URL)!.rollup;

  const lf = new LiveFlows(async url => {
    asked.push(url);
    if (url === tailUrl) return { status: 200, body: tailJson([makeRow(Math.floor(now / MIN) * MIN, { coverMs: 30_000 })], now, day - DAY) };
    if (url === todayUrl) return { status: 200, body: dayJson('2026-12-08', [makeRow(day + 11 * HOUR)]) };
    if (url === yestUrl) return { status: 200, body: dayJson('2026-12-07', [makeRow(day - HOUR)]) };
    if (url === rollupUrl) return { status: 200, body: rollupJson([makeRow(day - HOUR, { coverMs: HOUR })]) };
    return { status: 404, body: null };
  }, () => 'pass-1', () => LEVELS_URL);

  // Initial short-candle 2-day live view: asks tail, then today, then yesterday (newest first)
  lf.ensure({ t0: day - 6 * HOUR, t1: now + 5 * MIN, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.deepEqual(asked, [tailUrl, todayUrl, yestUrl]);
  assert.equal(lf.since, day - DAY);

  // 5 s later: tail not due yet
  asked.length = 0;
  now += 5_000;
  lf.ensure({ t0: day - 6 * HOUR, t1: now + 5 * MIN, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.deepEqual(asked, []);

  // A minute after the initial fetch: tail re-asked, days NOT re-asked
  now += LIVE_FLOW_TAIL_MS - 5_000;
  lf.ensure({ t0: day - 6 * HOUR, t1: now + 5 * MIN, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.deepEqual(asked, [tailUrl]);

  // Panned away from present: tail NOT asked even past a minute
  asked.length = 0;
  now += LIVE_FLOW_TAIL_MS;
  lf.ensure({ t0: day - 6 * HOUR, t1: day + 2 * HOUR, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.deepEqual(asked, [], 'tail not asked when view does not reach present');

  // 5 minutes later: today re-asked, ended day NOT re-asked
  now += LIVE_FLOW_TODAY_MS;
  lf.ensure({ t0: day - 6 * HOUR, t1: day + 2 * HOUR, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.deepEqual(asked, [todayUrl], 'today re-asked every 5 min; ended day asked once');

  // Long candle (>= 1h): asks rollup, then re-asks rollup only after 15 min while today refreshes every 5 min
  asked.length = 0;
  lf.ensure({ t0: day - 5 * DAY, t1: day + 2 * HOUR, tfMs: HOUR, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.deepEqual(asked, [rollupUrl]);

  // 5 min later: today refreshes, rollup does NOT
  asked.length = 0;
  now += LIVE_FLOW_TODAY_MS;
  lf.ensure({ t0: day - 5 * DAY, t1: day + 2 * HOUR, tfMs: HOUR, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.deepEqual(asked, [todayUrl]);

  // 10 min after rollup: today refreshes, rollup STILL does NOT
  asked.length = 0;
  now += LIVE_FLOW_TODAY_MS;
  lf.ensure({ t0: day - 5 * DAY, t1: day + 2 * HOUR, tfMs: HOUR, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.deepEqual(asked, [todayUrl]);

  // 15 min after rollup: both rollup and today refresh
  asked.length = 0;
  now += LIVE_FLOW_ROLLUP_MS - 2 * LIVE_FLOW_TODAY_MS;
  lf.ensure({ t0: day - 5 * DAY, t1: day + 2 * HOUR, tfMs: HOUR, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.deepEqual(asked, [rollupUrl, todayUrl]);
});

test('one request at a time, newest day first, the phone 3-day bound, and at most 8 days held', async () => {
  const day = Date.UTC(2026, 11, 10, 0, 0, 0);
  const now = day + 12 * HOUR;
  let inFlight = 0, maxInFlight = 0;
  const order: string[] = [];

  const lf = new LiveFlows(async url => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    order.push(url);
    await tick();
    inFlight--;
    const m = /live-flows\/(\d{4}-\d{2}-\d{2})\.json$/.exec(url);
    if (m) {
      const dStart = Date.parse(`${m[1]}T00:00:00Z`);
      return { status: 200, body: dayJson(m[1]!, [makeRow(dStart + HOUR)]) };
    }
    return { status: 200, body: tailJson([], now, day - 30 * DAY) };
  }, () => 'pass-1', () => LEVELS_URL);

  // 5-day view of 5m bars on a phone -> the newest 3 days, newest first, 1 request at a time
  lf.ensure({ t0: now - 5 * DAY, t1: now - 2 * HOUR, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC', days: LIVE_FLOW_PHONE_DAYS });
  await flush(25);
  assert.equal(maxInFlight, 1, 'strictly one request in flight at a time');
  const expectedDays = [utcDayName(day), utcDayName(day - DAY), utcDayName(day - 2 * DAY), utcDayName(day - 3 * DAY)];
  const fetchedDays = order.map(u => /live-flows\/(\d{4}-\d{2}-\d{2})\.json$/.exec(u)?.[1]).filter((d): d is string => typeof d === 'string');
  assert.equal(fetchedDays[0], expectedDays[0], 'newest day asked first');
  assert.ok(fetchedDays.length <= LIVE_FLOW_PHONE_DAYS + 1, 'bound to the newest 3 days of the view');
  for (let i = 1; i < fetchedDays.length; i++) assert.ok(fetchedDays[i]! < fetchedDays[i - 1]!, 'days fetched strictly newest first');

  // Pan across 12 distinct days -> cache never holds more than LIVE_FLOW_DAYS_KEPT (8)
  for (let offset = 0; offset < 12; offset++) {
    const d = day - offset * DAY;
    lf.ensure({ t0: d, t1: d + 12 * HOUR, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
    await flush();
    assert.ok(lf.heldDays <= LIVE_FLOW_DAYS_KEPT, `heldDays ${lf.heldDays} exceeds ${LIVE_FLOW_DAYS_KEPT}`);
  }
  assert.equal(lf.heldDays, LIVE_FLOW_DAYS_KEPT);
});

test('404 on tail marks featureOff (not past day 404); 403 refusal stops asks until accessChanged; 503 respects Retry-After', async () => {
  const day = Date.UTC(2026, 11, 8, 0, 0, 0);
  let now = day + 12 * HOUR;
  let responder: (url: string) => LiqAnswer = () => ({ status: 404, body: null });
  let calls = 0;
  let refusedPass: string | null = null;
  const lf = new LiveFlows(async url => { calls++; return responder(url); }, () => 'pass-1', () => LEVELS_URL, p => { refusedPass = p; });

  // 404 on tail -> featureOff
  lf.ensure({ t0: now - HOUR, t1: now + MIN, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.equal(lf.featureOff, true);
  assert.equal(calls, 1);

  // Subsequent ensures ask nothing while featureOff
  lf.ensure({ t0: now - HOUR, t1: now + MIN, tfMs: 5 * MIN, now: now + 60_000, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.equal(calls, 1);

  // 404 on an older day file is a gap, NOT featureOff
  lf.accessChanged();
  assert.equal(lf.featureOff, false);
  calls = 0;
  responder = () => ({ status: 404, body: null });
  lf.ensure({ t0: day - 2 * DAY, t1: day - DAY, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.equal(lf.featureOff, false, '404 on an older day file must not disable the feature');

  // 403 plus_required stops asks until accessChanged
  lf.accessChanged();
  responder = () => ({ status: 403, body: { error: 'plus_required' } });
  calls = 0;
  lf.ensure({ t0: now - HOUR, t1: now + MIN, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.equal(lf.refused, true);
  assert.equal(refusedPass, 'pass-1');
  const callsAfterRefusal = calls;
  lf.ensure({ t0: now - HOUR, t1: now + MIN, tfMs: 5 * MIN, now: now + 600_000, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.equal(calls, callsAfterRefusal, 'no further asks after 403 refusal');

  // accessChanged clears refusal; test 503 with Retry-After: 120s
  lf.accessChanged();
  responder = () => ({ status: 503, body: null, retryAfter: 120 });
  calls = 0;
  lf.ensure({ t0: now - HOUR, t1: now + MIN, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.equal(calls, 2, 'tail failed 503, then tried today day file once');
  assert.equal(lf.trouble, 'not-ready');

  calls = 0;
  now += 60_000; // still within 120s Retry-After
  lf.ensure({ t0: now - HOUR, t1: now + MIN, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.equal(calls, 0, 'respects 120s Retry-After');

  now += 60_000; // 120s elapsed
  responder = url => url.endsWith('/live-flows.json')
    ? { status: 200, body: tailJson([], now, day) }
    : { status: 200, body: dayJson('2026-12-08', []) };
  lf.ensure({ t0: now - HOUR, t1: now + MIN, tfMs: 5 * MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC' });
  await flush();
  assert.equal(calls, 2, 'retries once Retry-After elapses');
  assert.equal(lf.trouble, null);
});

test('replay: asks no tail and includes only whole minutes and whole hours before replayAt', async () => {
  const day = Date.UTC(2026, 11, 8, 0, 0, 0);
  const h10 = day + 10 * HOUR;
  const replayAt = h10 + 3 * MIN + 30_000; // 10:03:30 UTC
  const asked: string[] = [];
  const lf = new LiveFlows(async url => {
    asked.push(url);
    return {
      status: 200,
      body: dayJson('2026-12-08', [
        makeRow(h10, { pnl: eight(i => i === 0 ? [100, 0, 0, 0, 0, 0] : ZERO_CELL) }),
        makeRow(h10 + MIN, { pnl: eight(i => i === 0 ? [200, 0, 0, 0, 0, 0] : ZERO_CELL) }),
        makeRow(h10 + 2 * MIN, { pnl: eight(i => i === 0 ? [300, 0, 0, 0, 0, 0] : ZERO_CELL) }),
        // 10:03 ends at 10:04 > 10:03:30 -> NOT a whole minute before replayAt
        makeRow(h10 + 3 * MIN, { pnl: eight(i => i === 0 ? [999, 0, 0, 0, 0, 0] : ZERO_CELL) }),
        makeRow(h10 + 4 * MIN, { pnl: eight(i => i === 0 ? [999, 0, 0, 0, 0, 0] : ZERO_CELL) }),
      ]),
    };
  }, () => 'pass-1', () => LEVELS_URL);

  lf.ensure({ t0: h10, t1: h10 + 10 * MIN, tfMs: 5 * MIN, now: day + 12 * HOUR, visible: true, replayAt, active: true, coin: 'BTC' });
  await flush();
  assert.ok(asked.every(u => !u.endsWith('/live-flows.json')), 'replay never asks the live tail');

  const rows = mergeLiveRowsForTf(lf.dataView(), 5 * MIN, replayAt);
  assert.deepEqual(rows.map(r => r.t), [h10, h10 + MIN, h10 + 2 * MIN]);
  const [bar] = barsOf(rows, 5 * MIN, { kind: 'preset', group: 'all' });
  assert.ok(bar);
  assert.equal(bar.bought, 600, 'only whole minutes before replayAt counted');
  assert.equal(bar.share, 0.6, '3 of 5 minutes covered');

  // Hourly rollup row spanning replayAt (10:00..11:00) is excluded; whole prior hour (09:00..10:00) included
  const h09 = h10 - HOUR;
  const hRows = mergeLiveRowsForTf({
    dayRows: lf.dataView().dayRows,
    tailRows: [],
    tailAt: null,
    rollupRows: [
      makeRow(h09, { coverMs: HOUR, pnl: eight(i => i === 0 ? [5000, 0, 0, 0, 0, 0] : ZERO_CELL) }),
      makeRow(h10, { coverMs: HOUR, pnl: eight(i => i === 0 ? [99999, 0, 0, 0, 0, 0] : ZERO_CELL) }),
    ],
  }, HOUR, replayAt);
  const hBars = barsOf(hRows, HOUR, { kind: 'preset', group: 'all' });
  assert.equal(hBars.length, 2);
  assert.equal(hBars[0]!.t, h09); assert.equal(hBars[0]!.bought, 5000); assert.equal(hBars[0]!.share, 1);
  assert.equal(hBars[1]!.t, h10); assert.equal(hBars[1]!.bought, 600); assert.ok(hBars[1]!.share < 1);
});

test('saved view in lmf.positions defaults to positions, persists flow, and rejects unknown values', () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  assert.equal(readPositionsSettings(null).view, 'positions');
  assert.equal(readPositionsSettings('{"v":1,"view":"flow"}').view, 'flow');
  assert.equal(readPositionsSettings('{"v":1,"view":"other"}').view, 'positions');

  const prefs = new PositionsPrefs(storage);
  assert.equal(prefs.value.view, 'positions');
  prefs.set({ view: 'flow' });
  assert.equal(prefs.value.view, 'flow');
  assert.equal(JSON.parse(data.get(POSITIONS_STORE)!).view, 'flow');
  assert.equal(new PositionsPrefs(storage).value.view, 'flow');
});

test('pane and help wiring: view segment, hidden controls in flow view, and no forbidden methodology text', () => {
  const pane = fs.readFileSync('src/app/panes/positions-pane.ts', 'utf8');
  const main = fs.readFileSync('src/app/main.ts', 'utf8');
  const help = fs.readFileSync('src/app/help.ts', 'utf8');
  const guide = fs.readFileSync('src/app/guide/content.ts', 'utf8');
  assert.match(pane, /New positions/);
  assert.match(pane, /Market orders/);
  assert.match(pane, /this\.#sizes\.hidden !== isFlow/);
  assert.match(pane, /this\.#legend\.hidden !== isFlow/);
  assert.match(pane, /Hyperliquid BTC market orders/);
  assert.match(pane, /flowStep\(/);
  assert.match(main, /new LiveFlows\(/);
  assert.match(help, /id: 'flow'/);
  assert.match(guide, /\*\*Market orders\*\*/);
});

test('the live window: its day files read while the view reaches now, past 00:00 UTC too; Delayed counted between reads, never by the file\'s clock', async () => {
  const asked: string[] = [];
  const day = Date.UTC(2026, 11, 9, 0, 0, 0);
  let now = day + 30 * MIN + 20_000, at = now - 3_000;
  const urls = liveFlowUrls(LEVELS_URL)!;
  const lf = new LiveFlows(async url => {
    asked.push(url);
    if (url === urls.tail) return { status: 200, body: tailJson([makeRow(Math.floor(at / MIN) * MIN, { coverMs: 17_000 })], at, day - 2 * DAY) };
    if (url === urls.day('2026-12-09')) return { status: 200, body: dayJson('2026-12-09', [makeRow(day)]) };
    if (url === urls.day('2026-12-08')) return { status: 200, body: dayJson('2026-12-08', [makeRow(day - HOUR)]) };
    return { status: 404, body: null };
  }, () => 'pass-1', () => LEVELS_URL);
  // A view of the last 20 minutes in bars of a minute: the tail and today's file alone; a 60-minute window reaching back to 23:31 adds yesterday's.
  const view = (liveFrom?: number): LiveFlowsEnsure => ({ t0: now - 20 * MIN, t1: now + MIN, tfMs: MIN, now, visible: true, replayAt: null, active: true, coin: 'BTC', liveFrom });
  lf.ensure(view(Math.floor(now / MIN) * MIN - 4 * MIN));
  await flush();
  assert.deepEqual(asked, [urls.tail, urls.day('2026-12-09')]);
  asked.length = 0;
  lf.ensure(view(Math.floor(now / MIN) * MIN - 59 * MIN));
  await flush();
  assert.deepEqual(asked, [urls.day('2026-12-08')], 'the window\'s day before 00:00 UTC');
  assert.equal(lf.tailStillMs, 0);

  // Read again with a newer moment: never Delayed, however far the file's clock is from this page's.
  asked.length = 0; now += LIVE_FLOW_TAIL_MS; at += LIVE_FLOW_TAIL_MS;
  lf.ensure(view()); await flush();
  assert.deepEqual(asked, [urls.tail]); assert.equal(lf.tailStillMs, 0);
  // Read again and again with the same moment: still that long, counted from the read where it last moved on.
  for (let i = 0; i < 7; i++) { now += LIVE_FLOW_TAIL_MS; lf.ensure(view()); await flush(); }
  assert.equal(lf.tailStillMs, 7 * LIVE_FLOW_TAIL_MS);
  // Time without a read (a hidden tab) adds nothing.
  now += 10 * MIN;
  assert.equal(lf.tailStillMs, 7 * LIVE_FLOW_TAIL_MS);
});

test('the Range card: a row a lane, kept in place; pointing shows a lane and lights it in the pane; a press keeps it through refreshes; another selection lets it go; one motion a selection', async () => {
  const page = new FakePage(), done = page.install();
  try {
    const t0 = Date.UTC(2026, 11, 9, 10);
    const cell = (lo: number, lc: number, so: number, sc: number, bu: number, su: number): LiveCell => [lo, lc, so, sc, bu, su];
    // +PnL bought 60K (40K opened longs, 20K closed shorts) and sold 10K; −PnL sold 30K; nobody else.
    const pnl = eight(i => i === 0 ? cell(40_000, 10_000, 0, 20_000, 0, 0) : i === 5 ? cell(0, 30_000, 0, 0, 0, 0) : ZERO_CELL);
    const slot = sumSlot(t0, 2 * MIN, [makeRow(t0, { pnl }), makeRow(t0 + MIN)]);
    const lanes = flowLanes(false, 'pnl', false);
    const card = new FlowRangeCard();
    page.body.append(card.root as unknown as FakeElement);
    let told = 0; card.onFocus = () => { told++; };
    const input = { slot, lanes, hidden: new Set<string>(), solo: null, coins: false, key: 'positions|1|2', draft: false, foot: 'Recorded 2 min' };
    setUnits('usd');
    card.update(input);
    const rows = card.root.querySelectorAll('.mo-lane') as unknown as FakeElement[];
    assert.equal(rows.length, 4);
    const text = (n: FakeElement): string => n.textContent ?? '';
    assert.deepEqual([...rows[0]!.children].map(c => text(c as FakeElement)), ['+PnL', '$60K', '$10K', '', '+$50K']);
    assert.equal(text(rows[1]!.children[4] as FakeElement), '−$30K');
    assert.ok((rows[0]!.children[4] as FakeElement).classList.contains('buy') && (rows[1]!.children[4] as FakeElement).classList.contains('sell'), 'the net in the colour of its sign');
    const head = (): string => text(card.root.querySelector('.mo-detail-head') as unknown as FakeElement);
    assert.match(head(), /^Everyone · /, 'below: Everyone until a lane is pointed at or kept');
    assert.equal(card.lit, null);

    rows[0]!.dispatchEvent(new FakeEvent('pointerenter'));
    assert.equal(card.lit, 'plus'); assert.equal(told, 1); assert.match(head(), /^\+PnL · /);
    const parts = card.root.querySelectorAll('.mo-part') as unknown as FakeElement[];
    assert.deepEqual(parts.slice(0, 3).map(p => [text(p.children[1] as FakeElement), text(p.children[2] as FakeElement)]), [['$40K', '67%'], ['$20K', '33%'], ['$0', '—']], 'its bought split, opened first');
    (card.root as unknown as FakeElement).dispatchEvent(new FakeEvent('pointerleave'));
    assert.equal(card.lit, null); assert.equal(told, 2); assert.match(head(), /^Everyone/);

    rows[1]!.click();
    assert.match(head(), /^−PnL · Pinned · /);
    assert.equal(card.lit, null, 'kept below, lit in the pane only while pointed at');
    assert.equal(rows[1]!.getAttribute('aria-pressed'), 'true');
    card.update(input); // a live refresh: the same rows, the lane still kept
    assert.equal(card.root.querySelectorAll('.mo-lane')[1], rows[1]);
    assert.match(head(), /^−PnL · Pinned/);
    rows[1]!.click();
    assert.match(head(), /^Everyone/, 'a second press lets it go');
    rows[0]!.click();
    card.update({ ...input, key: 'positions|1|3' });
    assert.match(head(), /^Everyone/, 'another selection lets a kept lane go');
    card.update({ ...input, solo: 'minus', key: 'positions|1|3' });
    assert.match(head(), /^−PnL/, 'the lane the pane shows alone, where none is pointed at or kept');

    // The motion: the bars grow once for a selection made, not for a draft or a refresh.
    card.update({ ...input, key: 'positions|5|6', draft: true });
    await tick(); await tick();
    assert.equal(card.root.classList.contains('grown'), false, 'not while dragging');
    card.update({ ...input, key: 'positions|5|6' });
    assert.equal(card.root.classList.contains('grown'), false);
    await tick(); await tick();
    assert.equal(card.root.classList.contains('grown'), true);
    card.update({ ...input, key: 'positions|5|6' });
    assert.equal(card.root.classList.contains('grown'), true, 'a refresh plays nothing');

    // Off the page (the panel closed, Show switched away): nothing lit, whatever was pointed at.
    rows[2]!.dispatchEvent(new FakeEvent('pointerenter'));
    assert.equal(card.lit, 'all');
    card.root.remove();
    assert.equal(card.lit, null);
    // Put back (the panel opened again): taken away under the pointer it heard no pointerleave, and nothing is pointed at now.
    card.update({ ...input, key: 'positions|5|6' });
    page.body.append(card.root as unknown as FakeElement);
    assert.equal(card.lit, null);
  } finally { setUnits('usd'); done(); }
});

test('the Range card\'s selection key: a live selection moving on to the next minute is the same one; another end, start, pane or box is not', () => {
  const t0 = Date.UTC(2026, 11, 9, 10);
  const live = { t0, t1: t0 + 5 * MIN, p0: null, p1: null, live: true, draft: false, pane: 'positions' as const };
  assert.equal(rangeCardKey({ ...live, t1: t0 + 6 * MIN }), rangeCardKey(live), 'its end moved on with the clock');
  const done = { ...live, live: false };
  assert.notEqual(rangeCardKey({ ...done, t1: t0 + 6 * MIN }), rangeCardKey(done));
  assert.notEqual(rangeCardKey({ ...live, t0: t0 - MIN }), rangeCardKey(live));
  assert.notEqual(rangeCardKey({ ...done, pane: undefined }), rangeCardKey(done), 'the map\'s selection of the same minutes');
  assert.notEqual(rangeCardKey({ ...done, pane: undefined, p0: 1, p1: 2 }), rangeCardKey({ ...done, pane: undefined, p0: 1, p1: 3 }), 'another box');
});

/* -------------------------------------------- the table's fold and figures -- */

test('Market orders table: nine rows where they fit; folded, the takers in no band keep their row and the leaders and the group locked are kept', () => {
  setUnits('usd');
  const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
  // Made-up figures: [opened longs, closed longs, opened shorts, closed shorts, buys not told apart, sells not told apart].
  const cells: LiveCell[] = [
    [31_000, 29_500, 0, 0, 0, 0], [9_000, 6_500, 0, 0, 0, 0], [2_200, 2_900, 0, 0, 0, 0], [7_400, 3_100, 0, 0, 0, 0],
    [5_600, 12_400, 0, 0, 0, 0], [4_100, 900, 0, 0, 0, 0], [24_000, 1_200, 0, 0, 0, 0], [2_600, 38_000, 0, 0, 0, 0],
  ];
  const row = makeRow(t0, { pnl: cells, pnlOther: [3_300, 19_000, 0, 0, 0, 0] });
  const slot = barsOf([row], MIN, { kind: 'preset', group: 'all' })[0]!;
  const bandAt = (i: number): LiveFlowPick => ({ kind: 'band', split: 'pnl', key: flowBandOrder('pnl')[i]!.key, index: i });
  const indexOf = (r: { pick: LiveFlowPick | null }): number | string => r.pick === null ? 'others' : r.pick.kind === 'band' ? r.pick.index : r.pick.kind;

  assert.equal(LANE_TABLE_ROWS, 9);
  assert.equal(laneTableRowCap(170), 9, 'a pane of 170 px shows every row');
  assert.equal(laneTableRowCap(120), 6);
  assert.deepEqual(laneTableRows(slot, 'pnl', 9, 'Unlabelled').map(indexOf), [0, 1, 2, 3, 4, 5, 6, 7, 'other']);

  // Six rows: the largest net buyer (6), net seller (7), buyer (0) and seller (4, once 7 and 0 are kept), in their order, then the rest, then no band.
  const six = laneTableRows(slot, 'pnl', 6, 'Unlabelled');
  assert.deepEqual(six.map(indexOf), [0, 4, 6, 7, 'others', 'other']);
  assert.equal(six[4]!.name, '4 others');
  assert.equal(six[4]!.net, (9_000 - 6_500) + (2_200 - 2_900) + (7_400 - 3_100) + (4_100 - 900));
  // The group locked is kept first, whatever it traded.
  assert.deepEqual(laneTableRows(slot, 'pnl', 6, 'Unlabelled', bandAt(2)).map(indexOf), [0, 2, 6, 7, 'others', 'other']);
  // However short, the rows add up to everyone, and the takers in no band are never added to a group.
  for (const cap of [3, 4, 5, 6, 7, 8]) {
    const rows = laneTableRows(slot, 'pnl', cap, 'Unlabelled', bandAt(5));
    assert.equal(rows.length, cap);
    assert.equal(indexOf(rows[rows.length - 1]!), 'other');
    assert.equal(rows.reduce((s, r) => s + r.net, 0), cellNet(row.all));
    if (cap >= 4) assert.ok(rows.some(r => indexOf(r) === 5), `cap ${cap} keeps the group locked`);
  }
});

test('Market orders table: one precision for every coin figure, a measured zero 0, a crumb <0.1, signs on the net', () => {
  assert.deepEqual([150, 61.4, 5, 0.5].map(coinTableDecimals), [0, 1, 2, 3]);
  assert.equal(coinTableText(61.4, 1), '61.4');
  assert.equal(coinTableText(0.0563, 1), '0.1');
  assert.equal(coinTableText(0.04, 1), '<0.1');
  assert.equal(coinTableText(0.04, 1, true), '+<0.1');
  assert.equal(coinTableText(-27.36, 1, true), '−27.4');
  assert.equal(coinTableText(1234.4, 0), '1,234');
  assert.equal(coinTableText(0, 2, true), '0');
  setUnits('coin');
  try {
    const p = paletteOf('dark');
    const rows = [
      { name: 'A', pick: null, bought: 0, sold: 0, net: 0, boughtCoin: 61.4, soldCoin: 0.0563, netCoin: 61.3437 },
      { name: 'B', pick: null, bought: 0, sold: 0, net: 0, boughtCoin: 1.2, soldCoin: 14.7, netCoin: -13.5 },
    ];
    const cells = liveFlowTableCells(rows, p, true);
    assert.deepEqual(cells.map(r => r.slice(1).map(c => c.text)), [['61.4', '0.1', '+61.3'], ['1.2', '14.7', '−13.5']]);
  } finally {
    setUnits('usd');
  }
});

test('the group locked: compared by group, said by its net, its share of everyone\'s buys and sells, and its bar in words', () => {
  setUnits('usd');
  assert.ok(samePick({ kind: 'band', split: 'pnl', key: 'pnl8', index: 0 }, { kind: 'band', split: 'pnl', key: 'pnl8', index: 0 }));
  assert.ok(!samePick({ kind: 'band', split: 'pnl', key: 'pnl8', index: 0 }, { kind: 'band', split: 'size', key: 'size16', index: 0 }));
  assert.ok(samePick({ kind: 'other', split: 'pnl' }, { kind: 'other', split: 'pnl' }));
  assert.ok(!samePick({ kind: 'other', split: 'pnl' }, { kind: 'preset', group: 'all' }));
  const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
  const row = makeRow(t0, { pnl: eight(i => i === 7 ? [1_000, 3_000, 0, 0, 0, 0] : i === 0 ? [3_000, 1_000, 0, 0, 0, 0] : ZERO_CELL) });
  const slot = barsOf([row], MIN, { kind: 'preset', group: 'all' })[0]!;
  const lines = focusLines(slot, { name: 'Locked', pick: { kind: 'band', split: 'pnl', key: flowBandOrder('pnl')[7]!.key, index: 7 } }, false);
  assert.equal(lines[0]!.label, 'Locked');
  assert.equal(lines[0]!.text, '−$2K');
  assert.deepEqual([lines[1]!.label, lines[1]!.text, lines[2]!.label, lines[2]!.text], ['Of all buys', '25%', 'Of all sells', '75%']);
  assert.match(lines[3]!.text, /Net sold \$2K/);
  const quiet = barsOf([makeRow(t0)], MIN, { kind: 'preset', group: 'all' })[0]!;
  assert.deepEqual(focusLines(quiet, { name: 'Locked', pick: { kind: 'other', split: 'pnl' } }, false).slice(1, 3).map(l => l.text), ['–', '–']);
});
