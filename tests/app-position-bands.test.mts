import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BLOCK_MS, DAY_MS, parseDay, parseDots, type PositionsDay } from '../src/app/positions/format.ts';
import { BAND_GROUPS, bandOf, bandedDay, blockBars, cellFor, dotShown, dotsFrom, halfOf, isGroup } from '../src/app/positions/model.ts';
import { USUAL_MIN_DAYS, sizeRows, usualOf } from '../src/app/positions/detail.ts';
import { positionsSum } from '../src/app/positions/range.ts';
import { readPositionsSettings } from '../src/app/positions/settings.ts';
import { bandChoices, daysText, groupLabel, keyOfBand, pickOfBand, unreadWords } from '../src/app/positions/group-words.ts';
import { GroupPick } from '../src/app/positions/group-pick.ts';
import { QUARTER_MS, ordersStrip } from '../src/app/positions/group-strip.ts';
import { circlesOf } from '../src/app/positions/group-circles.ts';
import { dotLines } from '../src/app/positions/hover.ts';
import { sumSlot } from '../src/app/live-lanes.ts';
import { flowBandOrder } from '../src/app/group-flows.ts';
import { traderName } from '../src/app/hl-sides.ts';
import { itemsOf } from '../src/app/touch-select.ts';
import type { LiveFlowRow } from '../src/app/live-flows.ts';
import { FakeEvent, FakePage, type FakeElement } from './fake-dom.mts';

// Every figure here is made up.
const D0 = Date.parse('2026-11-30T00:00:00Z'), MIN = 60_000, T0 = D0 / MIN, anchor = { asOf: D0 + DAY_MS + 20 * MIN, createdAt: D0 + DAY_MS + 55 * MIN, fetchedAt: D0 + DAY_MS + 56 * MIN };
const source = (path: string): string => fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const cell = (open: number, seen: number): Record<string, number> => ({ open, usd: open * 1_000, seen, unlabelled: 0 });
/** One side's cells, its eight as [open, seen]; null: a file from before them. */
const side = (eight: [number, number][] | null): Record<string, unknown> => {
  const of = (from: number, to: number): Record<string, number> => cell(...(eight ?? Array.from({ length: 8 }, () => [1, 2] as [number, number])).slice(from, to).reduce<[number, number]>((a, [open, seen]) => [a[0] + open, a[1] + seen], [0, 0]));
  return { all: of(0, 8), profitable: of(0, 4), losing: of(4, 8), ...(eight ? { bands: eight.map(([open, seen]) => [open, open * 1_000, seen]) } : {}) };
};
const EIGHT: [number, number][] = [[1, 3], [2, 4], [0, 0], [5, 9], [7, 12], [1, 1], [0, 2], [3, 3]];
const day = (long: unknown, short: unknown = long, start = D0): PositionsDay => {
  const read = parseDay({ v: 1, coin: 'BTC', day: new Date(start).toISOString().slice(0, 10), anchor: { asOf: anchor.asOf + start - D0, createdAt: anchor.createdAt + start - D0, fetchedAt: anchor.fetchedAt + start - D0 }, blocks: [{ start, long, short }] });
  assert.ok(read); return read;
};
const dotsBody = (row: string[], rows: unknown[][]): Record<string, unknown> => ({ v: 1, coin: 'BTC', day: '2026-11-30', anchor, row, rows });
const OLD_ROW = ['openTimeMin', 'entryPrice', 'usd', 'side', 'group'];

test('the eight groups are named once: the lanes\' ids, the panel\'s keys and the files\' order are one order', () => {
  assert.deepEqual(BAND_GROUPS.map(keyOfBand), flowBandOrder('pnl').map(b => b.key));
  BAND_GROUPS.forEach((group, i) => {
    assert.equal(bandOf(group), i); assert.equal(halfOf(group), i < 4 ? 'profitable' : 'losing'); assert.ok(isGroup(group));
    assert.equal(groupLabel(group), traderName(keyOfBand(group))); assert.equal(circlesOf(pickOfBand(keyOfBand(group)), true), group);
  });
  assert.deepEqual([bandOf('all'), halfOf('losing'), isGroup('pnl:8'), isGroup('size:0'), pickOfBand('pnl99')], [-1, 'losing', false, false, null]);
  assert.equal(pickOfBand(flowBandOrder('size')[2]!.key)?.kind, 'band');
  assert.equal(readPositionsSettings(JSON.stringify({ v: 1, group: 'pnl:3' })).group, 'pnl:3', 'kept over a visit'); assert.equal(readPositionsSettings(JSON.stringify({ v: 1, group: 'pnl:9' })).group, 'profitable');
});

