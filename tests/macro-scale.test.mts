import test from 'node:test';
import assert from 'node:assert/strict';
import { MacroView, priceTicks, withRoom } from '../src/app/macro/scale.ts';
import { FOOT_H, stripHeights } from '../src/app/macro/chart.ts';

const near = (a: number, b: number, e = 1e-9): void => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} is not ${b}`);
const view = (scale: 'log' | 'linear'): MacroView => { const v = new MacroView({ t0: 0, t1: 1000, p0: 1, p1: 100 }); v.scale = scale; return v; };

test('strips under the price: their own height until a hand pulls one, and the prices always keep a quarter of the chart', () => {
  const compass = { id: 'compass', own: 104 }, rsi = { id: 'rsiw', own: 0 }, puell = { id: 'puell', own: 0 }, H = 720;
  assert.deepEqual(stripHeights(H, [], {}), []); assert.deepEqual(stripHeights(H, [compass], {}), [104]); assert.deepEqual(stripHeights(H, [compass, rsi], {}), [104, 92]);
  assert.deepEqual(stripHeights(H, [compass, rsi], { compass: 0.45 }), [324, 36], 'one pulled tall leaves the others what is left of half the chart');
  assert.deepEqual(stripHeights(H, [compass, rsi], { rsiw: 0.3 }), [104, 216]); assert.deepEqual(stripHeights(H, [compass], { compass: 0.03 }), [78], 'no lower than its words need'); assert.deepEqual(stripHeights(H, [rsi], { rsiw: 0.03 }), [34]);
  for (const h of [260, 420, 720, 1400]) for (const tall of [{ compass: 0.9 }, { compass: 0.9, rsiw: 0.9 }, { rsiw: 0.6, puell: 0.6 }] as Record<string, number>[]) { const out = stripHeights(h, [compass, rsi, puell], tall), sum = out.reduce((a, b) => a + b, 0), least = 78 + 34 + 34; assert.ok(sum <= Math.max(least + 60, h - FOOT_H - h * 0.25 + 2), `${h}: ${out}`); assert.ok(out[0]! >= 78 && out[1]! >= 34 && out[2]! >= 34); }
});

test('a doubling is as tall anywhere on the log scale, and prices and pixels go there and back', () => {
  const v = view('log');
  near(v.yOf(1, 400), 400); near(v.yOf(100, 400), 0); near(v.yOf(10, 400), 200);
  near(v.yOf(2, 400) - v.yOf(4, 400), v.yOf(20, 400) - v.yOf(40, 400));
  for (const p of [1.5, 7, 63]) near(v.pOf(v.yOf(p, 400), 400), p);
  assert.ok(v.yOf(0, 400) > 1e5, 'nothing is far below the plot');
  const l = view('linear'); near(l.yOf(50.5, 400), 200); near(l.pOf(200, 400), 50.5);
});

test('panning and zooming keep the price under the pointer on both scales', () => {
  for (const scale of ['log', 'linear'] as const) {
    const v = view(scale), p = v.pOf(120, 400); v.zoomPrice(0.5, 120, 400); near(v.pOf(120, 400), p, 1e-9);
    const q = v.pOf(100, 400); v.pan(0, 60, 500, 400); near(v.pOf(160, 400), q, 1e-9);
    const t = v.tOf(100, 500); v.pan(50, 0, 500, 400); near(v.tOf(150, 500), t);
  }
});

test('the axis has round prices with room between them, whatever the zoom', () => {
  for (const [p0, p1] of [[0.04, 200_000], [15_000, 130_000], [44_000, 52_000], [48_000, 48_300], [0.00001, 0.7], [1, 1.3]] as const) for (const scale of ['log', 'linear'] as const) for (const h of [240, 700]) {
    const v = new MacroView({ t0: 0, t1: 1, p0, p1 }); v.scale = scale;
    const ticks = priceTicks(p0, p1, h, scale), ys = ticks.map(p => v.yOf(p, h));
    assert.ok(ticks.length >= 2 && ticks.length < 40, `${ticks.length} lines from ${p0} to ${p1} at ${h} on ${scale}`);
    for (let i = 1; i < ys.length; i++) assert.ok(ys[i - 1]! - ys[i]! >= 20, `${ticks[i - 1]} and ${ticks[i]} stand ${ys[i - 1]! - ys[i]!} px apart (${p0}-${p1}, ${h}, ${scale})`);
  }
});

test('room above and below is the share asked for on either scale', () => {
  const g = withRoom(10, 1000, 'log', 0.1, 0.2); near(Math.log(1000 / g.p0) / Math.log(g.p1 / g.p0), 0.9); near(Math.log(10 / g.p0) / Math.log(g.p1 / g.p0), 0.2);
  const f = withRoom(100, 200, 'linear', 0.1, 0.1); near((200 - f.p0) / (f.p1 - f.p0), 0.9);
  assert.ok(withRoom(5, 5, 'log').p1 > 5, 'a price that never moved still has a window');
});
