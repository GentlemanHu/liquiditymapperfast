import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FLOW_BAR_MIN_PX, FLOW_STEPS, flowAccentFrom, FLOW_STEP_SLACK, buildSlots, flowEdge, flowLanes, flowMinuteSpan, flowStep, flowStepName,
  labelledShare, laneBoxes, laneFigures, laneOfPick, liveFigures, liveMinutesRecorded, makersSeen, otherName, slotCover, sumGap, sumRows,
  sumSlot, unusualLaneBands, unusualSlots, type FlowSlot,
} from '../src/app/live-lanes.ts';
import { ZERO_CELL, cellOfGroup, type LiveCell, type LiveFlowPick, type LiveFlowRow } from '../src/app/live-flows.ts';
import { flowBandOrder, type UnusualBand, type UnusualResult } from '../src/app/group-flows.ts';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** A small deterministic generator, so a failure names its seed. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4_294_967_296; };
}
const cellOf = (r: () => number, zero = 0.3): LiveCell => r() < zero ? ZERO_CELL
  : [Math.round(r() * 5e5), Math.round(r() * 5e5), Math.round(r() * 5e5), Math.round(r() * 5e5), r() < 0.5 ? 0 : Math.round(r() * 1e4), r() < 0.5 ? 0 : Math.round(r() * 1e4)];
const add = (list: readonly LiveCell[]): LiveCell => {
  const a = [0, 0, 0, 0, 0, 0];
  for (const c of list) for (let i = 0; i < 6; i++) a[i]! += c[i]!;
  return a as unknown as LiveCell;
};

/**
 * A row as the recorder writes one: every taker in exactly one profit band or none, and in exactly one size band or none; `makers` (reserved)
 * outside both. So `all` = Σpnl + pnlOther + makers = Σsize + sizeOther + makers.
 */
function randomRow(r: () => number, t: number, makers: boolean): LiveFlowRow {
  const pnl = Array.from({ length: 8 }, () => cellOf(r)), pnlOther = cellOf(r, 0.2);
  const m = makers ? cellOf(r, 0.1) : null;
  const all = add([...pnl, pnlOther, ...(m ? [m] : [])]);
  // The same takers by size: split `all - makers` over eight bands and the rest.
  const labelled = add([...pnl, pnlOther]);
  const size: LiveCell[] = [], left = [...labelled];
  for (let b = 0; b < 8; b++) {
    const c = left.map(v => Math.floor(v * r() * 0.3));
    for (let i = 0; i < 6; i++) left[i]! -= c[i]!;
    size.push(c as unknown as LiveCell);
  }
  return { t, coverMs: MIN, price: 90_000 + Math.round(r() * 20_000), all, pnl, pnlOther, size, sizeOther: left as unknown as LiveCell, makers: m };
}

const PNL_PARTS: LiveFlowPick[] = [
  { kind: 'preset', group: 'profitable' }, { kind: 'preset', group: 'losing' }, { kind: 'other', split: 'pnl' },
];
const SIZE_PARTS: LiveFlowPick[] = [
  ...Array.from({ length: 8 }, (_, index) => ({ kind: 'band', split: 'size', key: `size${index}`, index }) as LiveFlowPick),
  { kind: 'other', split: 'size' },
];
const ALL_PNL_BANDS: LiveFlowPick[] = [
  ...Array.from({ length: 8 }, (_, index) => ({ kind: 'band', split: 'pnl', key: `pnl${index}`, index }) as LiveFlowPick),
  { kind: 'other', split: 'pnl' },
];

/* ------------------------------------------------------------- the sum -- */

