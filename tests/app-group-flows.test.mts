import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FLOW_MAX_DAYS, GroupFlows, flowBandOrder, flowUrls, netBuying, readFlowRollup, readFlowRows, unusual, whoClosed,
  type FlowCell, type FlowRollupRow, type FlowRow,
} from '../src/app/group-flows.ts';
import type { LiqAnswer } from '../src/app/liq-history.ts';
import { groupRowFigure, groupsButtonText } from '../src/app/positions/groups-panel.ts';
import { setUnits } from '../src/app/units.ts';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const LEVELS_URL = 'https://levels.liquiditymapper.com/v1/btc/liquidations.json';
const tick = (): Promise<void> => new Promise(r => setTimeout(r, 0));

const CELL_NAMES = ['longOpened', 'longClosed', 'shortOpened', 'shortClosed'];
const PNL_IDS = [8, 9, 10, 11, 12, 13, 14, 15];
const SIZE_IDS = [16, 1, 2, 3, 4, 5, 6, 7];

const zeroCell = (): FlowCell => [0, 0, 0, 0];
const eight = (fill?: (i: number) => FlowCell): FlowCell[] => Array.from({ length: 8 }, (_, i) => fill ? fill(i) : zeroCell());
const sumCells = (cells: readonly FlowCell[]): FlowCell => {
  let a = 0, b = 0, c = 0, d = 0;
  for (const x of cells) { a += x[0]; b += x[1]; c += x[2]; d += x[3]; }
  return [a, b, c, d];
};

function dayFile(rows: unknown[]): Record<string, unknown> {
  return { v: 1, coin: 'BTC', day: '2026-12-01', cell: CELL_NAMES, pnl: PNL_IDS, size: SIZE_IDS, rows };
}
function rollupFile(rows: unknown[]): Record<string, unknown> {
  return { v: 1, coin: 'BTC', hours: 4, cell: CELL_NAMES, pnl: PNL_IDS, size: SIZE_IDS, rows };
}
function rawRow(fromAsOf: number, asOf: number, fromMark: number, mark: number, pnl: FlowCell[], size: FlowCell[] | null = eight(), all: FlowCell = sumCells(pnl)): unknown[] {
  return [fromAsOf, asOf, asOf + 5 * MIN, asOf + 10 * MIN, fromMark, mark, all, pnl, size];
}
function rawRollupRow(fromAsOf: number, asOf: number, fromMark: number, mark: number, pnl: FlowCell[], size: FlowCell[] | null = eight(), coveredMs = asOf - fromAsOf, all: FlowCell = sumCells(pnl)): unknown[] {
  return [fromAsOf, asOf, asOf + 5 * MIN, asOf + 10 * MIN, fromMark, mark, all, pnl, size, coveredMs];
}
function makeRow(fromAsOf: number, asOf: number, fromMark: number, mark: number, pnl: FlowCell[], size: FlowCell[] | null = eight(), all: FlowCell = sumCells(pnl)): FlowRow {
  return { fromAsOf, asOf, createdAt: asOf + 5 * MIN, fetchedAt: asOf + 10 * MIN, fromMark, mark, all, pnl, size };
}
function makeRollup(fromAsOf: number, asOf: number, fromMark: number, mark: number, pnl: FlowCell[], size: FlowCell[] | null = eight(), coveredMs = asOf - fromAsOf, all: FlowCell = sumCells(pnl)): FlowRollupRow {
  return { ...makeRow(fromAsOf, asOf, fromMark, mark, pnl, size, all), coveredMs };
}

test('flowUrls derives group-flows index, day and 4-hour rollup URLs beside the levels URL', () => {
  const u = flowUrls(LEVELS_URL)!;
  assert.equal(u.index, 'https://levels.liquiditymapper.com/v1/plus/btc/group-flows.json');
  assert.equal(u.day('2026-12-01'), 'https://levels.liquiditymapper.com/v1/plus/btc/group-flows/2026-12-01.json');
  assert.equal(u.rollup, 'https://levels.liquiditymapper.com/v1/plus/btc/group-flows-4h.json');
  assert.equal(flowUrls('http://127.0.0.1:8791/v1/btc/liquidations.json')!.rollup, 'http://127.0.0.1:8791/v1/plus/btc/group-flows-4h.json');
  assert.equal(flowUrls('http://localhost:8790/other.json'), null);
});

