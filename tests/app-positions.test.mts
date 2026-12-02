// The +PnL positions (the tiers' Plus, owner's go-ahead 2026-12-02): the levels service's files as served, read and checked; the switch
// states (hidden without the tiers, the Plus mark below level 10, a member's switch); nothing opening Plus by itself; the pane's blocks and the
// leading side in words; the dots culled to the view and merged where they overlap; the reader's answers (refusal, not ready, a gap, today's
// pair). The made-up files come from scripts/positions-fixture.mts, in the service's exact shapes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { makeFixtures, type Fixtures } from '../scripts/positions-fixture.mts';
import { BLOCK_MS, DAY_MS, DOT_GROUP, MAX_DOTS, dayStartOf, parseDay, parseDots, parseIndex, sameAnchor, type PositionsDots } from '../src/app/positions/format.ts';
import { blockAt, blockBars, cellFor, countScale, dotShown, entryHistogram, largestInPlot, leadOf, lowerBound, mergeDots, niceCeil, radiusOf, unlabelledShare } from '../src/app/positions/model.ts';
import { pressPositions, positionsAbsent, positionsSwitch } from '../src/app/positions/switch.ts';
import { POSITIONS_STORE, PositionsPrefs, readPositionsSettings } from '../src/app/positions/settings.ts';
import { FAILED_WAIT_MS, PositionsSource, TODAY_EVERY_MS, TODAY_FLOOR_MS, positionsUrls } from '../src/app/positions/source.ts';
import { Positions, type PositionsEnv } from '../src/app/positions/positions.ts';
import { createPositionsToggle } from '../src/app/positions/toggle.ts';
import { nowWhere } from '../src/app/positions/inspector.ts';
import { PLUS_TIERS, plusTiers, setPlusTiersForTests } from '../src/app/plus/config.ts';
import type { LiqAnswer } from '../src/app/liq-history.ts';
import { FakeElement, FakePage } from './fake-dom.mts';

const END = Date.parse('2026-12-02T14:05:00Z');
let fixtures: Fixtures | null = null;
/** One set of made-up files for the tests that read them (seeded: the same every run). */
const made = (): Fixtures => fixtures ??= makeFixtures({ end: END, days: 7, seed: 7, gap: 3 });
const roundTrip = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

// ---- the files as served -------------------------------------------------------------------------------------------------------------

test('the made-up files read as the service writes them: the index, every day, its dots, and today\'s pair of one snapshot', () => {
  const f = made();
  const index = parseIndex(roundTrip(f.index));
  assert.ok(index);
  assert.equal(index.today, '2026-12-02');
  assert.equal(index.days.length, 6, 'seven sealed days with one left out (the gap)');
  assert.ok(!index.days.includes('2026-11-29'), 'the third day back is the gap');
  for (const [name, files] of f.days) {
    const day = parseDay(roundTrip(files.day)), dots = parseDots(roundTrip(files.dots));
    assert.ok(day && dots, name);
    assert.equal(day.day, name); assert.equal(day.blocks.length, 4, 'a sealed day has its four blocks');
    assert.ok(day.blocks.every((b, i) => b.start === day.dayStart + i * BLOCK_MS));
    assert.ok(sameAnchor(day.anchor, dots.anchor), 'a day\'s totals and dots are of one anchor');
    assert.ok(day.anchor.asOf >= day.dayStart + DAY_MS && day.anchor.asOf < day.dayStart + DAY_MS + 3 * 3_600_000, 'anchored within three hours after the day');
    // Every position still open is a dot (but those without an entry price, which cannot be placed), each in its block and side.
    const open = day.blocks.reduce((n, b) => n + b.long.all.open + b.short.all.open, 0);
    assert.equal(dots.n + dots.skipped, open, name);
    for (let i = 1; i < dots.n; i++) assert.ok(dots.t[i]! >= dots.t[i - 1]!, 'in time order');
    // About 55 columns a day: the open times are HyperTracker's moments, shared, never spread.
    const columns = new Set(Array.from(dots.t.subarray(0, dots.n)));
    assert.ok(columns.size >= 45 && columns.size <= 65, `${name}: ${columns.size} columns`);
    assert.ok(dots.n >= 4_000 && dots.n <= 9_000, `${name}: ${dots.n} dots`);
    // The group cells agree with the dots: +PnL's open count is its dots'.
    const profitable = day.blocks.reduce((n, b) => n + b.long.profitable.open + b.short.profitable.open, 0);
    let dotsProfitable = 0; for (let i = 0; i < dots.n; i++) if (dots.group[i] === DOT_GROUP.profitable) dotsProfitable++;
    assert.ok(Math.abs(profitable - dotsProfitable) <= dots.skipped, name);
  }
  const today = parseDay(roundTrip(f.today!.day)), todayDots = parseDots(roundTrip(f.today!.dots));
  assert.ok(today && todayDots);
  assert.equal(today.blocks.length, 3, 'today at 14:05Z (positions to about 13:30Z) has begun three blocks');
  assert.ok(sameAnchor(today.anchor, todayDots.anchor));
});

test('the index: today may be null, days that are not days are left out, anything else is no index', () => {
  assert.deepEqual(parseIndex({ v: 1, coin: 'BTC', days: ['2026-11-30', 'nope', '2026-11-29', '2026-11-30', '2026-02-30'], today: null }), { days: ['2026-11-29', '2026-11-30'], today: null });
  assert.equal(parseIndex({ v: 2, coin: 'BTC', days: [], today: null }), null, 'another format');
  assert.equal(parseIndex({ v: 1, coin: 'BTC', days: [], today: '12/02/2026' }), null, 'a today that is not a day');
  assert.equal(parseIndex({ v: 1, coin: 'BTC', today: null }), null);
  assert.equal(parseIndex(null), null); assert.equal(parseIndex([]), null);
  assert.equal(dayStartOf('2026-12-02'), Date.parse('2026-12-02T00:00:00Z')); assert.equal(dayStartOf('2026-13-01'), null);
});