test('+PnL + −PnL + Unlabelled = Everyone cell by cell, makers null and filled, in rows, bars and coins', () => {
  for (const makers of [false, true]) {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed * 7 + (makers ? 1 : 0));
      const rows = Array.from({ length: 30 }, (_, i) => randomRow(r, 1_700_000_000_000 - (1_700_000_000_000 % HOUR) + i * MIN, makers));
      for (const row of rows) {
        assert.equal(sumGap(row, PNL_PARTS), 0, `row, makers ${makers}, seed ${seed}`);
        assert.equal(sumGap(row, ALL_PNL_BANDS), 0, `all eight profit bands, makers ${makers}, seed ${seed}`);
        assert.equal(sumGap(row, SIZE_PARTS), 0, `all eight size bands, makers ${makers}, seed ${seed}`);
      }
      // A bar's sums keep it: in USD exactly, in coins to the rounding.
      const slot = sumSlot(rows[0]!.t, 30 * MIN, rows);
      assert.equal(sumGap(slot.usd, PNL_PARTS), 0, `bar usd, makers ${makers}, seed ${seed}`);
      assert.equal(sumGap(slot.usd, SIZE_PARTS), 0);
      assert.ok(sumGap(slot.coin, PNL_PARTS) < 1e-9, `bar coins, makers ${makers}, seed ${seed}`);
      assert.ok(sumGap(slot.coin, SIZE_PARTS) < 1e-9);
      assert.equal(slot.usd.makers === null, !makers, 'makers stays null only while every row has none');
      // The lanes as drawn: the three nets add up to Everyone's.
      const lanes = flowLanes(false, 'pnl', makers);
      for (const coins of [false, true]) {
        const [plus, minus, all, other] = lanes.map(l => laneFigures(slot, l, coins));
        assert.ok(Math.abs(plus!.net + minus!.net + other!.net - all!.net) < (coins ? 1e-9 : 1e-6));
        assert.ok(Math.abs(plus!.bought + minus!.bought + other!.bought - all!.bought) < (coins ? 1e-9 : 1e-6));
      }
    }
  }
});

test('coins: each row over its own price, added after; a row with no price adds nothing to the coins', () => {
  const a = { ...randomRow(rng(3), 0, false), price: 100_000 }, b = { ...randomRow(rng(4), MIN, false), price: 50_000 }, c = { ...randomRow(rng(5), 2 * MIN, false), price: 0 };
  const s = sumRows(0, [a, b, c], true);
  for (let i = 0; i < 6; i++) assert.ok(Math.abs(s.all[i]! - (a.all[i]! / 100_000 + b.all[i]! / 50_000)) < 1e-9);
  assert.equal(sumRows(0, [a, b, c], false).all[0], a.all[0]! + b.all[0]! + c.all[0]!);
  assert.equal(s.coverMs, 3 * MIN, 'time recorded counts every row');
});

test('the lanes: three and a muted one; All 8 in the Groups order; Unlabelled only while makers is empty', () => {
  const three = flowLanes(false, 'size', false);
  assert.deepEqual(three.map(l => l.id), ['plus', 'minus', 'all', 'other']);
  assert.deepEqual(three.map(l => l.muted), [false, false, false, true]);
  assert.deepEqual(three[3]!.pick, { kind: 'other', split: 'size' }, 'the split the table lists, so this lane and the table\'s last row are one group');
  assert.deepEqual(flowLanes(false, 'pnl', false)[3]!.pick, { kind: 'other', split: 'pnl' });
  assert.equal(three[3]!.name, 'Unlabelled');
  assert.equal(flowLanes(false, 'pnl', true)[3]!.name, 'No group');
  assert.equal(otherName(false), 'Unlabelled');
  const pnl8 = flowLanes(true, 'pnl', false);
  assert.equal(pnl8.length, 9);
  assert.deepEqual(pnl8.slice(0, 8).map(l => l.pick.kind === 'band' ? l.pick.index : -1), [0, 1, 2, 3, 4, 5, 6, 7]);
  const size8 = flowLanes(true, 'size', false);
  assert.deepEqual(size8.slice(0, 8).map(l => l.pick.kind === 'band' ? l.pick.index : -1), [7, 6, 5, 4, 3, 2, 1, 0], 'largest accounts first, as the Groups panel');
  assert.deepEqual(size8[8]!.pick, { kind: 'other', split: 'size' });
  // Where a group pointed at or locked in the table is drawn: its own lane under All 8, else the lane it is part of.
  const of = (lanes: typeof three, split: 'pnl' | 'size', index: number): string | null => laneOfPick(lanes, { kind: 'band', split, index });
  assert.deepEqual([0, 3, 4, 7].map(i => of(flowLanes(false, 'pnl', false), 'pnl', i)), ['plus', 'plus', 'minus', 'minus']);
  assert.deepEqual([0, 7].map(i => of(three, 'size', i)), ['all', 'all'], 'an account size cuts across +PnL and −PnL: it is part of Everyone');
  assert.deepEqual([of(pnl8, 'pnl', 5), of(pnl8, 'size', 5), of(size8, 'size', 5), of(three, 'size', 8), of(three, 'pnl', -1)], ['pnl:5', null, 'size:5', null, null]);
  assert.deepEqual([laneOfPick(three, { kind: 'other', split: 'size' }), laneOfPick(three, { kind: 'other', split: 'pnl' }), laneOfPick(size8, { kind: 'other', split: 'size' }), laneOfPick(three, null)], ['other', null, 'other', null]);
  assert.equal(makersSeen([randomRow(rng(9), 0, false)]), false);
  assert.equal(makersSeen([randomRow(rng(9), 0, false), randomRow(rng(9), MIN, true)]), true);
});