test('readFlowRows and readFlowRollup validate every field, drop malformed rows and return null for bad files', () => {
  const t0 = Date.UTC(2026, 11, 1, 0, 0), t1 = t0 + 30 * MIN, t2 = t1 + 30 * MIN;
  const good1 = rawRow(t0, t1, 9_000_000, 9_010_000, eight(i => [i * 100, 10, 20, 30]), null);
  const good2 = rawRow(t1, t2, 9_010_000, 9_020_000, eight(), eight(i => [0, i * 50, 0, 0]));
  const badRows = [
    [t0, t0, t0, t0, 9_000_000, 9_000_000, zeroCell(), eight(), null], // asOf not > fromAsOf
    [t0, t1, t1, t1, 0, 9_000_000, zeroCell(), eight(), null], // fromMark <= 0
    [t0, t1, t1, t1, 9_000_000, -1, zeroCell(), eight(), null], // mark <= 0
    [t0, t1, t1, t1, 9_000_000, 9_000_000, [-1, 0, 0, 0], eight(), null], // negative cell value
    [t0, t1, t1, t1, 9_000_000, 9_000_000, zeroCell(), eight().slice(0, 7), null], // wrong pnl length
    [t0, t1, t1, t1, 9_000_000, 9_000_000, zeroCell(), eight(), [zeroCell()]], // wrong size length
    [t0, t1, t1, t1, 9_000_000, 9_000_000, zeroCell(), eight()], // wrong tuple length
    'not-a-row',
  ];
  const rows = readFlowRows(dayFile([good1, ...badRows, good2]))!;
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.size, null);
  assert.equal(rows[0]!.pnl[3]![0], 300);
  assert.equal(rows[1]!.size![5]![1], 250);

  // Bad file headers return null.
  assert.equal(readFlowRows(null), null);
  assert.equal(readFlowRows([]), null);
  assert.equal(readFlowRows({ ...dayFile([]), v: 2 }), null);
  assert.equal(readFlowRows({ ...dayFile([]), cell: [...CELL_NAMES].reverse() }), null);
  assert.equal(readFlowRows({ ...dayFile([]), pnl: [15, 14, 13, 12, 11, 10, 9, 8] }), null);
  assert.equal(readFlowRows({ ...dayFile([]), size: [1, 2, 3, 4, 5, 6, 7, 16] }), null);
  assert.equal(readFlowRows({ ...dayFile([]), rows: 'nope' }), null);

  // Rollup validation (hours === 4, length 10, non-negative coveredMs).
  const rGood = rawRollupRow(t0, t0 + 4 * HOUR, 9_000_000, 9_050_000, eight(), null, 3.5 * HOUR);
  const rBadNeg = rawRollupRow(t0, t0 + 4 * HOUR, 9_000_000, 9_050_000, eight(), null, -1);
  const rBadLen = rawRow(t0, t0 + 4 * HOUR, 9_000_000, 9_050_000, eight(), null);
  const roll = readFlowRollup(rollupFile([rGood, rBadNeg, rBadLen]))!;
  assert.equal(roll.length, 1);
  assert.equal(roll[0]!.coveredMs, 3.5 * HOUR);
  assert.equal(readFlowRollup({ ...rollupFile([]), hours: 1 }), null);
});

test('band ordering puts most profit first for PnL and largest first for size, and netBuying computes (lo - lc) - (so - sc)', () => {
  assert.deepEqual(flowBandOrder('pnl').map(b => b.key), ['pnl8', 'pnl9', 'pnl10', 'pnl11', 'pnl12', 'pnl13', 'pnl14', 'pnl15']);
  assert.deepEqual(flowBandOrder('size').map(b => b.key), ['size7', 'size6', 'size5', 'size4', 'size3', 'size2', 'size1', 'size16']);
  assert.equal(netBuying([100, 30, 20, 10]), 60); // (100 - 30) - (20 - 10)
  assert.equal(netBuying([10, 80, 50, 5]), -115);
});