const cell = (open: number, seen: number, unlabelled = 0, usd = open * 1_000): Record<string, number> => ({ open, usd, seen, unlabelled });
const side = (all: Record<string, number>, profitable: Record<string, number>, losing: Record<string, number>): Record<string, unknown> => ({ all, profitable, losing });
const anchor = { asOf: Date.parse('2026-12-01T00:20:00Z'), createdAt: Date.parse('2026-12-01T00:55:00Z'), fetchedAt: Date.parse('2026-12-01T00:55:20Z') };
const D0 = Date.parse('2026-11-30T00:00:00Z');
const dayBody = (blocks: unknown[]): Record<string, unknown> => ({ v: 1, coin: 'BTC', day: '2026-11-30', anchor, blocks });
const block = (i: number, long = side(cell(140, 180, 4), cell(50, 60, 4), cell(86, 110, 4)), short = side(cell(100, 120, 2), cell(30, 41, 2), cell(68, 77, 2))): Record<string, unknown> => ({ start: D0 + i * BLOCK_MS, long, short });

test('a day file is checked whole: blocks on the 6-hour grid once each, both sides, the three groups\' four counts', () => {
  const ok = parseDay(dayBody([block(2), block(0)]));
  assert.ok(ok); assert.deepEqual(ok.blocks.map(b => b.start), [D0, D0 + 2 * BLOCK_MS], 'put in order');
  assert.equal(parseDay(dayBody([{ ...block(0), start: D0 + 3_600_000 }])), null, 'off the grid');
  assert.equal(parseDay(dayBody([block(1), block(1)])), null, 'a block twice');
  assert.equal(parseDay(dayBody([block(0), block(1), block(2), block(3), { ...block(3), start: D0 + DAY_MS }])), null, 'past the day');
  assert.equal(parseDay(dayBody([{ ...block(0), long: side(cell(-1, 0), cell(0, 0), cell(0, 0)) }])), null, 'a negative count');
  assert.equal(parseDay(dayBody([{ ...block(0), long: side(cell(1.5, 2), cell(0, 0), cell(0, 0)) }])), null, 'a count that is not whole');
  assert.equal(parseDay(dayBody([{ ...block(0), short: { all: cell(1, 1), profitable: cell(0, 0) } }])), null, 'a group missing');
  assert.equal(parseDay({ ...dayBody([]), anchor: { asOf: 1 } }), null, 'an anchor missing its times');
  assert.deepEqual(parseDay(dayBody([]))?.blocks, [], 'a day with no block yet');
});

test('a dots file: fields by the names its row gives, rows that cannot be placed counted and left out, put in time order', () => {
  const base = { v: 1, coin: 'BTC', day: '2026-11-30', anchor };
  const t0 = D0 / 60_000;
  const d = parseDots({ ...base, row: ['side', 'group', 'usd', 'entryPrice', 'openTimeMin'], rows: [
    ['short', 'losing', 900, 91_002, t0 + 30], ['long', 'profitable', 12_043, 91_235, t0 + 5], ['long', 'unlabelled', 50, null, t0 + 6],
    ['up', 'losing', 1, 1, t0 + 7], ['long', 'everyone', 1, 1, t0 + 8], ['long', 'other', 3, 90_000, 1_000], ['long', 'other', 3, 90_100, t0 + 40],
  ] });
  assert.ok(d);
  assert.equal(d.n, 3); assert.equal(d.skipped, 4, 'no entry price, a side or group the format has not, an open time before 2024');
  assert.deepEqual([...d.t], [D0 + 5 * 60_000, D0 + 30 * 60_000, D0 + 40 * 60_000], 'in time order');
  assert.deepEqual([...d.side], [1, -1, 1]); assert.deepEqual([...d.group], [DOT_GROUP.profitable, DOT_GROUP.losing, DOT_GROUP.other]);
  assert.deepEqual([...d.usd], [12_043, 900, 3]); assert.deepEqual([...d.price], [91_235, 91_002, 90_100]);
  assert.equal(parseDots({ ...base, row: ['openTimeMin', 'entryPrice', 'usd', 'side'], rows: [] }), null, 'a field not named');
  assert.equal(parseDots({ ...base, row: ['openTimeMin', 'entryPrice', 'usd', 'side', 'group'], rows: new Array(MAX_DOTS + 1) }), null, 'more rows than are read');
});

// ---- the switch states -----------------------------------------------------------------------------------------------------------------