test('a day\'s eight counts: read beside the three, and a file without them (or with them malformed) says so, never none', () => {
  const told = day(side(EIGHT)), old = day(side(null));
  assert.ok(bandedDay(told)); assert.ok(!bandedDay(old)); assert.ok(!bandedDay({ ...told, blocks: [] }));
  assert.deepEqual(cellFor(told.blocks[0]!.long, 'pnl:3'), { open: 5, usd: 5_000, seen: 9, unlabelled: 0 });
  assert.equal(cellFor(old.blocks[0]!.long, 'pnl:3'), null);
  const bars = blockBars(told, 'pnl:4', false);
  assert.deepEqual([bars[0]!.long, bars[0]!.unread], [{ open: 7, usd: 7_000, seen: 12 }, undefined]);
  for (const half of ['profitable', 'losing'] as const) assert.equal(BAND_GROUPS.filter(g => halfOf(g) === half).reduce((n, g) => n + blockBars(told, g, false)[0]!.long.open, 0), blockBars(told, half, false)[0]!.long.open, 'the four add up to their half');
  assert.equal(blockBars(old, 'pnl:4', false)[0]!.unread, true); assert.equal(blockBars(old, 'losing', false)[0]!.unread, undefined);
  for (const bad of [EIGHT.slice(1), EIGHT.map(() => [1, 2]), EIGHT.map(([a, b]) => [a, -1, b]), 'x']) {
    const read = parseDay({ v: 1, coin: 'BTC', day: '2026-11-30', anchor, blocks: [{ start: D0, long: { ...side(EIGHT), bands: bad }, short: side(EIGHT) }] });
    assert.ok(read, 'the rest of the file is read all the same'); assert.equal(read.blocks[0]!.long.bands, null); assert.ok(!bandedDay(read));
  }
});

test('a circle\'s group: read by its name, none where it does not agree with the row\'s half, kept as the dots are put in order and cut by size', () => {
  const d = parseDots(dotsBody(['band', ...OLD_ROW], [[6, T0 + 9, 91_000, 5_000, 'long', 'losing'], [0, T0 + 1, 91_000, 200, 'long', 'profitable'], [null, T0 + 2, 91_000, 900, 'short', 'other'],
    [5, T0 + 3, 91_000, 900, 'short', 'profitable'], [1.5, T0 + 4, 91_000, 900, 'short', 'profitable'], [3, T0 + 5, 91_000, 7_000, 'short', 'profitable']]));
  assert.ok(d); assert.ok(d.banded); assert.deepEqual([...d.band], [0, -1, -1, -1, 3, 6]); assert.deepEqual([...dotsFrom(d, 1_000).band], [3, 6]);
  assert.deepEqual(BAND_GROUPS.map(g => Array.from({ length: d.n }, (_, i) => i).filter(i => dotShown(d, i, g))), [[0], [], [], [4], [], [], [5], []]);
  const old = parseDots(dotsBody(OLD_ROW, [[T0 + 1, 91_000, 200, 'long', 'profitable']]));
  assert.ok(old); assert.ok(!old.banded); assert.ok(BAND_GROUPS.every(g => !dotShown(old, 0, g))); assert.ok(dotShown(old, 0, 'profitable'));
});