test('unusual computes 24h net buying against 28-day 4h-rollup median, flags freshness, coverage and short history', () => {
  const end = Date.UTC(2026, 11, 20, 12, 0);
  const now = end + 45 * MIN;
  const mark = 10_000_000; // $100,000 in whole cents

  // 24 hourly day rows ending at `end`: pnl8 (index 0) sells $2.5M/h = -$60M/day; pnl9 (index 1) buys $500K/h = +$12M/day.
  // Size band size7 (stored at index 7, displayed first) buys $1M/h = +$24M/day.
  const dayRows: FlowRow[] = [];
  for (let h = 0; h < 24; h++) {
    const a = end - (24 - h) * HOUR, b = a + HOUR;
    const pnl = eight(i => i === 0 ? [0, 2_500_000, 0, 0] : i === 1 ? [500_000, 0, 0, 0] : [100_000, 100_000, 0, 0]);
    const size = eight(i => i === 7 ? [1_000_000, 0, 0, 0] : [50_000, 50_000, 0, 0]);
    dayRows.push(makeRow(a, b, mark, mark, pnl, size));
  }

  // 28 days of 4-hour rollup rows before (end - 24h): 168 blocks, every 4h block has pnl8 buying $3M (so 24h |net| = $18M),
  // pnl9 buying $2M (24h |net| = $12M), size7 buying $1M (24h |net| = $6M).
  const baseEnd = end - DAY;
  const rollup: FlowRollupRow[] = [];
  for (let k = 168; k >= 1; k--) {
    const b = baseEnd - (k - 1) * 4 * HOUR, a = b - 4 * HOUR;
    const pnl = eight(i => i === 0 ? [3_000_000, 0, 0, 0] : i === 1 ? [2_000_000, 0, 0, 0] : [1_000_000, 0, 0, 0]);
    const size = eight(i => i === 7 ? [1_000_000, 0, 0, 0] : [500_000, 0, 0, 0]);
    rollup.push(makeRollup(a, b, mark, mark, pnl, size, 4 * HOUR));
  }

  const res = unusual(dayRows, rollup, now, 'pnl');
  assert.equal(res.status, 'ok');
  assert.equal(res.asOf, end);
  assert.equal(res.bands.length, 8);
  assert.equal(res.bands[0]!.key, 'pnl8');
  assert.equal(res.bands[0]!.net, -60_000_000);
  assert.equal(res.bands[0]!.netCoin, -600); // -$60M at $100K/BTC
  assert.equal(res.bands[0]!.usual, 18_000_000);
  assert.ok(Math.abs(res.bands[0]!.times! - 60 / 18) < 1e-9);
  assert.equal(res.bands[1]!.net, 12_000_000);
  assert.equal(res.bands[1]!.usual, 12_000_000);
  assert.equal(res.bands[1]!.times, 1);
  assert.equal(res.lead?.key, 'pnl8', 'largest times >= 2 is the lead');

  // Size split puts largest band (size7) first.
  const sz = unusual(dayRows, rollup, now, 'size');
  assert.equal(sz.status, 'ok');
  assert.equal(sz.bands[0]!.key, 'size7');
  assert.equal(sz.bands[7]!.key, 'size16');
  assert.equal(sz.bands[0]!.net, 24_000_000);
  assert.equal(sz.bands[0]!.usual, 6_000_000);
  assert.equal(sz.bands[0]!.times, 4);
  assert.equal(sz.lead?.key, 'size7');

  // Empty rows, old data (> 3h), incomplete 24h (< 80%), and too little baseline history (< 60 windows).
  assert.equal(unusual([], rollup, now, 'pnl').status, 'empty');
  assert.equal(unusual(dayRows, rollup, end + 3 * HOUR + 1, 'pnl').status, 'old');
  assert.equal(unusual(dayRows.slice(5), rollup, now, 'pnl').status, 'incomplete'); // 19h / 24h = 79.2% < 80%
  const shortHistory = unusual(dayRows, rollup.slice(-50), now, 'pnl');
  assert.equal(shortHistory.status, 'no-history');
  assert.equal(shortHistory.bands[0]!.usual, null);
  assert.equal(shortHistory.bands[0]!.times, null);

  // Windows with < 80% coveredMs in rollup are excluded from baseline.
  const sparseRollup = rollup.map(r => ({ ...r, coveredMs: 2 * HOUR }));
  assert.equal(unusual(dayRows, sparseRollup, now, 'pnl').status, 'no-history');

  // Irregular snapshot timestamps inside each 4-hour block (e.g. :55 on day 1, :45 on day 2) still sum six 4h blocks, not seven.
  const jitterRollup = rollup.map((r, i) => {
    const endShift = Math.floor(i / 6) % 2 === 0 ? -5 * MIN : -15 * MIN;
    return { ...r, fromAsOf: r.fromAsOf - 10 * MIN, asOf: r.asOf + endShift };
  });
  const jittered = unusual(dayRows, jitterRollup, now, 'pnl');
  assert.equal(jittered.status, 'ok');
  assert.equal(jittered.bands[0]!.usual, 18_000_000);
});