test('the switch: hidden without the tiers (today\'s page), the Plus mark below level 10, a member\'s on and off', () => {
  assert.equal(PLUS_TIERS, false, 'the tiers are off until the launch');
  assert.equal(plusTiers(), false);
  for (const ent of [0, 10, 100]) for (const on of [false, true]) assert.equal(positionsSwitch({ tiers: false, service: true, phone: false, ent, on }), 'hidden');
  assert.equal(positionsSwitch({ tiers: true, service: false, phone: false, ent: 10, on: true }), 'hidden', 'no levels service to read from');
  assert.equal(positionsSwitch({ tiers: true, service: true, phone: true, ent: 10, on: true }), 'hidden', 'a phone leaves the layer out');
  assert.equal(positionsSwitch({ tiers: true, service: true, phone: false, ent: 0, on: true }), 'locked', 'a saved switch does not open it without Plus');
  assert.equal(positionsSwitch({ tiers: true, service: true, phone: false, ent: 9, on: false }), 'locked');
  assert.equal(positionsSwitch({ tiers: true, service: true, phone: false, ent: 10, on: false }), 'off');
  assert.equal(positionsSwitch({ tiers: true, service: true, phone: false, ent: 100, on: true }), 'on');
  assert.deepEqual((['hidden', 'locked', 'off', 'on'] as const).map(pressPositions), ['none', 'plus', 'switch', 'switch']);
  assert.equal(positionsAbsent({ coin: 'ETH', replay: false, ent: 10 }), 'other-coin');
  assert.equal(positionsAbsent({ coin: 'BTC', replay: true, ent: 10 }), 'replay');
  assert.equal(positionsAbsent({ coin: 'BTC', replay: false, ent: 0 }), 'locked');
  assert.equal(positionsAbsent({ coin: 'BTC', replay: false, ent: 10 }), null);
});