/* ------------------------------------------------------- the step rule -- */

test('the step: smallest bar of at least 3 px, from the span and width alone', () => {
  assert.equal(flowStep(500 * MIN, 1500, null, 8), MIN, '1,500 px over 500 minutes: 3 px a minute');
  assert.equal(flowStep(501 * MIN, 1500, null, 8), 5 * MIN);
  assert.equal(flowStep(5 * DAY, 1500, null, 8), 15 * MIN, 'five days at 1,500 px: 15-minute bars');
  assert.equal(flowStep(30 * DAY, 1500, null, 8), 4 * HOUR);
  assert.equal(flowStep(400 * DAY, 1500, null, 8), DAY);
  assert.equal(flowStep(2_000 * DAY, 600, null, 8), DAY, 'never coarser than a day');
  assert.deepEqual(['1m', '5m', '15m', '1h', '4h', '1d'], FLOW_STEPS.map(flowStepName));
});

test('the step never shows minutes past the day files kept: 8 kept, at most 7 days; a phone (3) at most 2', () => {
  assert.equal(flowMinuteSpan(8), 7 * DAY);
  assert.equal(flowMinuteSpan(3), 2 * DAY);
  // 7.5 days over 4,000 px: 15-minute bars would be 3.7 px, but the span is past the bound.
  assert.equal(flowStep(7.5 * DAY, 4000, null, 8), HOUR);
  assert.equal(flowStep(7.5 * DAY, 4000, 15 * MIN, 8), HOUR);
  assert.equal(flowStep(6 * DAY, 4000, null, 8), 15 * MIN);
  // Held at 15 minutes up to the bound; taken again only 10 % inside it.
  assert.equal(flowStep(6.9 * DAY, 4000, 15 * MIN, 8), 15 * MIN);
  assert.equal(flowStep(6.9 * DAY, 4000, HOUR, 8), HOUR);
  assert.equal(flowStep(6.2 * DAY, 4000, HOUR, 8), 15 * MIN);
  assert.equal(flowStep(2.5 * DAY, 4000, null, 3), HOUR);
  for (let seed = 1; seed <= 2000; seed++) {
    const r = rng(seed), days = r() < 0.5 ? 8 : 3, span = Math.exp(Math.log(10 * MIN) + r() * Math.log(400 * DAY / (10 * MIN))), w = 200 + r() * 3800;
    const prev = r() < 0.3 ? null : FLOW_STEPS[Math.floor(r() * FLOW_STEPS.length)]!;
    const s = flowStep(span, w, prev, days);
    if (s < HOUR) assert.ok(span <= flowMinuteSpan(days), `seed ${seed}: minute steps within the day files kept`);
  }
});

