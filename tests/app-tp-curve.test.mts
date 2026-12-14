// The take profits' curve over the liquidation column (Karl, 2026-11-30: "overlay it on top of the existing profiles of the 3 different
// cohorts ... by default deactivate the take profit visualization and instead overlay them on the profiles"): a dashed curve on a scale of its
// own in each column, as the phone's Liq tab draws it; the map's lane of take profits only where the column draws none, or with the Levels
// control's switch; no dashed bars from a column's edge any more.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Store, initialState } from '../src/app/store.ts';
import { createLevelsControl } from '../src/app/levels-control.ts';
import { readLiqLevels } from '../src/app/liq-url.ts';
import { levelsSummary } from '../src/app/liq-view.ts';
import { takesLeftOut, takesRatioWords } from '../src/app/liq-words.ts';
import { standingBetween, type LiqStanding } from '../src/app/liq-levels.ts';
import { FakeElement, FakePage } from './fake-dom.mts';

const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

test('the Levels control offers the take profits\' lane under TP, on the page\'s own control only, while they stand beside liquidations or stops', async () => {
  const done = new FakePage().install();
  try {
    const store = new Store({ ...initialState(), liqLevels: readLiqLevels({ liq: true, stops: true, takes: true }) });
    assert.equal(store.state.takesLane, false, 'off by default: the curve in the column, no lane');
    const c = createLevelsControl(store, { locked: () => {} });
    const root = c.root as unknown as FakeElement, lane = root.querySelector('.lv-lane');
    assert.ok(lane, 'the page\'s own control has the switch');
    assert.equal(lane.hidden, false); assert.equal(lane.getAttribute('role'), 'switch'); assert.equal(lane.getAttribute('aria-checked'), 'false');
    assert.equal(lane.querySelector('.lv-label')!.textContent, 'Take-profit lane on the map');
    lane.click(); await tick();
    assert.equal(store.state.takesLane, true); assert.equal(lane.getAttribute('aria-checked'), 'true', 'it follows the store');
    store.set({ liqLevels: readLiqLevels({ liq: true, stops: true, takes: false }) }); await tick();
    assert.equal(lane.hidden, true, 'take profits off: no switch');
    store.set({ liqLevels: readLiqLevels({ liq: false, stops: false, takes: true }) }); await tick();
    assert.equal(lane.hidden, true, 'take profits alone are the curve: no switch');
    store.set({ liqLevels: readLiqLevels({ liq: true, stops: false, takes: true }) }); await tick();
    assert.equal(lane.hidden, false, 'beside liquidations again');
    c.destroy();
    // Another model's control (the Plus demo's, a Depth copy's) has none: it has no map.
    const m = { get: () => readLiqLevels({ liq: true, stops: true, takes: true }), set: () => {}, subscribe: () => () => {}, member: () => true };
    const other = createLevelsControl(m, { locked: () => {} });
    assert.equal((other.root as unknown as FakeElement).querySelector('.lv-lane'), null);
    other.destroy();
  } finally { done(); }
});

test('the words: the summary says a TP curve, the column\'s button the phone\'s sentence; how far the curve reaches is not said over the profile', () => {
  assert.equal(levelsSummary({ liq: true, stops: true, takes: true, group: 'all' }), 'Curve: Liq + stops · TP curve');
  assert.equal(takesLeftOut(), 'Take profits are dashed, on a scale of their own.'); assert.equal(takesLeftOut(true), 'Take profits are dashed, on the same scale as the levels.');
  const src = fs.readFileSync('src/app/panes/heat-pane.ts', 'utf8');
  assert.doesNotMatch(src, /t\('TP MAX/, 'it hid the profiles with the others (Karl, 2026-12-13)'); assert.match(src, /columnTip\(/);
});

test('the map\'s lane of take profits stands down only where the column draws their curve, unless asked for; the curve is drawn in both column painters, never bars from an edge', () => {
  const src = fs.readFileSync('src/app/panes/heat-pane.ts', 'utf8');
  assert.match(src, /takesInColumn: !state\.takesLane && this\.#takesInColumn\(state\)/);
  assert.equal((src.match(/this\.#paintTakeCurve\(/g) ?? []).length, 2, 'the unsplit column and each split sub-column');
  assert.ok(!src.includes('lineTo(right - len'), 'no dashed bars from a column\'s right edge any more');
  // The lane check reads the split's columns through the painter's own reading, so the two never disagree.
  assert.match(src, /const \{ cols, sets, stands, tss \} = this\.#splitColumns\(pair\), n = cols\.length;/);
  assert.match(src, /if \(drawn\) return this\.#splitColumns\(drawn\)\.tss\.some\(ts => !!ts\);/);
});

test('the take profits weighed against the levels: the leading side first, about even within the balance, nothing against nothing', () => {
  assert.equal(takesRatioWords(940, 100), 'Levels 9.40x the TP');
  assert.equal(takesRatioWords(1_500, 100), 'Levels 15.0x the TP');
  assert.equal(takesRatioWords(100, 140), 'TP 1.40x the levels', 'take profits leading are named first');
  assert.equal(takesRatioWords(100, 101), 'TP and levels about even');
  assert.equal(takesRatioWords(0, 50), ''); assert.equal(takesRatioWords(50, 0), ''); assert.equal(takesRatioWords(NaN, 50), '');
  // Both sides between two prices: bins of $100, longs at 100..300, shorts at 300..500; a bin the edge cuts counts in proportion.
  const s: LiqStanding = { k: Int32Array.from([1, 2, 3, 4]), step: 100, long: Float64Array.from([0, 10, 30, 30, 30]), short: Float64Array.from([0, 0, 0, 5, 15]) };
  assert.equal(standingBetween(s, 0, 1_000), 45, 'everything');
  assert.equal(standingBetween(s, 150, 350), 5 + 20 + 2.5, 'half the first long bin, the second whole, half the first short bin');
  assert.equal(standingBetween(s, 600, 700), 0);
});