test('without the tiers the page builds nothing of it: no button, no pane, no hook, no request, and the Chart deck as it was', () => {
  const main = fs.readFileSync('src/app/main.ts', 'utf8'), toolbar = fs.readFileSync('src/app/toolbar.ts', 'utf8');
  assert.match(main, /const positions = plusTiers\(\) \? new Positions\(/);
  assert.match(main, /if \(positions && positionsToggle\) \{\n\s+toolbar\.placePositions\(positionsToggle\.root\);\n\s+heat\.positionsLayer = /, 'the button and the dots only under the tiers');
  assert.match(main, /if \(positions\) \{\n\s+const pane = positionsPane = new PositionsPane\(/, 'the pane only under the tiers');
  assert.match(toolbar, /\.\.\.\(liqLevelsUrl\(\) \? \[sp\.liqLevels\] : \[\]\), \.\.\.\(this\.#positions \? \[this\.#positions\] : \[\]\), sp\.absorption\]/);
  assert.match(toolbar, /#positions: HTMLElement \| null = null;/, 'empty until the page hands a button over');
  // A setting saved as on draws nothing without the tiers, and the reader asks nothing without a pass of Plus's level.
  let asked = 0;
  const source = new PositionsSource({ pass: () => null, urls: () => positionsUrls('https://levels.liquiditymapper.com/v1/btc/liquidations.json'), fetch: async () => { asked++; return { status: 200, body: null }; } });
  const positions = new Positions(env({ tiers: false }), new PositionsPrefs(memory(JSON.stringify({ v: 1, on: true, group: 'all' }))), source);
  assert.equal(positions.switchState, 'hidden'); assert.equal(positions.shown, false); assert.equal(positions.drawn, false);
  source.want(END - 7 * DAY_MS, END);
  assert.equal(asked, 0);
});

/** A page's surroundings for the positions, as the tests set them. */
function env(o: Partial<{ tiers: boolean; ent: number; coin: string; replay: boolean; phone: boolean }> = {}): PositionsEnv {
  return { tiers: () => o.tiers ?? true, service: () => true, phone: () => o.phone ?? false, ent: () => o.ent ?? 10, coin: () => o.coin ?? 'BTC', replay: () => o.replay ?? false };
}
function memory(initial: string | null = null): Pick<Storage, 'getItem' | 'setItem'> & { data: Map<string, string> } {
  const data = new Map<string, string>(initial === null ? [] : [[POSITIONS_STORE, initial]]);
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
}

test('the setting: off and the +PnL traders by default, anything malformed read as that, written only on a change', () => {
  assert.deepEqual(readPositionsSettings(null), { on: false, group: 'profitable' });
  assert.deepEqual(readPositionsSettings('{"v":1,"on":true,"group":"losing"}'), { on: true, group: 'losing' });
  assert.deepEqual(readPositionsSettings('{"v":1,"on":"yes","group":"whales"}'), { on: false, group: 'profitable' });
  assert.deepEqual(readPositionsSettings('{"v":2,"on":true}'), { on: false, group: 'profitable' });
  assert.deepEqual(readPositionsSettings('not json'), { on: false, group: 'profitable' });
  const kept = memory(), prefs = new PositionsPrefs(kept);
  let told = 0; prefs.subscribe(() => { told++; });
  assert.equal(kept.data.size, 0, 'nothing written by reading');
  prefs.set({ on: false }); assert.equal(kept.data.size, 0, 'nor by a change that changes nothing'); assert.equal(told, 0);
  prefs.set({ on: true, group: 'all' });
  assert.deepEqual(JSON.parse(kept.data.get(POSITIONS_STORE)!), { v: 1, on: true, group: 'all' }); assert.equal(told, 1);
});

test('the Chart deck\'s button: the Plus mark and no lamp below level 10; a member\'s press switches the layer and lights the lamp', () => {
  const page = new FakePage(), done = page.install();
  try {
    let ent = 0;
    const positions = new Positions({ ...env(), ent: () => ent }, new PositionsPrefs(memory()), new PositionsSource({ pass: () => null, urls: () => null }));
    const toggle = createPositionsToggle(positions, () => null), root = toggle.root as unknown as FakeElement;
    const main = root.querySelector('.pos-btn')!, lock = root.querySelector('.pos-lock')!, fresh = root.querySelector('.pos-new')!;
    assert.equal(positions.switchState, 'locked');
    assert.equal(lock.hidden, false, 'the Plus mark'); assert.equal(lock.textContent, 'Plus'); assert.equal(fresh.hidden, true);
    assert.equal(main.dataset.state, 'off');
    assert.equal(root.querySelector('.split-cfg')?.getAttribute('aria-label'), 'Settings: +PnL positions');
    ent = 10; toggle.sync();
    assert.equal(positions.switchState, 'off'); assert.equal(lock.hidden, true); assert.equal(fresh.hidden, false, 'the New mark');
    main.click();
    assert.equal(positions.prefs.value.on, true); assert.equal(main.dataset.state, 'on'); assert.equal(main.getAttribute('aria-pressed'), 'true');
    main.click();
    assert.equal(positions.prefs.value.on, false); assert.equal(main.dataset.state, 'off');
    toggle.destroy();
  } finally { done(); }
});

test('nothing opens Plus by itself: the positions\' only openers are the button\'s and the pane\'s own clicks, and the reader opens nothing', () => {
  const files = ['src/app/positions/toggle.ts', 'src/app/panes/positions-pane.ts'];
  let found = 0;
  for (const file of files) {
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    (function visit(node: ts.Node): void {
      if (ts.isCallExpression(node) && /^(togglePlus|pressPlus|seePlus|openSheet|startPatreon)$/.test(node.expression.getText())) {
        found++;
        assert.equal(node.expression.getText(), 'togglePlus', `${file}: only the locks' opener`);
        let fn: ts.Node | undefined = node.parent;
        while (fn && !ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) fn = fn.parent;
        const holder = fn?.parent;
        const onClick = !!holder && ((ts.isBinaryExpression(holder) && /\.onclick$/.test(holder.left.getText()))
          || (ts.isCallExpression(holder) && /addEventListener$/.test(holder.expression.getText()) && holder.arguments[0]?.getText() === '\'click\''));
        assert.ok(onClick, `${file}: ${node.getText()} is not a click's`);
      }
      ts.forEachChild(node, visit);
    })(sf);
  }
  assert.equal(found, 3, 'the button, its panel\'s "See what Plus adds", and the pane\'s link');
  for (const file of ['src/app/positions/source.ts', 'src/app/positions/positions.ts', 'src/app/positions/layer.ts', 'src/app/positions/inspector.ts', 'src/app/positions/words.ts']) {
    assert.ok(!/togglePlus|pressPlus|seePlus|openSheet|startPatreon|togglePanel/.test(fs.readFileSync(file, 'utf8')), `${file} opens nothing`);
  }
});

// ---- the pane's blocks and words ---------------------------------------------------------------------------------------------------------

test('a block\'s bars for each group: the fill is still open, the outline first seen (Everyone\'s with the unlabelled), never under the fill', () => {
  const day = parseDay(dayBody([block(0), block(1, side(cell(10, 3, 8), cell(1, 1, 8), cell(1, 2, 8)), side(cell(0, 0), cell(0, 0), cell(0, 0)))]))!;
  const [all0, all1] = blockBars(day, 'all', false), [p0] = blockBars(day, 'profitable', false), [l0] = blockBars(day, 'losing', true);
  assert.deepEqual(all0!.long, { seen: 184, open: 140, usd: 140_000 }, 'Everyone: seen 180 and the 4 unlabelled');
  assert.deepEqual(all0!.short, { seen: 122, open: 100, usd: 100_000 });
  assert.deepEqual(all1!.long, { seen: 11, open: 10, usd: 10_000 }, 'seen 3 + 8 unlabelled');
  assert.deepEqual(p0!.long, { seen: 60, open: 50, usd: 50_000 }, '+PnL: its own sightings; the unlabelled are in no group');
  assert.equal(l0!.provisional, true); assert.deepEqual(l0!.short, { seen: 77, open: 68, usd: 68_000 });
  assert.equal(all0!.unlabelled, 6); assert.equal(all0!.end - all0!.start, BLOCK_MS);
  assert.equal(blockAt([all0!, all1!], D0 + BLOCK_MS + 1)?.start, D0 + BLOCK_MS); assert.equal(blockAt([all0!], D0 + BLOCK_MS), null);
  // One count scale for the view: the largest outline in view, rounded up for the axis.
  assert.equal(countScale([all0!, all1!], D0, D0 + DAY_MS), 200);
  assert.equal(countScale([all0!, all1!], D0 + BLOCK_MS, D0 + DAY_MS), 15, 'only the blocks in view');
  assert.deepEqual([0, 1, 7, 734, 1_210, 2_600, 10_000].map(niceCeil), [1, 1, 8, 800, 1_500, 3_000, 10_000]);
  assert.ok(Math.abs(unlabelledShare(day) - (6 + 8) / (240 + 10)) < 1e-12);
});

test('the leading side in words: named with how many times the other it is, about even within the balance, one side alone', () => {
  assert.deepEqual(leadOf(140, 100), { side: 1, text: 'Longs 1.40× the shorts' });
  assert.deepEqual(leadOf(205, 451), { side: -1, text: 'Shorts 2.20× the longs' });
  assert.deepEqual(leadOf(1_300, 100), { side: 1, text: 'Longs 13.0× the shorts' });
  assert.deepEqual(leadOf(101, 100), { side: 0, text: 'Longs and shorts about even' });
  assert.deepEqual(leadOf(5, 0), { side: 1, text: 'Only longs' });
  assert.deepEqual(leadOf(0, 5), { side: -1, text: 'Only shorts' });
  assert.deepEqual(leadOf(0, 0), { side: 0, text: 'None still open' });
  assert.equal(nowWhere({ lo: 90_000, hi: 91_000 }, 90_500), null, 'among the entries: the line says it');
  assert.equal(nowWhere({ lo: 90_000, hi: 91_000 }, 92_345.6), 'Price now, 92,346: above these entries');
  assert.equal(nowWhere({ lo: 90_000, hi: 91_000 }, 89_000), 'Price now, 89,000: below these entries');
});

// ---- the dots: culled and merged -------------------------------------------------------------------------------------------------------

/** Dots as the reader holds them, from [minutes after D0, price, usd, side, group code]. */
function dotsOf(rows: [number, number, number, 1 | -1, number][]): PositionsDots {
  const n = rows.length, sorted = [...rows].sort((a, b) => a[0] - b[0]);
  return { day: '2026-11-30', dayStart: D0, anchor, n, skipped: 0, t: Float64Array.from(sorted, r => D0 + r[0] * 60_000), price: Float64Array.from(sorted, r => r[1]),
    usd: Float64Array.from(sorted, r => r[2]), side: Int8Array.from(sorted, r => r[3]), group: Uint8Array.from(sorted, r => r[4]) };
}
const P = DOT_GROUP.profitable, L = DOT_GROUP.losing, U = DOT_GROUP.unlabelled;
/** A plot of one hour by 100 px wide and 1,000 dollars by 100 px tall: a minute is 100/60 px, a dollar 0.1 px. */
const PLOT = { t0: D0, t1: D0 + 3_600_000, p0: 90_000, p1: 91_000, pw: 100, ph: 100 };

test('dots: only those in view (and its margin) and of the group are drawn, found by binary search in time order', () => {
  const d = dotsOf([[-30, 90_500, 1_000, 1, P], [-1, 90_500, 1_000, 1, P], [10, 90_500, 1_000, 1, P], [20, 89_000, 1_000, 1, P], [30, 90_200, 1_000, -1, L], [61, 90_500, 1_000, 1, P], [200, 90_500, 1_000, 1, P]]);
  assert.equal(lowerBound(d.t, d.n, D0), 2); assert.equal(lowerBound(d.t, d.n, D0 - 60_001), 1); assert.equal(lowerBound(d.t, d.n, D0 + 1e9), d.n);
  const inView = mergeDots([d], PLOT, { cell: 1, margin: 0, group: 'all' });
  assert.equal(inView.n, 2, 'the dot at 10 min and the short at 30; the one below the plot\'s prices and those outside its time are culled');
  const withMargin = mergeDots([d], PLOT, { cell: 1, margin: 2, group: 'all' });
  assert.equal(withMargin.n, 4, 'a 2 px margin takes the dots a minute either side too');
  assert.equal(mergeDots([d], PLOT, { cell: 1, margin: 0, group: 'profitable' }).n, 1, '+PnL alone');
  assert.equal(mergeDots([d], PLOT, { cell: 1, margin: 0, group: 'losing' }).n, 1, '−PnL alone');
  assert.equal(mergeDots([d], PLOT, { cell: 1, margin: 0, group: 'all', from: D0 + 25 * 60_000, to: D0 + 35 * 60_000 }).n, 1, 'a block\'s own');
  assert.ok(dotShown(U, 'all') && !dotShown(U, 'profitable') && !dotShown(U, 'losing'), 'the unlabelled are Everyone\'s alone');
  assert.equal(mergeDots([d], { ...PLOT, t1: PLOT.t0 }, { cell: 1, margin: 0, group: 'all' }).n, 0, 'no span, nothing');
});

test('dots: overlapping ones of a side merge in their cell at the value-weighted place with the value summed; the sides never do', () => {
  // Same moment (one column), prices 3 dollars apart (0.3 px), inside one 2 px cell (heights 49.5 and 49.2).
  const d = dotsOf([[30, 90_505, 3_000, 1, P], [30, 90_508, 1_000, 1, P], [30, 90_506, 2_000, -1, P], [36, 90_505, 500, 1, P]]);
  const m = mergeDots([d], PLOT, { cell: 2, margin: 0, group: 'all' });
  assert.equal(m.n, 3, 'the two longs at 30 min joined, the short apart, the long 10 px later apart');
  const k = Array.from({ length: m.n }, (_, i) => i).find(i => m.count[i] === 2)!;
  assert.equal(m.usd[k], 4_000); assert.equal(m.side[k], 1);
  assert.ok(Math.abs(m.y[k]! - (3_000 * 49.5 + 1_000 * 49.2) / 4_000) < 1e-4, 'at the value-weighted height');
  assert.ok(Math.abs(m.x[k]! - 50) < 1e-4);
  assert.equal(mergeDots([d], PLOT, { cell: 0.5, margin: 0, group: 'all' }).n, 4, 'small cells keep them apart');
  // The cell follows how far apart the columns of moments stand.
  assert.equal(cellFor({ ...PLOT, t1: D0 + 7 * DAY_MS, pw: 1_400 }), 2, 'a week on a laptop: columns some 3.3 px apart, merged within each');
  assert.equal(cellFor({ ...PLOT, t1: D0 + 14 * DAY_MS, pw: 1_400 }), 3, 'two weeks: columns closer than 3 px, merged across them');
  assert.equal(cellFor({ ...PLOT, t1: D0 + DAY_MS, pw: 1_400 }), 1, 'a day: some 23 px apart');
  assert.equal(cellFor({ ...PLOT, t1: D0 + 3 * DAY_MS, pw: 1_400 }), 2);
  // The size: a square root of the value, the largest in the plot at full size, never under the least.
  assert.equal(largestInPlot(m, 100, 100), 4_000);
  assert.equal(radiusOf(4_000, 4_000, 1.5, 16), 16); assert.equal(radiusOf(1_000, 4_000, 1.5, 16), 8); assert.equal(radiusOf(1, 4_000, 1.5, 16), 1.5); assert.equal(radiusOf(5, 0, 1.5, 16), 1.5);
});

test('dots at scale: a week of made-up files (some 40,000) culls to the view and merges to far fewer to draw', () => {
  const f = made(), sets = [...f.days.values()].map(d => parseDots(roundTrip(d.dots))!).concat(parseDots(roundTrip(f.today!.dots))!);
  const total = sets.reduce((n, s) => n + s.n, 0);
  assert.ok(total > 30_000, `${total} dots`);
  const lo = Math.min(...sets.map(s => Math.min(...s.price.subarray(0, s.n)))), hi = Math.max(...sets.map(s => Math.max(...s.price.subarray(0, s.n))));
  const week = { t0: Math.floor(END / DAY_MS) * DAY_MS - 7 * DAY_MS, t1: END, p0: lo, p1: hi, pw: 1_400, ph: 700 };
  const started = performance.now(), merged = mergeDots(sets, week, { cell: cellFor(week), margin: 96, group: 'all' }), ms = performance.now() - started;
  assert.ok(merged.n < total * 0.6, `${merged.n} drawn of ${total}`);
  assert.equal(merged.count.reduce((a, b) => a + b, 0), total, 'every dot in some merged one');
  assert.ok(ms < 2_000, `${ms.toFixed(0)} ms`);
  const day = { ...week, t0: END - DAY_MS }, oneDay = mergeDots(sets, day, { cell: cellFor(day), margin: 0, group: 'profitable' });
  assert.ok(oneDay.count.reduce((a, b) => a + b, 0) < total / 4, 'a day\'s view reads its own dots, of its group');
  const h = entryHistogram(sets, 'all', END - DAY_MS + BLOCK_MS, END - DAY_MS + 2 * BLOCK_MS);
  assert.ok(h && h.longs.length === 13 && h.n > 100);
  assert.equal(h.longs.reduce((a, b) => a + b, 0) + h.shorts.reduce((a, b) => a + b, 0) <= h.n, true, 'the far few left out of the rows');
  assert.equal(entryHistogram(sets, 'all', END + DAY_MS, END + 2 * DAY_MS), null);
});

// ---- the reader ------------------------------------------------------------------------------------------------------------------------

const LEVELS = 'https://levels.liquiditymapper.com/v1/btc/liquidations.json';
test('the routes beside the levels file, a local stand-in\'s too', () => {
  const u = positionsUrls(LEVELS)!;
  assert.equal(u.index, 'https://levels.liquiditymapper.com/v1/plus/btc/positions-index.json');
  assert.equal(u.today, 'https://levels.liquiditymapper.com/v1/plus/btc/positions-today.json');
  assert.equal(u.todayDots, 'https://levels.liquiditymapper.com/v1/plus/btc/positions-dots-today.json');
  assert.equal(u.day('2026-11-30'), 'https://levels.liquiditymapper.com/v1/plus/btc/positions/2026-11-30.json');
  assert.equal(u.dots('2026-11-30'), 'https://levels.liquiditymapper.com/v1/plus/btc/positions-dots/2026-11-30.json');
  assert.equal(positionsUrls('http://127.0.0.1:8797/v1/btc/liquidations.json')!.index, 'http://127.0.0.1:8797/v1/plus/btc/positions-index.json');
  assert.equal(positionsUrls('https://example.com/levels.json'), null);
});

/** A levels service of made-up files behind `fetch`, counting what it was asked, with what each path answers changed by `answer`. */
function service(f: Fixtures, answer: (path: string, pass: string | null | undefined) => LiqAnswer | null = () => null) {
  const asked: { path: string; pass: string | null | undefined }[] = [];
  let inFlight = 0, most = 0;
  const fetch = async (url: string, pass?: string | null): Promise<LiqAnswer> => {
    const p = url.replace('https://levels.liquiditymapper.com', '');
    asked.push({ path: p, pass }); inFlight++; most = Math.max(most, inFlight);
    await new Promise(r => setTimeout(r, 1));
    inFlight--;
    const own = answer(p, pass);
    if (own) return own;
    if (pass !== PASS && pass !== PASS2) return { status: 403, body: { error: 'plus_required' } };
    if (p.endsWith('/positions-index.json')) return { status: 200, body: roundTrip(f.index) };
    if (p.endsWith('/positions-today.json')) return { status: 200, body: roundTrip(f.today!.day) };
    if (p.endsWith('/positions-dots-today.json')) return { status: 200, body: roundTrip(f.today!.dots) };
    const m = /\/positions(-dots)?\/(\d{4}-\d{2}-\d{2})\.json$/.exec(p), files = m ? f.days.get(m[2]!) : undefined;
    if (files) return { status: 200, body: roundTrip(m![1] ? files.dots : files.day) };
    return { status: 404, body: null };
  };
  return { fetch, asked, most: () => most };
}
const PASS = 'v1.eyJzdWIiOiJwYXRyZW9uOjEiLCJleHAiOjk5OTk5OTk5OTk5OTksImVudCI6MTB9.c2ln', PASS2 = 'v1.eyJzdWIiOiJwYXRyZW9uOjEiLCJleHAiOjk5OTk5OTk5OTk5OTgsImVudCI6MTB9.c2ln';
const settle = async (): Promise<void> => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 2)); };

test('the reader: the index, then the days in view (newest first, two at a time) and today\'s pair, all with the pass; a sealed day once', async () => {
  const f = made(), s = service(f);
  let now = END, pass: string | null = PASS;
  const source = new PositionsSource({ fetch: s.fetch, now: () => now, pass: () => pass, urls: () => positionsUrls(LEVELS) });
  assert.equal(source.load(), 'idle');
  source.want(END - 7 * DAY_MS, END);
  assert.deepEqual(s.asked.map(a => a.path), ['/v1/plus/btc/positions-index.json'], 'the index first');
  for (let i = 0; i < 6; i++) { await settle(); source.want(END - 7 * DAY_MS, END); }
  assert.ok(s.asked.every(a => a.pass === PASS), 'every route with the pass');
  const days = s.asked.filter(a => /\/positions\/\d/.test(a.path)).map(a => a.path.slice(-15, -5));
  assert.deepEqual(days, [...f.index.days].reverse(), 'each sealed day once, newest first; the gap never asked');
  assert.ok(s.most() <= 2 * 2 + 2, `at most two days (and today's pair, and the index) at once: ${s.most()}`);
  assert.equal(source.days().length, 6); assert.equal(source.today?.totals.day, '2026-12-02'); assert.equal(source.load(), 'ready');
  const before = s.asked.length;
  source.want(END - 7 * DAY_MS, END); await settle();
  assert.equal(s.asked.length, before, 'nothing again within five minutes');
  now = END + TODAY_EVERY_MS;
  source.want(END - 7 * DAY_MS, END); await settle();
  assert.deepEqual(s.asked.slice(before).map(a => a.path).sort(), ['/v1/plus/btc/positions-dots-today.json', '/v1/plus/btc/positions-index.json', '/v1/plus/btc/positions-today.json'], 'five minutes on: the index and today\'s pair again, no sealed day');
  // Without a pass of Plus's level nothing is asked.
  pass = null; const quiet = s.asked.length; now += TODAY_EVERY_MS;
  source.want(END - 7 * DAY_MS, END); await settle();
  assert.equal(s.asked.length, quiet);
});

test('the reader: the gate\'s refusal hands the pass back once and asks nothing more with it; a new pass starts again', async () => {
  const f = made();
  let refuse = true;
  const s = service(f, () => refuse ? { status: 403, body: { error: 'plus_required' } } : null);
  let pass = PASS; const handed: string[] = [];
  const source = new PositionsSource({ fetch: s.fetch, now: () => END, pass: () => pass, urls: () => positionsUrls(LEVELS), refused: p => { handed.push(p); } });
  for (let i = 0; i < 5; i++) { source.want(END - DAY_MS, END); await settle(); }
  assert.deepEqual(handed, [PASS], 'handed back once');
  assert.equal(s.asked.length, 1, 'one request for that pass, never a loop');
  assert.equal(source.load(), 'refused');
  refuse = false; pass = PASS;
  source.want(END - DAY_MS, END); await settle();
  assert.equal(s.asked.length, 1, 'the same pass again asks nothing');
  pass = PASS2;
  source.want(END - DAY_MS, END); await settle();
  assert.ok(s.asked.length > 1 && s.asked.slice(1).every(a => a.pass === PASS2), 'a renewed pass reads again');
  assert.notEqual(source.load(), 'refused');
  // A 403 that is not the gate's (a firewall's page) is a failed read, never a refusal.
  const other = service(f, () => ({ status: 403, body: null })), handed2: string[] = [];
  const s2 = new PositionsSource({ fetch: other.fetch, now: () => END, pass: () => PASS, urls: () => positionsUrls(LEVELS), refused: p => { handed2.push(p); } });
  s2.want(END - DAY_MS, END); await settle();
  assert.deepEqual(handed2, []); assert.equal(s2.load(), 'failed');
});

test('the reader: a 503 is not ready, asked again after its Retry-After; no answer is a failure, a minute later; a day\'s 404 is a gap', async () => {
  const f = made();
  let busy = true, now = END;
  const s = service(f, p => busy && p.endsWith('/positions-index.json') ? { status: 503, body: null, retryAfter: 30 } : p.includes(f.index.days[5]!) ? { status: 404, body: null } : null);
  const source = new PositionsSource({ fetch: s.fetch, now: () => now, pass: () => PASS, urls: () => positionsUrls(LEVELS) });
  source.want(END - DAY_MS * 2, END); await settle();
  assert.equal(source.load(), 'not-ready');
  source.want(END - DAY_MS * 2, END); await settle();
  assert.equal(s.asked.length, 1, 'not before its Retry-After');
  busy = false; now += 30_000;
  for (let i = 0; i < 4; i++) { source.want(END - DAY_MS * 2, END); await settle(); }
  assert.equal(source.load(), 'ready');
  assert.equal(source.missing(f.index.days[5]!), true, 'yesterday answered 404: a gap');
  const failing = new PositionsSource({ fetch: async () => { throw new Error('offline'); }, now: () => now, pass: () => PASS, urls: () => positionsUrls(LEVELS) });
  failing.want(END - DAY_MS, END); await settle();
  assert.equal(failing.load(), 'failed');
  assert.ok(FAILED_WAIT_MS === 60_000);
});

test('the reader: at the rollover a today pair of another day than the index is read once, and the index again, never in a loop', async () => {
  const f = made(), next = roundTrip(f.today!.day) as Record<string, unknown>, nextDots = roundTrip(f.today!.dots) as Record<string, unknown>;
  // The service has rolled over: its today files are of the next day while the index read a moment ago still names today.
  next.day = '2026-12-03'; nextDots.day = '2026-12-03';
  const later = Date.parse('2026-12-03T00:00:00Z');
  for (const file of [next, nextDots]) file.anchor = { asOf: later + 60_000, createdAt: later + 2_160_000, fetchedAt: later + 2_180_000 };
  next.blocks = []; nextDots.rows = [];
  let rolled = false;
  const s = service(f, p => rolled && p.endsWith('/positions-today.json') ? { status: 200, body: next } : rolled && p.endsWith('/positions-dots-today.json') ? { status: 200, body: nextDots } : null);
  let now = END;
  const source = new PositionsSource({ fetch: s.fetch, now: () => now, pass: () => PASS, urls: () => positionsUrls(LEVELS) });
  for (let i = 0; i < 3; i++) { source.want(END - 3_600_000, END); await settle(); }
  const before = s.asked.length;
  rolled = true; now += TODAY_EVERY_MS;
  for (let i = 0; i < 8; i++) { source.want(END - 3_600_000, END); await settle(); now += 1_000; }
  const asked = s.asked.slice(before).map(a => a.path.replace('/v1/plus/btc/', ''));
  assert.equal(asked.filter(a => a === 'positions-today.json').length, 1, `today's pair once within its floor: ${asked.join(', ')}`);
  assert.ok(asked.filter(a => a === 'positions-index.json').length >= 1, 'the index read again');
  assert.equal(source.today?.totals.day, '2026-12-03');
  assert.ok(TODAY_FLOOR_MS >= 10_000);
});

test('the reader: today\'s totals and dots are taken only as a pair of one snapshot', async () => {
  const f = made(), other = roundTrip(f.today!.dots) as Record<string, unknown>;
  other.anchor = { ...(other.anchor as Record<string, number>), asOf: (other.anchor as Record<string, number>).asOf + 1_800_000 };
  let mixed = true;
  const s = service(f, p => mixed && p.endsWith('/positions-dots-today.json') ? { status: 200, body: other } : null);
  let now = END;
  const source = new PositionsSource({ fetch: s.fetch, now: () => now, pass: () => PASS, urls: () => positionsUrls(LEVELS) });
  for (let i = 0; i < 3; i++) { source.want(END - 3_600_000, END); await settle(); }
  const held = source.today;
  assert.equal(held, null, 'two snapshots\' files: neither taken');
  mixed = false; now += 10_000;
  source.want(END - 3_600_000, END); await settle();
  assert.ok(source.today && sameAnchor(source.today.totals.anchor, source.today.dots.anchor));
});

test('the pane\'s days: each held day\'s bars for the chosen traders, today\'s provisional, a largely unlabelled day said', async () => {
  const f = makeFixtures({ end: END, days: 3, seed: 11, unlabelledDay: 3 }), s = service(f);
  const positions = new Positions(env(), new PositionsPrefs(memory()), new PositionsSource({ fetch: s.fetch, now: () => END, pass: () => PASS, urls: () => positionsUrls(LEVELS) }));
  for (let i = 0; i < 5; i++) { positions.source.want(END - 3 * DAY_MS, END); await settle(); }
  const days = positions.days();
  assert.deepEqual(days.map(d => d.provisional), [false, false, false, true]);
  assert.ok(days[0]!.unlabelled > 0.3, `the day the record began late in: ${days[0]!.unlabelled.toFixed(2)} unlabelled`);
  assert.ok(days[1]!.unlabelled < 0.1);
  assert.ok(days.every(d => d.bars.every(b => b.long.seen >= b.long.open && b.short.seen >= b.short.open)));
  assert.equal(positions.sets().length, 4, 'three days\' dots and today\'s');
  positions.prefs.set({ group: 'losing' });
  const losing = positions.days();
  assert.notEqual(losing, days, 'worked out again for another group');
  assert.ok(losing[1]!.bars[0]!.long.open > days[1]!.bars[0]!.long.open, '−PnL holds most of the positions');
});

test('the positions\' strings are in every pack, natural and with their placeholders', () => {
  const sources = ['src/app/positions/model.ts', 'src/app/positions/toggle.ts', 'src/app/positions/inspector.ts', 'src/app/positions/words.ts', 'src/app/panes/positions-pane.ts', 'src/app/main.ts']
    .map(f => fs.readFileSync(f, 'utf8')).join('\n');
  const keys = new Set<string>();
  for (const m of sources.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)) keys.add(m[1]!.replace(/\\'/g, '\''));
  const ours = [...keys].filter(k => /PnL|positions|Longs|Shorts|longs|shorts|still open|Still open|no group|snapshot|Seen open|Entry prices|Price now|pin|Esc|no data|Plus/.test(k));
  assert.ok(ours.length >= 30, `${ours.length} texts`);
  for (const lang of ['de', 'es', 'fr', 'it', 'ja', 'ko', 'pt', 'ru', 'tr', 'uk', 'zh']) {
    const pack = JSON.parse(fs.readFileSync(path.join('src/app/i18n', `${lang}.json`), 'utf8')) as Record<string, string>;
    for (const key of ours) {
      const said = pack[key];
      assert.ok(typeof said === 'string' && said.trim(), `${lang}: ${key}`);
      for (const holder of key.match(/\{\w+\}/g) ?? []) assert.ok(said.includes(holder), `${lang}: ${key} keeps ${holder}`);
    }
  }
});

test('the tiers on, for the tests that set them: the switch follows plusTiers', () => {
  setPlusTiersForTests(true);
  try { assert.equal(plusTiers(), true); } finally { setPlusTiersForTests(null); }
  assert.equal(plusTiers(), false);
});

