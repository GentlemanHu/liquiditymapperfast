// The Levels control's Scales section (levels-look.ts) and the rules it chooses between (liq-math.ts): bar length, lane shading and the
// take profits' scale, every choice free, saved in the levels' setting and read back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Store, initialState } from '../src/app/store.ts';
import { createLevelsControl } from '../src/app/levels-control.ts';
import { readLiqLevels } from '../src/app/liq-url.ts';
import { fitScale, gapsHeat, laneHeat, steadyScale } from '../src/app/liq-math.ts';
import { barSample, laneSample, LANE_SAMPLE, lookChange, lookOther, lookSummary, takeSample } from '../src/app/levels-look.ts';
import { FakeElement, FakePage } from './fake-dom.mts';

const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

test('Fit view puts the largest row in view at four fifths; Steady also counts the rows near the view', () => {
  assert.equal(fitScale(80), 100);
  assert.equal(fitScale(0), 1, 'never below 1');
  assert.equal(steadyScale(160, 80), 200, 'a larger row near the view sets the steady ruler');
  assert.equal(steadyScale(40, 80), 100, 'never shorter than the view\'s own');
  const steady = barSample(false), fit = barSample(true);
  assert.ok(Math.max(...fit.in) > Math.max(...steady.in), 'the picture\'s bars grow under Fit view');
  assert.ok(Math.abs(Math.max(...fit.in) - 0.8) < 1e-9 && Math.abs(steady.out - 0.8) < 1e-9, 'the largest counted row at four fifths in both');
  assert.equal(fit.out, 1, 'the row out of view is cut at the width under Fit view, which does not count it');
});

test('Find gaps tints every row that holds anything; Balanced leaves the smallest blank', () => {
  const values = [0, 4e3, 2e4, 1e6, 2.4e7], top = 2.4e7, gaps = gapsHeat(values, top), bal = laneHeat(values, top);
  assert.equal(gaps(0), 0, 'an empty row stays blank');
  assert.ok(gaps(4e3) >= 0.08, 'a $4K row is tinted');
  assert.equal(bal(4e3), 0, 'Balanced draws nothing under $10K');
  assert.ok(Math.abs(gaps(top) - 0.82) < 1e-9, 'the largest at 0.82');
  for (let i = 1; i < values.length; i++) assert.ok(gaps(values[i]!) > gaps(values[i - 1]!), 'rising with the amount');
  const pic = { gaps: laneSample(true), bal: laneSample(false) };
  assert.equal(pic.gaps[0], 0); assert.equal(pic.bal[0], 0);
  assert.ok(pic.gaps[1]! > 0 && pic.bal[1] === 0, 'the picture shows the difference at its second cell');
  assert.equal(pic.gaps.length, LANE_SAMPLE.length);
  assert.ok(takeSample(true).takes < takeSample(false).takes, 'the same scale squeezes the take profits, their own stretches them');
});

test('Find gaps reads each row against the median row, so a zoom changes no strength and small rows stay apart', () => {
  // A zoomed-in view: $10 rows, none near $1M (the anchor that put three in four of such rows within 0.03 of 0.08).
  const rows = Array.from({ length: 200 }, (_, i) => 2e4 * 1.03 ** i), top = 8e6, heat = gapsHeat(rows, top);
  for (const k of [0.1, 7, 50]) {
    const scaled = gapsHeat(rows.map(v => v * k), top * k);
    for (const v of [rows[0]!, rows[50]!, rows[150]!, top]) assert.ok(Math.abs(scaled(v * k) - heat(v)) < 1e-12, `the same strength with every row ×${k}`);
  }
  const s = rows.map(heat).sort((a, b) => a - b), med = s[s.length >> 1]!;
  assert.ok(s.filter(x => Math.abs(x - med) <= 0.03).length / s.length < 0.5, 'fewer than half the rows look alike');
  assert.ok(med > 0.2 && heat(rows[0]!) >= 0.08 && Math.abs(heat(top) - 0.82) < 1e-9, 'the median row well above the floor, the largest at 0.82');
  assert.equal(gapsHeat([], 5e6)(5e6), 0.82, 'no rows in view: the largest near the view still full');
});