test('whoClosed chooses side by >= 0.3% move, rejects flat price or < 80% coverage, ranks top four and handles unknown usual', () => {
  const t0 = Date.UTC(2026, 11, 20, 10, 0), t1 = t0 + 4 * HOUR;
  const markStart = 10_000_000; // $100,000
  const markDrop = 9_900_000;   // -1.0% drop => side 'long' (longClosed = index 1)
  const markRise = 10_100_000;  // +1.0% rise => side 'short' (shortClosed = index 3)
  const markFlat = 9_980_000;   // -0.2% => flat (< 0.3%)

  // 4 hourly day rows covering [t0, t1]. Band closed amounts differ so top 4 order is deterministic:
  // pnl8: 10M, pnl9: 40M, pnl10: 5M, pnl11: 25M, pnl12: 30M, pnl13: 2M, pnl14: 15M, pnl15: 0.
  const closedByBand = [10_000_000, 40_000_000, 5_000_000, 25_000_000, 30_000_000, 2_000_000, 15_000_000, 0];
  const makeDropRows = (endMark: number): FlowRow[] => Array.from({ length: 4 }, (_, h) => {
    const a = t0 + h * HOUR, b = a + HOUR;
    const fm = h === 0 ? markStart : endMark;
    const pnl = eight(i => [0, closedByBand[i]! / 4, 0, closedByBand[i]! / 8]);
    return makeRow(a, b, fm, endMark, pnl);
  });

  // 120 4-hour rollup rows in the 28 days before t0 (>= 100): pnl9 closes $10M per 4h ($2.5M/h).
  const rollup: FlowRollupRow[] = Array.from({ length: 120 }, (_, k) => {
    const b = t0 - k * 4 * HOUR, a = b - 4 * HOUR;
    const pnl = eight(i => [0, i === 1 ? 10_000_000 : 4_000_000, 0, i === 1 ? 5_000_000 : 2_000_000]);
    return makeRollup(a, b, markStart, markStart, pnl, eight(), 4 * HOUR);
  });

  // Drop -> side 'long', top 4 ordered by closed dollars, usualPace known.
  const drop = whoClosed(makeDropRows(markDrop), rollup, { t0, t1 }, 'pnl')!;
  assert.ok(drop);
  assert.equal(drop.side, 'long');
  assert.equal(drop.total, 127_000_000);
  assert.deepEqual(drop.top.map(b => b.key), ['pnl9', 'pnl12', 'pnl11', 'pnl14']);
  assert.equal(drop.top[0]!.closed, 40_000_000);
  assert.equal(drop.top[0]!.pace, 10_000_000); // $40M over 4h
  assert.equal(drop.top[0]!.usualPace, 2_500_000); // $10M per 4h
  assert.equal(drop.top[0]!.times, 4);
  assert.equal(drop.wide, false);

  // Rise -> side 'short'.
  const rise = whoClosed(makeDropRows(markRise), rollup, { t0, t1 }, 'pnl')!;
  assert.ok(rise);
  assert.equal(rise.side, 'short');
  assert.equal(rise.top[0]!.key, 'pnl9');
  assert.equal(rise.top[0]!.closed, 20_000_000);
  assert.equal(rise.top[0]!.usualPace, 1_250_000);
  assert.equal(rise.top[0]!.times, 4);

  // Flat price (< 0.3%) -> null.
  assert.equal(whoClosed(makeDropRows(markFlat), rollup, { t0, t1 }, 'pnl'), null);

  // Coverage < 80% -> null (3h out of 4h = 75%).
  assert.equal(whoClosed(makeDropRows(markDrop).slice(0, 3), rollup, { t0, t1 }, 'pnl'), null);
  // Live selection still under way: ended time is [t0, t0 + 3h + 20m], 3h covered = 90% >= 80% -> succeeds.
  assert.ok(whoClosed(makeDropRows(markDrop).slice(0, 3), rollup, { t0, t1 }, 'pnl', t0 + 3 * HOUR + 20 * MIN));

  // Fewer than 100 baseline rollup rows -> usualPace and times are null, result still returned.
  const noUsual = whoClosed(makeDropRows(markDrop), rollup.slice(0, 99), { t0, t1 }, 'pnl')!;
  assert.ok(noUsual);
  assert.equal(noUsual.top[0]!.usualPace, null);
  assert.equal(noUsual.top[0]!.times, null);

  // Selection > 3 days reads the 4-hour rollup instead of day rows.
  const wideT0 = t0 - (FLOW_MAX_DAYS + 1) * DAY, wideT1 = t0;
  const wideRollup: FlowRollupRow[] = Array.from({ length: 24 }, (_, k) => {
    const a = wideT0 + k * 4 * HOUR, b = a + 4 * HOUR;
    const fm = k === 0 ? markStart : markDrop;
    return makeRollup(a, b, fm, markDrop, eight(i => [0, (i + 1) * 1_000_000, 0, 0]), eight(), 4 * HOUR);
  });
  const wideRes = whoClosed([], wideRollup, { t0: wideT0, t1: wideT1 }, 'pnl')!;
  assert.ok(wideRes);
  assert.equal(wideRes.wide, true);
  assert.equal(wideRes.side, 'long');
  assert.deepEqual(wideRes.top.map(b => b.key), ['pnl15', 'pnl14', 'pnl13', 'pnl12']);
});