test('the step settles in one call, ignores where the view stands, never flaps and never gets finer as the view widens', () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const r = rng(seed), days = r() < 0.8 ? 8 : 3, w = 200 + r() * 3800;
    const span = Math.exp(Math.log(10 * MIN) + r() * Math.log(400 * DAY / (10 * MIN)));
    const prev = r() < 0.3 ? null : FLOW_STEPS[Math.floor(r() * FLOW_STEPS.length)]!;
    const s = flowStep(span, w, prev, days);
    assert.equal(flowStep(span, w, s, days), s, `seed ${seed}: its own answer is kept`);
    const px = s * w / span;
    assert.ok(px >= FLOW_BAR_MIN_PX * (1 - FLOW_STEP_SLACK) - 1e-9 || s === FLOW_STEPS[FLOW_STEPS.length - 1], `seed ${seed}: no bar thinner than the slack allows`);
  }
  // A zoom out, step by step, from 10 minutes to a year: each answer is the next call's `prev`, and it only ever grows; a zoom back in only shrinks.
  for (const w of [300, 900, 1500, 2600]) for (const days of [8, 3]) {
    let s: number | null = null, prev = 0;
    for (let span = 10 * MIN; span < 400 * DAY; span *= 1.07) {
      s = flowStep(span, w, s, days);
      assert.ok(s >= prev, `wider ${span} at ${w} px: ${s} after ${prev}`);
      prev = s;
    }
    for (let span = 400 * DAY; span > 10 * MIN; span /= 1.07) {
      const next = flowStep(span, w, s, days);
      assert.ok(next <= s!, `narrower ${span} at ${w} px`);
      s = next;
    }
  }
  // Wobbling a few percent around every boundary changes nothing once a step is held.
  for (const w of [700, 1500]) {
    for (const step of FLOW_STEPS.slice(0, -1)) {
      const edge = step * w / FLOW_BAR_MIN_PX; // the span at which this step is exactly 3 px
      let s = flowStep(edge, w, null, 8);
      const held = s;
      for (let i = 0; i < 50; i++) { s = flowStep(edge * (i % 2 ? 1.08 : 0.93), w, s, 8); assert.equal(s, held, `step ${step} at ${w} px`); }
    }
  }
});

/* ------------------------------------------------------------ the bars -- */

test('bars: whole rows bucketed on the step, both ends half-open, empty slots left out', () => {
  const t0 = 1_765_000_800_000 - (1_765_000_800_000 % HOUR);
  const r = rng(11);
  const rows = [0, 1, 4, 5, 14, 30, 31, 59].map(m => randomRow(r, t0 + m * MIN, false));
  const slots = buildSlots(rows, 15 * MIN, t0, t0 + HOUR);
  assert.deepEqual(slots.map(s => s.t), [t0, t0 + 30 * MIN, t0 + 45 * MIN]);
  assert.deepEqual(slots.map(s => s.rows), [5, 2, 1]);
  assert.equal(slots[0]!.coverMs, 5 * MIN);
  assert.equal(slots[0]!.usd.all[0], rows.slice(0, 5).reduce((a, x) => a + x.all[0]!, 0));
  assert.deepEqual(buildSlots(rows, 15 * MIN, t0 + 15 * MIN, t0 + 45 * MIN).map(s => s.t), [t0 + 30 * MIN]);
  assert.deepEqual(buildSlots(rows, 15 * MIN, t0, t0).length, 0);
  // Lanes from a bar equal the lanes added row by row.
  const lane = flowLanes(false, 'pnl', false)[0]!;
  const want = rows.slice(0, 5).reduce((acc, x) => acc + cellOfGroup(x, lane.pick)[0]!, 0);
  assert.equal(laneFigures(slots[0]!, lane, false).cell[0], want);
  assert.equal(slots[0]!.coverMs, Math.min(15 * MIN, 5 * MIN));
});

