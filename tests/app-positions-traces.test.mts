// The lines of an area of circles (src/app/positions/traces.ts): which circles a box holds and keeps, each one's line, the largest and the panel's figures. Made-up figures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DOT_GROUP, type Life, type PositionsDots } from '../src/app/positions/format.ts';
import { ALPHA_STEPS, FULL_UP_TO, LARGEST_MOST, alphaOf, fullOf, levelsOf, memberKey, membersIn, traceOf, tracesSum, type Trace, type TraceEnv } from '../src/app/positions/traces.ts';

const DAY = Date.parse('2026-12-05T00:00:00Z'), H = 3_600_000, MIN = 60_000;
interface Row { t: number; price: number; usd: number; side: 1 | -1; group?: number; place?: number; life?: Partial<Life> | null }
const lifeOf = (r: Row): Life | null => r.life === null ? null : {
  t: r.t, first: r.price, entry: r.price, side: r.side, coins0: 1, coins: 1, most: 1, steps: [], end: null, exact: true, asOf: DAY + 30 * H, ...r.life,
};
function dots(rows: readonly Row[], dayStart = DAY): PositionsDots {
  const anchor = { asOf: dayStart + 24 * H, createdAt: dayStart + 24 * H, fetchedAt: dayStart + 24 * H }, lives = rows.map(lifeOf);
  return {
    day: new Date(dayStart).toISOString().slice(0, 10), dayStart, anchor, n: rows.length, skipped: 0,
    t: Float64Array.from(rows, r => r.t), price: Float64Array.from(rows, r => r.price), usd: Float64Array.from(rows, r => r.usd), side: Int8Array.from(rows, r => r.side),
    group: Uint8Array.from(rows, r => r.group ?? DOT_GROUP.profitable), band: new Int8Array(rows.length).fill(-1), banded: false,
    ...(rows.some(r => r.place !== undefined) ? { place: Float32Array.from(rows, r => r.place ?? r.price) } : {}),
    ...(rows.some(r => r.life !== null) ? { life: (i: number) => lives[i] ?? null } : {}),
  };
}
const box = { t0: DAY + 6 * H, t1: DAY + 9 * H, p0: 90_000, p1: 91_000 };
const env: TraceEnv = { now: DAY + 30 * H, mark: 91_500, priceThen: t => 90_000 + (t - DAY) / H };

test('a box holds the circles first seen in its minutes and standing in its prices, of the traders shown, where they are drawn', () => {
  const set = dots([
    { t: DAY + 5 * H, price: 90_500, usd: 1e6, side: 1 }, // before the box
    { t: DAY + 6 * H, price: 90_500, usd: 1e6, side: 1 }, // its first minute
    { t: DAY + 7 * H, price: 89_000, place: 90_200, usd: 1e6, side: -1 }, // its entry outside, drawn inside
    { t: DAY + 7 * H, price: 90_200, place: 91_000, usd: 1e6, side: -1 }, // its entry inside, drawn at the box's top edge, which is out
    { t: DAY + 8 * H, price: 90_700, usd: 1e6, side: 1, group: DOT_GROUP.losing }, // another group
    { t: DAY + 9 * H, price: 90_500, usd: 1e6, side: 1 }, // the box's end, out
  ]);
  assert.deepEqual(membersIn([set], box, 'profitable').map(m => m.i), [1, 2]);
  assert.deepEqual(membersIn([set], box, 'all').map(m => m.i), [1, 2, 4]);
});

test('a box keeps its circles in a file read again: one that closed since stays, and one come since does not join', () => {
  const before = dots([{ t: DAY + 6 * H, price: 90_500, usd: 1e6, side: 1 }, { t: DAY + 7 * H, price: 90_600, usd: 2e6, side: -1 }]);
  const keys = new Set(membersIn([before], box, 'profitable').map(m => memberKey(m.dots, m.i)));
  const after = dots([
    { t: DAY + 6 * H, price: 90_500, usd: 1e6, side: 1, life: { end: { from: DAY + 10 * H, to: DAY + 10 * H, price: 92_000 } } },
    { t: DAY + 6.5 * H, price: 90_550, usd: 5e6, side: 1 }, // a new circle in the box
    { t: DAY + 7 * H, price: 90_600, usd: 2e6, side: -1 },
  ]);
  const kept = membersIn([after], box, 'profitable', keys);
  assert.deepEqual(kept.map(m => m.i), [0, 2]);
  assert.ok(kept[0]!.dots.life!(kept[0]!.i)!.end, 'the closed one is read from the new file');
});

test('a line ends where it closed, else at the price now, else where it was last seen; a position not followed has none', () => {
  const set = dots([
    { t: DAY + 6 * H, price: 90_500, usd: 1e6, side: 1, life: { end: { from: DAY + 10 * H, to: DAY + 10 * H + 20 * MIN, price: 92_000 } } },
    { t: DAY + 6 * H, price: 90_500, usd: 1e6, side: 1 },
    { t: DAY + 6 * H, price: 90_500, usd: 1e6, side: 1, life: { asOf: DAY + 20 * H, stopped: true } },
    { t: DAY + 6 * H, price: 90_500, usd: 1e6, side: 1, life: null },
  ]);
  const [closed, open, stale, none] = [0, 1, 2, 3].map(i => traceOf({ dots: set, i }, env));
  assert.equal(closed!.path.end, 'closed');
  assert.equal(closed!.price, 92_000);
  assert.equal(open!.path.end, 'open');
  assert.equal(open!.price, 91_500);
  assert.deepEqual(open!.path.points.at(-1), { t: env.now, p: 91_500 });
  assert.equal(stale!.stale, true);
  assert.equal(stale!.path.end, 'known');
  assert.equal(stale!.price, env.priceThen(DAY + 20 * H));
  assert.equal(none, null);
});