test('GroupFlows caches days, respects 5m/30m re-ask clocks, retries failures after 60s, stops on refusal and bounds days kept', async () => {
  const day0 = Date.UTC(2026, 11, 10, 0, 0), now = day0 + 12 * HOUR;
  const asked: string[] = [];
  let pass: string | null = null;
  let status = 200;
  let refuse = false;
  const row = rawRow(day0 + HOUR, day0 + 2 * HOUR, 9_000_000, 9_100_000, eight(i => [i * 10, 0, 0, 0]));
  const rRow = rawRollupRow(day0 - 4 * HOUR, day0, 9_000_000, 9_100_000, eight());
  const fetch = async (url: string): Promise<LiqAnswer> => {
    asked.push(url);
    if (refuse) return { status: 403, body: { error: 'plus_required' } };
    if (status !== 200) return { status, body: null };
    return { status: 200, body: url.endsWith('-4h.json') ? rollupFile([rRow]) : dayFile([row]) };
  };
  const gf = new GroupFlows(fetch, () => pass, () => LEVELS_URL);

  // Without a pass, nothing is asked.
  gf.ensureRecent(now, () => {}); await tick();
  assert.equal(asked.length, 0);

  // With a pass: asks rollup + today, yesterday, and 2 days ago.
  pass = 'v1.member.sig';
  let notices = 0;
  gf.subscribe(() => { notices++; });
  gf.ensureRecent(now, () => {});
  assert.equal(gf.reading, true);
  await tick();
  assert.equal(gf.reading, false);
  assert.equal(asked.length, 4);
  assert.ok(notices >= 4);
  assert.equal(gf.rollupRows().length, 1);
  assert.equal(gf.recentDays(now).length, 1);

  // Immediate re-ask within 5 min asks nothing.
  asked.length = 0;
  gf.ensureRecent(now + 4 * MIN, () => {}); await tick();
  assert.equal(asked.length, 0);

  // At 5 min: re-asks today & yesterday (2 files), NOT rollup (30 min) and NOT 2 days ago (past day).
  gf.ensureRecent(now + 5 * MIN + 1, () => {}); await tick();
  assert.equal(asked.length, 2);
  assert.ok(asked.every(u => u.includes('/group-flows/')));

  // At 30 min: re-asks rollup too.
  asked.length = 0;
  gf.ensureRecent(now + 30 * MIN + 1, () => {}); await tick();
  assert.equal(asked.length, 3);
  assert.ok(asked.some(u => u.endsWith('group-flows-4h.json')));

  // Failure retries after 60 s.
  status = 500;
  const gfFail = new GroupFlows(fetch, () => pass, () => LEVELS_URL);
  asked.length = 0;
  gfFail.ensureRange(day0, day0 + HOUR, now, () => {}); await tick();
  const firstFailAsks = asked.length;
  assert.equal(gfFail.failedRange(day0, day0 + HOUR, now), true);
  gfFail.ensureRange(day0, day0 + HOUR, now + 30_000, () => {}); await tick();
  assert.equal(asked.length, firstFailAsks, 'does not retry before 60 s');
  gfFail.ensureRange(day0, day0 + HOUR, now + 61_000, () => {}); await tick();
  assert.ok(asked.length > firstFailAsks, 'retries after 60 s');

  // Refusal stops all further asks until accessChanged.
  refuse = true;
  const gfRef = new GroupFlows(fetch, () => pass, () => LEVELS_URL);
  asked.length = 0;
  gfRef.ensureRecent(now, () => {}); await tick();
  assert.equal(gfRef.refused, true);
  const afterRefuse = asked.length;
  gfRef.ensureRecent(now + HOUR, () => {}); await tick();
  assert.equal(asked.length, afterRefuse, 'stops asking after refusal');
  refuse = false; status = 200; gfRef.accessChanged();
  gfRef.ensureRecent(now + HOUR, () => {}); await tick();
  assert.ok(asked.length > afterRefuse, 'resumes after accessChanged');

  // Bounded days kept (64 days): requesting 70 past days evicts the farthest ones.
  const gfBound = new GroupFlows(fetch, () => pass, () => LEVELS_URL);
  for (let d = 70; d >= 1; d--) {
    const t = day0 - d * DAY;
    gfBound.ensureRange(t, t + HOUR, now, () => {});
  }
  await tick();
  asked.length = 0;
  gfBound.ensureRange(day0 - 70 * DAY, day0 - 70 * DAY + HOUR, now, () => {});
  await tick();
  assert.ok(asked.some(u => u.includes(new Date(day0 - 70 * DAY).toISOString().slice(0, 10))), 'evicted oldest day is re-asked');
});