test('the table\'s other looks for one of the eight: its own sizes, and a usual made only of days that tell it apart', () => {
  const d = parseDots(dotsBody([...OLD_ROW, 'band'], [[T0 + 1, 91_000, 200, 'long', 'profitable', 0], [T0 + 2, 91_000, 50_000, 'long', 'profitable', 3], [T0 + 3, 91_000, 60_000, 'short', 'losing', 7]]))!;
  assert.deepEqual([sizeRows(d, 'pnl:3', D0, D0 + BLOCK_MS).n, sizeRows(d, 'pnl:3', D0, D0 + BLOCK_MS).usd, sizeRows(d, 'pnl:7', D0, D0 + BLOCK_MS).n, sizeRows(d, 'pnl:5', D0, D0 + BLOCK_MS).n], [1, 50_000, 1, 0]);
  const past = Array.from({ length: USUAL_MIN_DAYS + 3 }, (_, i) => day(side(i < 3 ? null : EIGHT), side(i < 3 ? null : EIGHT), D0 - (i + 1) * DAY_MS));
  const usual = usualOf(past, 0, 'pnl:4');
  assert.deepEqual([usual.days, usual.long.seen?.lo, usual.long.seen?.hi], [USUAL_MIN_DAYS, 12, 12], 'the three days without the eight are left out, not counted as none');
  assert.equal(usualOf(past, 0, 'losing').days, USUAL_MIN_DAYS + 3);
});

test('the Range panel counts one of the eight alone, with both halves beside it', () => {
  const d = parseDots(dotsBody([...OLD_ROW, 'band'], [[T0 + 1, 91_000, 200, 'long', 'profitable', 0], [T0 + 2, 91_000, 50_000, 'long', 'profitable', 3], [T0 + 3, 91_000, 60_000, 'short', 'losing', 7]]))!;
  const sum = positionsSum({ sets: [d], bars: [], group: 'pnl:3', coins: false, closeOf: () => 91_000 }, { t0: D0, t1: D0 + DAY_MS, p0: null, p1: null });
  assert.deepEqual([sum.n, sum.long.value, sum.short.value, sum.profitable.long, sum.losing.short], [1, 50_000, 0, 50_200, 60_000]);
  // A day whose file does not tell the eight apart has no "0 of 0" to say of one of them; the halves it does tell.
  const span = { t0: D0, t1: D0 + BLOCK_MS, p0: null, p1: null }, held = (told: boolean, group: 'pnl:3' | 'losing') => positionsSum({ sets: [d], bars: blockBars(day(side(told ? EIGHT : null)), group, false), group, coins: false, closeOf: () => 91_000 }, span).held;
  assert.equal(held(true, 'pnl:3')!.long.seen, 9); assert.equal(held(false, 'pnl:3'), null); assert.ok(held(false, 'losing')!.long.seen > 0);
  const card = source('src/app/positions/range-card.ts');
  assert.match(card, /if \(unread\.length >= s\.days\) return unreadWords\(unread\);/, 'only such days: that, and never that none was open');
  assert.equal(card.split('...untold').length, 3, 'some such days: named beside what the others say, whether or not they say any');
});

test('a circle\'s box names its group of the eight, else the half it is known by', () => {
  const trader = (row: string[], r: unknown[]): string | undefined => dotLines({ dots: parseDots(dotsBody(row, [r]))!, i: 0 } as Parameters<typeof dotLines>[0], null).find(l => l.label === 'Trader')?.text;
  assert.equal(trader([...OLD_ROW, 'band'], [T0 + 1, 91_000, 200, 'long', 'profitable', 0]), groupLabel('pnl:0'));
  assert.equal(trader(OLD_ROW, [T0 + 1, 91_000, 200, 'long', 'losing']), '−PnL');
});

test('the days without the eight are named together, the language\'s way', () => {
  const at = (n: number): number => Date.UTC(2026, 11, n);
  assert.equal(daysText([at(9), at(8), at(10)]), 'Dec 8–Dec 10'); assert.equal(daysText([at(8), at(10)]), 'Dec 8, Dec 10');
  assert.equal(daysText([1, 3, 5, 7].map(at)), 'Dec 1, Dec 3, …');
  assert.equal(unreadWords([]), ''); assert.equal(unreadWords([at(8)]), 'No profit groups on record for Dec 8.');
});