test('a thin line runs along its entry: the steps where adding moved it, never the moves up and down', () => {
  const set = dots([{ t: DAY + 6 * H, price: 90_500, usd: 1e6, side: 1, life: { steps: [{ t: DAY + 8 * H, entry: 90_700, coins: 2 }], entry: 90_700, end: { from: DAY + 10 * H, to: DAY + 10 * H, price: 92_000 } } }]);
  const tr = traceOf({ dots: set, i: 0 }, env)!;
  assert.deepEqual(levelsOf(tr.path), [{ t0: DAY + 6 * H, t1: DAY + 8 * H, p: 90_500 }, { t0: DAY + 8 * H, t1: DAY + 10 * H, p: 90_700 }]);
});

const many = (n: number, usd: (k: number) => number): Trace[] => {
  const set = dots(Array.from({ length: n }, (_, k) => ({ t: DAY + 6 * H + k * MIN, price: 90_500, usd: usd(k), side: 1 as const })));
  return Array.from({ length: n }, (_, i) => traceOf({ dots: set, i }, env)!);
};

test('up to fifteen lines are all drawn in full; beyond, only those of at least 5 % of the value, at most six', () => {
  assert.equal(fullOf(many(FULL_UP_TO, () => 1)).size, FULL_UP_TO);
  // 40 lines: eight worth 100 each, 32 worth 1: each of the eight holds 12 % of 832, and six of them are drawn.
  const traces = many(40, k => k < 8 ? 100 : 1), full = fullOf(traces);
  assert.equal(full.size, LARGEST_MOST);
  assert.ok([...full].every(tr => tr.value === 100));
  assert.equal(fullOf(many(40, () => 1)).size, 0, 'forty alike: none holds 5 %');
});

test('a thin line is as strong as its value on a logarithm, in a few steps', () => {
  const lo = 1e4, hi = 1e7, steps = new Set<number>();
  for (let v = lo; v <= hi; v *= 1.3) steps.add(alphaOf(v, lo, hi));
  assert.ok(steps.size <= ALPHA_STEPS);
  assert.ok(alphaOf(lo, lo, hi) < alphaOf(1e5, lo, hi) && alphaOf(1e5, lo, hi) < alphaOf(hi, lo, hi));
  assert.equal(alphaOf(5, 5, 5), alphaOf(hi, lo, hi), 'all alike: drawn at the strongest');
});

test('the panel counts what is open and under water at the price now, what closed in its favour, and the median time held', () => {
  const end = (h: number, price: number): Partial<Life> => ({ end: { from: DAY + h * H, to: DAY + h * H + 10 * MIN, price } });
  const set = dots([
    { t: DAY + 6 * H, price: 91_000, usd: 1e6, side: 1, life: { coins: 3 } }, // open long, ahead at 91,500
    { t: DAY + 6 * H, price: 92_000, usd: 1e6, side: 1, life: { coins: 2 } }, // open long, under water
    { t: DAY + 6 * H, price: 91_000, usd: 1e6, side: -1 }, // open short, under water
    { t: DAY + 6 * H, price: 90_000, usd: 1e6, side: 1, life: end(8, 90_500) }, // closed in its favour after 2 h 5 min
    { t: DAY + 6 * H, price: 90_000, usd: 1e6, side: 1, life: end(10, 89_000) }, // closed against it after 4 h 5 min
    { t: DAY + 6 * H, price: 90_000, usd: 1e6, side: -1, life: end(9, 89_000) }, // short closed in its favour
    { t: DAY + 6 * H, price: 90_000, usd: 1e6, side: -1, life: { end: { from: DAY + 9 * H, to: DAY + 14 * H, price: null } } }, // closed between checks hours apart
    { t: DAY + 6 * H, price: 90_000, usd: 1e6, side: -1, life: { asOf: DAY + 7 * H, stopped: true } }, // no longer followed
    { t: DAY + 6 * H, price: 90_000, usd: 1e6, side: -1, life: null }, // not followed
  ]);
  const traces = Array.from({ length: set.n }, (_, i) => traceOf({ dots: set, i }, env)).filter((tr): tr is Trace => tr !== null);
  const s = tracesSum(set.n, traces, 91_500);
  assert.equal(s.members, 9);
  assert.equal(s.lines, 8);
  assert.deepEqual(s.open, { long: 2, short: 1 });
  assert.deepEqual(s.openCoins, { long: 5, short: 1 });
  assert.deepEqual(s.under, { long: 1, short: 1 });
  assert.deepEqual(s.closed, { long: 2, short: 2 });
  assert.deepEqual(s.priced, { long: 2, short: 1 });
  assert.deepEqual(s.favour, { long: 1, short: 1 });
  assert.deepEqual(s.heldMs, { long: (2 * H + 5 * MIN + 4 * H + 5 * MIN) / 2, short: 3 * H + 5 * MIN });
  assert.equal(s.between, 1);
  assert.equal(s.stale, 1);
  assert.equal(tracesSum(set.n, traces, null).under, null, 'no price now: nothing said of water');
});