test('groupsButtonText and groupRowFigure format the lead badge and signed row figures in USD and coins', () => {
  const lead = { key: 'pnl8', net: -42_000_000, netCoin: -420, usual: 13_500_000, times: 3.11 };
  assert.equal(groupsButtonText({ status: 'ok', asOf: 0, windows: 80, bands: [lead], lead }), 'Groups · +$1M+ selling 3.1×');
  assert.equal(groupsButtonText({ status: 'ok', asOf: 0, windows: 80, bands: [lead], lead: null }), 'Groups');
  assert.equal(groupsButtonText({ status: 'no-history', asOf: 0, windows: 10, bands: [] }), 'Groups');
  assert.deepEqual(groupRowFigure(lead, false), { text: '−$42M · 3.1×', tone: 'sell', bold: true });
  assert.deepEqual(groupRowFigure({ key: 'pnl9', net: 12_000_000, netCoin: 120, usual: 10_000_000, times: 1.2 }, false), { text: '+$12M · 1.2×', tone: 'buy', bold: false });
  assert.deepEqual(groupRowFigure({ key: 'pnl10', net: 0, netCoin: 0, usual: null, times: null }, false), { text: '$0', tone: 'flat', bold: false });
  setUnits('coin');
  try {
    assert.deepEqual(groupRowFigure(lead, true), { text: '−420 BTC · 3.1×', tone: 'sell', bold: true });
  } finally { setUnits('usd'); }
});