test('coverage: before recording, after the files, missing, short, whole; dashed for the bar under way and the first one', () => {
  const t = 10 * HOUR, ms = 15 * MIN, since = t + 5 * MIN;
  assert.equal(slotCover(t - ms, ms, 0, since, t + HOUR).state, 'before');
  assert.equal(slotCover(t + HOUR, ms, 0, since, t + HOUR).state, 'pending');
  const first = slotCover(t, ms, 10 * MIN, since, t + HOUR);
  assert.deepEqual([first.state, first.dashed, first.expectMs], ['whole', true, 10 * MIN], 'the first bar: expected only from `since`');
  assert.deepEqual([slotCover(t + ms, ms, 0, since, t + HOUR).state, slotCover(t + ms, ms, 0, since, t + HOUR).dashed], ['missing', false]);
  const short = slotCover(t + ms, ms, 12 * MIN, since, t + HOUR);
  assert.equal(short.state, 'short');
  assert.equal(short.share, 0.8);
  assert.equal(slotCover(t + ms, ms, 14.5 * MIN, since, t + HOUR).state, 'whole', 'within 5 %');
  const live = slotCover(t + 2 * ms, ms, 3 * MIN, since, t + 2 * ms + 3 * MIN);
  assert.deepEqual([live.state, live.dashed, live.expectMs], ['whole', true, 3 * MIN], 'the bar under way: expected up to the files\' edge');
  assert.equal(slotCover(t, ms, 15 * MIN, null, t + HOUR).dashed, false, 'no `since`, no first bar');
  // Time in a file not read yet (or failed) is not known: never hatched as unrecorded; a bar recorded throughout stays whole.
  assert.equal(slotCover(t + ms, ms, 0, since, t + HOUR, false).state, 'pending');
  assert.equal(slotCover(t + ms, ms, 12 * MIN, since, t + HOUR, false).state, 'pending');
  assert.equal(slotCover(t + ms, ms, 15 * MIN, since, t + HOUR, false).state, 'whole');
  // The edge: replay's moment, else the tail's or the newest row's end, never past now.
  assert.equal(flowEdge(100, 200, 1_000, 50), 50);
  assert.equal(flowEdge(100, 200, 1_000, null), 200);
  assert.equal(flowEdge(300, 200, 1_000, null), 300);
  assert.equal(flowEdge(5_000, null, 1_000, null), 1_000);
  assert.equal(flowEdge(null, null, 1_000, null), 1_000);
});

test('lanes stand in equal bands with a hairline\'s room before the muted one', () => {
  const boxes = laneBoxes(200, 20, flowLanes(false, 'pnl', false));
  assert.equal(boxes.length, 4);
  assert.deepEqual(boxes.map(b => b.rule), [false, false, false, true]);
  assert.ok(Math.abs(boxes[3]!.y1 - 200) < 1e-9);
  assert.ok(Math.abs(boxes[3]!.y0 - boxes[2]!.y1 - 3) < 1e-9);
  const each = boxes.map(b => b.y1 - b.y0);
  assert.ok(each.every(e => Math.abs(e - each[0]!) < 1e-9), 'one height for every lane');
  for (const b of boxes) { assert.ok(b.mid > b.y0 && b.mid < b.y1); assert.ok(b.half > 0 && b.mid - b.half >= b.y0 - 0.5); }
  assert.equal(laneBoxes(200, 20, []).length, 0);
});

