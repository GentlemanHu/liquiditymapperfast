// When it would have rung in the last four weeks (src/app/away/times.ts). The device of these tests is in Berlin, whose clocks change.
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
const { spotsOf } = await import('../src/app/away/times.ts');

const at = (text: string): number => Date.parse(text);
test('a message stands in its day, at its hour by the clock of the device', () => {
  const now = at('2026-12-24T15:00:00+01:00'), [noon, late, early] = spotsOf([at('2026-12-24T12:00:00+01:00'), at('2026-12-23T23:30:00+01:00'), at('2026-12-24T03:00:00+01:00')], now);
  assert.deepEqual(noon, { day: 27, hour: 5, night: false }); assert.deepEqual(late, { day: 26, hour: 16.5, night: true }); assert.deepEqual(early, { day: 26, hour: 20, night: true }, 'the night belongs to the day it began on');
  assert.deepEqual(spotsOf([at('2026-12-24T07:00:00+01:00'), at('2026-12-24T06:59:00+01:00')], now).map(s => s.night), [false, true]); assert.deepEqual(spotsOf([at('2026-12-23T22:59:00+01:00'), at('2026-12-23T23:00:00+01:00')], now).map(s => s.night), [false, true]);
});
test('four weeks and no more, nothing that is still to come', () => {
  const now = at('2026-12-24T15:00:00+01:00'); assert.equal(spotsOf([at('2026-11-27T07:00:00+01:00')], now)[0]!.day, 0); assert.equal(spotsOf([at('2026-11-27T06:59:00+01:00'), now + 1], now).length, 0);
});
test('a day the clocks change on keeps its hours', () => {
  const now = at('2026-11-01T15:00:00+01:00'); assert.deepEqual(spotsOf([at('2026-10-24T09:00:00+02:00'), at('2026-10-26T09:00:00+01:00')], now), [{ day: 19, hour: 2, night: false }, { day: 21, hour: 2, night: false }]);
});
