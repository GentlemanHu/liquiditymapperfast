import test from 'node:test';
import assert from 'node:assert/strict';
import { filledColumns, gapLabel, gapMark, gapText, liqGaps, type LiqGap } from '../src/app/panes/depth-gaps.ts';

// HyperTracker's own snapshots (positions 35 minutes older than the snapshot) and MarketLens's levels kept in their place (as of when made).
const H = 3_600_000, M = 60_000;
const rows = (...hours: number[]): { fetchedAt: number; createdAt: number; asOf: number }[] => hours.map(h => ({ fetchedAt: h * H, createdAt: h * H - 9 * M, asOf: h * H - 44 * M }));
const ml = (...hours: number[]): { fetchedAt: number; createdAt: number; asOf: number }[] => hours.map(h => ({ fetchedAt: h * H, createdAt: h * H, asOf: h * H }));
const base = { t0: 0, t1: 24 * H, until: 24 * H, holdMs: 1.5 * H, closedTo: -Infinity, held: () => true };
const label = (g: LiqGap): string => `${g.provider ? 'provider' : 'orders'}${g.drawn ? ' alone' : ''}`;
const ask = (list: ReturnType<typeof rows>, over: Partial<Parameters<typeof liqGaps>[1]> = {}): (string | number)[][] =>
  liqGaps(list, { ...base, liq: () => list, ...over }).map(g => [Math.round(g.from / H * 100) / 100, Math.round(g.to / H * 100) / 100, label(g)]);

test('a gap runs from when the last snapshot stops standing to the next one', () => {
  assert.deepEqual(ask(rows(0, 1, 2, 8, 9)), [[3.5, 8, 'provider']]);
  assert.deepEqual(ask(rows(0, 1, 2.5, 4)), []);
});

test("where HyperTracker's own positions were there and only the orders are missing, the provider is not named", () => {
  assert.deepEqual(ask(rows(2, 13), { liq: () => rows(2, 8, 9, 10, 11, 12, 13) }), [[3.5, 8, 'provider'], [8, 13, 'orders']]);
  assert.deepEqual(ask(rows(2, 13), { liq: () => rows(0, 1, 2, 3, 4, 10, 11, 12, 13) }), [[3.5, 5.5, 'orders'], [5.5, 10, 'provider'], [10, 13, 'orders']]);
  assert.deepEqual(ask(rows(2, 13), { liq: () => null }), [[3.5, 13, 'orders']]);
});

test("where only MarketLens's levels were kept (HyperTracker quiet), the provider is named, and a view with stops draws them alone", () => {
  // 2026-12-08: HyperTracker's snapshots stop at 01:57 and come back at 07:39; MarketLens's levels every half hour from 02:30 to 07:30.
  const joined = rows(1.95, 7.65), liq = [...rows(1.95), ...ml(2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5), ...rows(7.65)];
  assert.deepEqual(ask(joined, { liq: () => liq, fills: true }), [[3.45, 7.65, 'provider alone']], 'the 01:57 snapshot stands its 90 minutes; the marker covers the rest');
  assert.deepEqual(ask(joined, { liq: () => liq }), [[3.45, 7.65, 'provider']], 'stops or take profits alone: nothing to draw, the provider named');
  assert.deepEqual(ask(rows(2, 8), { liq: () => [...rows(2, 3), ...ml(4, 5, 6, 7), ...rows(8)], fills: true }), [[3.5, 4, 'orders alone'], [4, 8, 'provider alone']]);
  assert.deepEqual(ask(rows(2, 8), { liq: () => [...rows(2), ...ml(3, 3.5), ...rows(8)], fills: true }), [[3.5, 5, 'provider alone'], [5, 8, 'provider']], 'a hole in the liquidations stays one');
  assert.deepEqual(ask(rows(2, 3), { liq: () => [...rows(2), ...ml(2.5), ...rows(3)], fills: true }), [], 'snapshots under 90 minutes apart leave no gap');
});

test('a gap that draws the liquidations fills only the columns the view leaves empty, where the liquidations have a row', () => {
  const gaps: LiqGap[] = [{ from: 1, to: 3, provider: true, drawn: true }], end = (x: number): number => x;
  assert.deepEqual([...filledColumns([0, -1, -1, -1, 1], [0, 1, 2, -1, 3], gaps, end)], [-1, 1, 2, -1, -1]);
  assert.deepEqual([...filledColumns([-1, -1, -1], [0, 1, 2], [{ ...gaps[0]!, drawn: false }], end)], [-1, -1, -1]);
  assert.deepEqual([...filledColumns([-1, -1, -1, -1], [0, 1, 2, 3], gaps, end)], [-1, 1, 2, -1], 'nothing outside the gap');
});

test('a gap says what is missing and who left it out', () => {
  assert.equal(gapText({ provider: true, drawn: false }), 'No data from provider');
  assert.equal(gapText({ provider: false, drawn: false }), 'No data recorded');
  assert.equal(gapText({ provider: true, drawn: true }), 'Liquidations only: no stops from provider');
  assert.equal(gapText({ provider: true, drawn: true }, true), 'Liquidations only: no stops or take profits from provider');
  assert.equal(gapText({ provider: false, drawn: true }), 'Liquidations only: no stops recorded');
  assert.equal(gapText({ provider: false, drawn: true }, true), 'Liquidations only: no stops or take profits recorded');
  assert.equal(gapMark({ provider: true, drawn: true }, true), 'Liquidations only', 'the chart says it short; the table and the card say why');
  assert.equal(gapMark({ provider: true, drawn: false }), 'No data from provider');
});

test('nothing still loading, newer than the newest snapshot, closed or out of view is a gap', () => {
  assert.deepEqual(ask(rows(2, 8), { held: () => false }), []);
  assert.deepEqual(ask(rows(0, 1, 2)), []);
  assert.deepEqual(ask(rows(2, 8), { closedTo: 5 * H }), [[5, 8, 'provider']]);
  assert.deepEqual(ask(rows(2, 8), { closedTo: 9 * H }), []);
  assert.deepEqual(ask(rows(2, 8), { t0: 8 * H }), []);
  assert.deepEqual(ask(rows(2, 8), { t1: 3 * H }), []);
  assert.deepEqual(ask(rows(2, 8), { until: 6 * H }), [[3.5, 6, 'provider']], 'a replay marks no further than its moment');
  assert.deepEqual(ask(rows(2, 8), { t0: 4 * H, t1: 5 * H }), [[3.5, 8, 'provider']], 'a view inside the gap');
});

test('the words wrap between words, turn on their side in a narrow gap and go where there is no room', () => {
  const measure = (s: string): number => s.length * 6, text = 'No data from provider';
  assert.deepEqual(gapLabel(measure, text, 300, 200), { lines: [text], upright: true });
  assert.deepEqual(gapLabel(measure, text, 70, 200), { lines: ['No data', 'from', 'provider'], upright: true });
  assert.deepEqual(gapLabel(measure, text, 30, 200), { lines: [text], upright: false });
  assert.equal(gapLabel(measure, text, 12, 200), null);
  assert.equal(gapLabel(measure, text, 30, 100), null);
});