test("Highlights: nothing unusual until the lane has its whole baseline (Highlights' length of bars) recorded; then only bars far past the ones before", () => {
  const since = 100 * DAY;
  const mk = (t: number, v: number): FlowSlot => {
    const row = { ...randomRow(rng(1), t, false), all: [v, 0, 0, 0, 0, 0] as LiveCell };
    return sumSlot(t, HOUR, [row]);
  };
  const quiet = (from: number, n: number): FlowSlot[] => Array.from({ length: n }, (_, i) => mk(from + i * HOUR, 1_000 + (i % 3) * 50));
  const net = (s: FlowSlot): number => s.usd.all[0]!;
  // 19 bars before it: past Highlights' own warm-up (12), short of its 20-bar baseline, so still learning.
  const early = [...quiet(since, 19), mk(since + 19 * HOUR, 1e7)];
  assert.equal(unusualSlots(early, net, () => true, since, { length: 20, mult: 3 }).size, 0, '19 of 20 bars recorded: still learning');
  assert.equal(flowAccentFrom(since, HOUR, 20), since + 20 * HOUR);
  assert.equal(flowAccentFrom(since, 15 * 60_000, 72), since + 18 * HOUR, 'the default 72 bars of 15 minutes: 18 hours');
  assert.equal(flowAccentFrom(null, HOUR, 20), Infinity);
  const whole = [...quiet(since, 20), mk(since + 20 * HOUR, 1e7)];
  assert.deepEqual([...unusualSlots(whole, net, () => true, since, { length: 20, mult: 3 }).keys()], [since + 20 * HOUR], 'the whole baseline recorded: judged');
  const t7 = since + 7 * DAY;
  const later = [...quiet(t7 - 30 * HOUR, 40), mk(t7 + 10 * HOUR, 1e7)];
  const lit = unusualSlots(later, net, () => true, since, { length: 20, mult: 3 });
  assert.deepEqual([...lit.keys()], [t7 + 10 * HOUR]);
  // Its score is the one the same pass lit it by: how far its size is above the 20 bars before it, in their standard deviations.
  const before = later.slice(-21, -1).map(net), mean = before.reduce((a, b) => a + b, 0) / 20;
  const sd = Math.sqrt(before.reduce((a, b) => a + (b - mean) ** 2, 0) / 20);
  assert.ok(Math.abs(lit.get(t7 + 10 * HOUR)! - (1e7 - mean) / sd) < 1e-6);
  const flat = [...Array.from({ length: 40 }, (_, i) => mk(t7 - 30 * HOUR + i * HOUR, 1_000)), mk(t7 + 10 * HOUR, 5_000)];
  assert.deepEqual([...unusualSlots(flat, net, () => true, since, { length: 20, mult: 3 })], [[t7 + 10 * HOUR, 0]], 'over a flat baseline: lit, scored 0');
  assert.equal(unusualSlots(later, net, s => s.t !== t7 + 10 * HOUR, since, { length: 20, mult: 3 }).size, 0, 'a bar not judged (partial) is never unusual');
  assert.equal(unusualSlots(later, net, () => true, null, { length: 20, mult: 3 }).size, 0, 'no `since` known: nothing judged');
});

test('the live figure: the minute under way and the whole minutes before it, with what was recorded of them', () => {
  const at = 50 * HOUR + 2 * MIN + 30_000, cur = at - 30_000;
  const lanes = flowLanes(false, 'pnl', false);
  const r = rng(21);
  const rows = [-6, -4, -2, -1, 0].map(m => ({ ...randomRow(r, cur + m * MIN, false), coverMs: m === 0 ? 30_000 : MIN }));
  const figs = liveFigures(rows, lanes, at, false)!;
  const counted = rows.filter(x => x.t >= cur - 4 * MIN);
  const all = sumSlot(cur - 4 * MIN, 5 * MIN, counted);
  assert.equal(figs[2]!.net, laneFigures(all, lanes[2]!, false).net, 'Everyone over the window');
  assert.equal(figs[0]!.from, cur - 4 * MIN);
  assert.equal(figs[0]!.expectMs, 4 * MIN + 30_000);
  assert.equal(figs[0]!.coverMs, 3 * MIN + 30_000, 'minute -3 is missing');
  assert.equal(liveMinutesRecorded(figs[0]!), 3);
  assert.ok(Math.abs(figs[0]!.net + figs[1]!.net + figs[3]!.net - figs[2]!.net) < 1e-6, 'the lanes add up here too');
  assert.equal(liveFigures(rows.slice(0, 1), lanes, at, false), null, 'nothing in the window');
  // Other windows: the minute under way alone, and fifteen minutes (the rows before minute -4 count now).
  const one = liveFigures(rows, lanes, at, false, 1)!;
  assert.equal(one[2]!.net, laneFigures(sumSlot(cur, MIN, [rows[4]!]), lanes[2]!, false).net, 'the minute under way');
  assert.equal(one[2]!.expectMs, 30_000, 'a part minute expects only what has passed of it');
  assert.equal(one[2]!.coverMs, 30_000, 'and it was all recorded');
  const fifteen = liveFigures(rows, lanes, at, false, 15)!;
  assert.equal(fifteen[2]!.net, laneFigures(sumSlot(cur - 14 * MIN, 15 * MIN, rows), lanes[2]!, false).net, 'all five rows count');
  assert.equal(fifteen[2]!.from, cur - 14 * MIN);
});

