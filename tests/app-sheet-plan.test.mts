import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DOCK_TABS } from '../src/app/dock.ts';
import { sheetPlan } from '../src/app/sheet-plan.ts';

const TABS = DOCK_TABS.map(t => t.id);

test('a touch tablet in the desktop arrangement keeps the whole sheet on every tab, the screenshot included', () => {
  for (const tab of TABS) for (const axis of ['portrait', 'landscape'] as const) for (const handheld of [true, false]) {
    assert.deepEqual(sheetPlan({ phone: false, handheld, tab, axis }), { own: null, map: true, toMap: false, range: true, screenshot: true }, `${tab} ${axis}`);
  }
});

test('held upright, the Liq tab opens with its own levels, without the map\'s sections or the Range tool (Karl, 2026-12-10)', () => {
  const plan = sheetPlan({ phone: true, handheld: true, tab: 'liq', axis: 'portrait' });
  assert.equal(plan.own, 'liq');
  assert.equal(plan.map, false);
  assert.equal(plan.toMap, true, 'a key to the Map tab stands in for Chart and Heatmap');
  assert.equal(plan.range, false);
  assert.equal(plan.screenshot, false);
});

test('held sideways the Liq tab and the book sit beside the map, which keeps its sections', () => {
  for (const tab of ['liq', 'book'] as const) {
    const plan = sheetPlan({ phone: true, handheld: true, tab, axis: 'landscape' });
    assert.equal(plan.map, true, tab); assert.equal(plan.toMap, false, tab); assert.equal(plan.range, true, tab);
  }
  assert.equal(sheetPlan({ phone: true, handheld: true, tab: 'liq', axis: 'landscape' }).own, 'liq');
  assert.equal(sheetPlan({ phone: true, handheld: true, tab: 'book', axis: 'portrait' }).map, false);
});

test('the Tape and the Flow cover the map either way; the Flow keeps the Range tool, which selects along its lines', () => {
  for (const axis of ['portrait', 'landscape'] as const) {
    const tape = sheetPlan({ phone: true, handheld: true, tab: 'candle', axis }), flow = sheetPlan({ phone: true, handheld: true, tab: 'flow', axis });
    assert.equal(tape.own, 'tape'); assert.equal(tape.map, false); assert.equal(tape.range, false);
    assert.equal(flow.own, 'pane'); assert.equal(flow.map, false); assert.equal(flow.range, true);
  }
});

test('the map and the panes under it have the map\'s sections and no settings of their own in the sheet (their headers hold theirs)', () => {
  for (const tab of ['map', 'depth', 'oi', 'delta', 'ls', 'stats', 'script'] as const) for (const axis of ['portrait', 'landscape'] as const) {
    const plan = sheetPlan({ phone: true, handheld: true, tab, axis });
    assert.deepEqual(plan, { own: null, map: true, toMap: false, range: true, screenshot: false }, `${tab} ${axis}`);
  }
});

test('the screenshot leaves a phone in the hand only: a narrow window on a computer and a tablet held upright keep it', () => {
  for (const tab of TABS) for (const axis of ['portrait', 'landscape'] as const) {
    assert.equal(sheetPlan({ phone: true, handheld: true, tab, axis }).screenshot, false, `${tab} ${axis}`);
    assert.equal(sheetPlan({ phone: true, handheld: false, tab, axis }).screenshot, true, `${tab} ${axis}`);
  }
});

test('a tablet held upright has the phone arrangement, so the tab\'s own settings first, as on a phone, and keeps the screenshot', () => {
  const phone = sheetPlan({ phone: true, handheld: true, tab: 'liq', axis: 'portrait' }), tablet = sheetPlan({ phone: true, handheld: false, tab: 'liq', axis: 'portrait' });
  assert.deepEqual({ ...tablet, screenshot: false }, phone);
  assert.equal(tablet.screenshot, true);
});

test('every tab is either the map or has its map\'s sections replaced by a key to it, never neither', () => {
  for (const tab of TABS) for (const axis of ['portrait', 'landscape'] as const) {
    const plan = sheetPlan({ phone: true, handheld: true, tab, axis });
    assert.notEqual(plan.map, plan.toMap, `${tab} ${axis}`);
  }
});

test('the toolbar builds its sheet from the plan and follows the tab while the sheet is open', () => {
  const src = fs.readFileSync('src/app/toolbar.ts', 'utf8'), main = fs.readFileSync('src/app/main.ts', 'utf8');
  assert.match(src, /sheetPlan\(\{ phone: isPhone\(\), handheld: isHandheldPhone\(\), tab: this\.#dockTab, axis: axisOf\(layoutMode\(\)\) \}\)/);
  assert.match(src, /setTab\(tab: DockTab\): void/);
  // Every path that moves the tab or the arrangement tells the toolbar (the dock's change, the layout's, and the page's start).
  assert.match(main, /const syncTapeTab = \(\): void => \{[^\n]*toolbar\.setTab\(dock\.tab\)/);
});