test('the choices are saved in the levels\' setting, absent for the defaults, and read back', () => {
  assert.deepEqual(lookChange('bars', true), { barLength: 'fit' });
  assert.deepEqual(lookChange('lanes', true), { laneShading: 'gaps' });
  assert.deepEqual(lookChange('takes', true), { takesScale: 'same' });
  assert.deepEqual(lookChange('takes', false), { takesScale: undefined });
  assert.deepEqual(lookChange('bars', false), { barLength: undefined });
  const read = readLiqLevels({ liq: true, barLength: 'fit', laneShading: 'gaps', takesScale: 'same' });
  assert.equal(read.barLength, 'fit'); assert.equal(read.laneShading, 'gaps'); assert.equal(read.takesScale, 'same');
  const odd = readLiqLevels({ liq: true, barLength: 'wide', laneShading: 3, takesScale: 'own' });
  assert.ok(!('barLength' in odd) && !('laneShading' in odd) && !('takesScale' in odd), 'anything else is the default, left out');
  assert.equal(lookOther(read, 'bars'), true); assert.equal(lookOther(odd, 'lanes'), false);
  assert.equal(lookSummary(read, ['bars', 'lanes', 'takes']), 'Fit view · Find gaps · Same scale');
  assert.equal(lookSummary({}, ['bars', 'lanes', 'takes']), 'Steady · Balanced · Own scale');
  assert.equal(lookSummary({}, ['bars', 'lanes']), 'Steady · Balanced');
});

test('the Levels control shows Scales for the page\'s own choice, folded, and writes each press', async () => {
  const done = new FakePage().install();
  try {
    const store = new Store({ ...initialState(), liqLevels: readLiqLevels({ liq: true, stops: true, takes: true }) });
    const c = createLevelsControl(store, { locked: () => {} });
    const root = c.root as unknown as FakeElement, sec = root.querySelector('.lv-look-sec')!, fold = sec.querySelector('.lv-fold')!;
    assert.ok(sec && !sec.hidden, 'there');
    assert.equal(fold.getAttribute('aria-expanded'), 'false', 'folded at first');
    assert.equal(sec.querySelector('.lv-fold-sum')!.textContent, 'Steady · Balanced · Own scale');
    fold.click(); await tick();
    assert.equal(fold.getAttribute('aria-expanded'), 'true');
    sec.querySelector('[data-look="bars-other"]')!.click(); await tick();
    assert.equal(store.state.liqLevels.barLength, 'fit');
    sec.querySelector('[data-look="lanes-other"]')!.click(); await tick();
    assert.equal(store.state.liqLevels.laneShading, 'gaps');
    sec.querySelector('[data-look="takes-other"]')!.click(); await tick();
    assert.equal(store.state.liqLevels.takesScale, 'same');
    assert.equal(sec.querySelector('.lv-fold-sum')!.textContent, 'Fit view · Find gaps · Same scale');
    assert.equal(sec.querySelector('.lv-fold-name')!.textContent, 'Scales', 'named Scales');
    assert.equal(sec.querySelector('[data-look="bars-other"]')!.getAttribute('aria-checked'), 'true');
    sec.querySelector('[data-look="bars-default"]')!.click(); await tick();
    assert.ok(!('barLength' in store.state.liqLevels) || store.state.liqLevels.barLength === undefined, 'the default is left out');
    // The take profits' scale only while they stand beside liquidations or stops.
    store.set({ liqLevels: readLiqLevels({ liq: true, stops: false, takes: false }) }); await tick();
    assert.equal((sec.querySelector('.lv-look-row[data-look="takes"]') as FakeElement).hidden, true);
    store.set({ liqLevels: readLiqLevels({ liq: false, stops: false, takes: true }) }); await tick();
    assert.equal((sec.querySelector('.lv-look-row[data-look="takes"]') as FakeElement).hidden, true, 'alone they are the curve, on their own scale');
    c.destroy();
    // The Plus demo's control and a Depth pane's copy draw no column: no section.
    const m = { get: () => readLiqLevels({ liq: true }), set: () => {}, subscribe: () => () => {}, member: () => true };
    assert.equal((createLevelsControl(m, { locked: () => {}, hideSplit: true }).root as unknown as FakeElement).querySelector('.lv-look-sec'), null);
    assert.equal((createLevelsControl(m, { locked: () => {}, depthFrom: 'depth' as never }).root as unknown as FakeElement).querySelector('.lv-look-sec'), null);
  } finally { done(); }
});

test('the map reads the choices where it draws (pinned by source)', () => {
  const pane = fs.readFileSync('src/app/panes/heat-pane.ts', 'utf8'), stripe = fs.readFileSync('src/app/liq-stripe.ts', 'utf8');
  assert.match(pane, /barLength === 'fit'/);
  assert.match(pane, /fit \? fitScale\(prof\.maxLevel\)/);
  assert.match(pane, /shading: state\.liqLevels\.laneShading \?\? 'balanced'/);
  assert.match(stripe, /laneRows\(rowsOf, 'levels', set\.levels, v, ph, held\.lanes\[i\] \?\? null, o\.shading\)/);
  assert.match(stripe, /laneRows\(src, 'takes', takes, v, ph, held\.takes, o\.shading\)/);
});