test('labelled share: the takers in a band of the split, of all that traded; none where nothing traded', () => {
  const row: LiveFlowRow = {
    t: 0, coverMs: MIN, price: 1, all: [80, 20, 0, 0, 0, 0], pnl: [[30, 0, 0, 0, 0, 0], ...Array.from({ length: 7 }, () => ZERO_CELL)],
    pnlOther: [50, 20, 0, 0, 0, 0], size: Array.from({ length: 8 }, () => ZERO_CELL), sizeOther: [80, 20, 0, 0, 0, 0], makers: null,
  };
  const slot = sumSlot(0, MIN, [row]);
  assert.ok(Math.abs(labelledShare(slot, 'pnl')! - 0.3) < 1e-12);
  assert.equal(labelledShare(slot, 'size'), 0);
  assert.equal(labelledShare(sumSlot(0, MIN, []), 'pnl'), null);
});

test("the lanes' Groups tags: each group at 2x its usual on its own lane under All 8; under the four lanes the one that stands out most, named, on the lane it is part of", () => {
  const band = (key: string, net: number, times: number | null): UnusualBand => ({ key, net, netCoin: net / 50_000, usual: times === null ? null : Math.abs(net) / times, times });
  const pnl = flowBandOrder('pnl').map(b => b.key), size = flowBandOrder('size').map(b => b.key);
  // The second most profitable group bought 3.1x its usual, a losing one sold 2.0x, one 1.9x (not enough), one evenly (never a tag).
  const bands = pnl.map((key, i) => band(key, i === 1 ? 4e6 : i === 6 ? -2e6 : i === 3 ? 1.9e6 : i === 5 ? 0 : 1e5, i === 1 ? 3.1 : i === 6 ? 2 : i === 3 ? 1.9 : i === 5 ? 2.5 : 0.4));
  const ok: UnusualResult = { status: 'ok', asOf: 0, windows: 80, bands, lead: bands[1]! };
  const eight = flowLanes(true, 'pnl', false);
  const tags = unusualLaneBands(ok, eight, 'pnl');
  assert.deepEqual([...tags.entries()].map(([id, v]) => [id, v.band.key, v.named]), [[eight[1]!.id, pnl[1], false], [eight[6]!.id, pnl[6], false]]);
  // Under the four lanes: the lead alone, named, on +PnL (a group by profit that made money); a losing lead goes on -PnL.
  const four = flowLanes(false, 'pnl', false);
  assert.deepEqual([...unusualLaneBands(ok, four, 'pnl').entries()].map(([id, v]) => [id, v.band.key, v.named]), [['plus', pnl[1], true]]);
  assert.deepEqual([...unusualLaneBands({ ...ok, lead: bands[6]! }, four, 'pnl').keys()], ['minus']);
  // A group by account size belongs to no profit lane: its tag stands on Everyone, named.
  const sized = size.map((key, i) => band(key, i === 2 ? -3e6 : 1e5, i === 2 ? 2.6 : 0.5));
  assert.deepEqual([...unusualLaneBands({ status: 'ok', asOf: 0, windows: 80, bands: sized, lead: sized[2]! }, four, 'size').entries()].map(([id, v]) => [id, v.band.key, v.named]), [['all', size[2], true]]);
  // All 8 by size reads the size groups, never the profit ones.
  assert.equal(unusualLaneBands(ok, flowLanes(true, 'size', false), 'size').size, 0);
  // No verdict from Groups: no tags.
  assert.equal(unusualLaneBands(null, eight, 'pnl').size, 0);
  assert.equal(unusualLaneBands({ status: 'no-history', asOf: 0, windows: 20, bands }, eight, 'pnl').size, 0);
  assert.equal(unusualLaneBands({ status: 'old', asOf: 0 }, four, 'pnl').size, 0);
  assert.equal(unusualLaneBands({ ...ok, lead: null }, four, 'pnl').size, 0);
});