test('one choice of whose positions: a list of the three and the eight under their heading; the three buttons where the files do not tell the eight apart', () => {
  const take = new FakePage().install();
  try {
    let group = 'profitable' as ReturnType<typeof readPositionsSettings>['group'], banded = false; const chosen: string[] = [];
    const pick = new GroupPick(() => ({ group, banded }), next => { chosen.push(next); group = next; pick.sync(); }), root = pick.root as unknown as FakeElement;
    const buttons = root.querySelectorAll('button');
    assert.deepEqual(buttons.map(b => b.textContent), ['+PnL', '−PnL', 'Everyone']); assert.equal(root.querySelector('select'), null);
    buttons[1]!.click(); assert.deepEqual(chosen, ['losing']); assert.deepEqual(buttons.map(b => b.getAttribute('aria-pressed')), ['false', 'true', 'false']);
    buttons[1]!.click(); assert.equal(chosen.length, 1, 'the one chosen already asks for nothing');
    banded = true; pick.sync();
    const select = root.querySelector('select')!; assert.ok(select); assert.equal(root.querySelector('button'), null);
    const options = select.querySelectorAll('option');
    assert.deepEqual(options.map(o => o.textContent), ['+PnL', '−PnL', 'Everyone', ...bandChoices().map(([, name]) => name)]);
    assert.equal(select.querySelector('optgroup')!.querySelectorAll('option').length, 8); assert.equal(select.value, 'losing');
    select.value = 'pnl:2'; select.dispatchEvent(new FakeEvent('change'));
    assert.deepEqual(chosen, ['losing', 'pnl:2']); pick.sync(); assert.equal(root.querySelector('select'), select, 'the same list: the keyboard stays on it');
  } finally { take(); }
  // One control, wherever it is chosen.
  for (const f of ['src/app/panes/positions-pane.ts', 'src/app/positions/toggle.ts', 'src/app/positions/range-card.ts']) assert.match(source(f), /new GroupPick\(/, f);
});

test('a list the page draws itself names the groups of its choices by a heading', () => {
  const under = { tagName: 'OPTGROUP', label: 'All-time profit' }, list = { tagName: 'SELECT' };
  const select = { options: [{ text: 'Everyone', disabled: false, parentElement: list }, { text: 'Made $1M+', disabled: false, parentElement: under }, { text: 'Lost $1M+', disabled: false, parentElement: under }] } as unknown as HTMLSelectElement;
  assert.deepEqual(itemsOf(select).map(i => [i.id, i.label, i.heading === true]), [['0', 'Everyone', false], ['heading:1', 'All-time profit', true], ['1', 'Made $1M+', false], ['2', 'Lost $1M+', false]]);
});

test('a group by account size: its whole ended quarters as a strip, never anything finer', () => {
  const cells = (v: number): number[] => [v, 0, 0, 0, 0, 0], row = (t: number, size2: number): LiveFlowRow => ({ t, coverMs: MIN, price: 90_000, all: cells(0), pnl: Array.from({ length: 8 }, () => cells(0)), pnlOther: cells(0), size: Array.from({ length: 8 }, (_, i) => cells(i === flowBandOrder('size')[2]!.index ? size2 : 0)), sizeOther: cells(0), makers: null }) as unknown as LiveFlowRow;
  const pick = pickOfBand(flowBandOrder('size')[2]!.key)!, slots = [0, 1, 2].map(q => sumSlot(D0 + q * QUARTER_MS, QUARTER_MS, [row(D0 + q * QUARTER_MS, (q + 1) * 1_000)]));
  const strip = ordersStrip(pick, slots, D0 + 2 * QUARTER_MS + 60_000, false);
  assert.ok(strip); assert.deepEqual([strip.bars.map(b => b.net), strip.from, strip.to, strip.tone], [[1_000, 2_000], D0, D0 + 2 * QUARTER_MS, 1], 'the quarter under way is left out');
  assert.match(strip.caption, /net market orders per 15m/); assert.ok(strip.caption.startsWith(traderName(flowBandOrder('size')[2]!.key)));
  assert.equal(ordersStrip(pick, [sumSlot(D0, MIN, [row(D0, 5)])], D0 + DAY_MS, false), null, 'one minute is nobody\'s to see'); assert.equal(ordersStrip(pick, [], D0, false), null);
  assert.equal(ordersStrip({ kind: 'preset', group: 'profitable' }, slots, D0 + DAY_MS, false), null);
  assert.match(source('src/app/panes/positions-pane.ts'), /const ms = Math\.max\(step, QUARTER_MS\)/);
});
