// The startup candle backfill (2026-12-05, Research_Findings.md): an older candle is found and placed in an ordered series by a binary
// search instead of building key strings for every row and merging and sorting the whole series. Each answer here is held to what the old
// expressions gave, the same rows in the same order: `rows.find` by `candleKey` and `mergeCandleRows(rows, [incoming])`, on series of every
// shape (ordered, with a broken row, a repeated start, another interval, out of order, starts as text, empty), one candle after another.
import test from 'node:test';
import assert from 'node:assert/strict';
import { candleKey, findCandle, mergeCandle, mergeCandleRows } from '../src/server/http.mts';
import type { RuntimeCandle } from '../src/domain/runtime-state.mts';

const MIN = 60_000, T0 = 1_800_000_000_000;

/** A small seeded generator (mulberry32), so a failure can be run again. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296; };
}

function candle(next: () => number, start: number | string, interval = '1m'): RuntimeCandle {
  const open = 100 + Math.floor(next() * 20), close = 100 + Math.floor(next() * 20), at = Number(start);
  const source = next() < 0.5 ? 'live' : 'history';
  const sourceTimestamp = next() < 0.2 ? null : at + MIN + Math.floor(next() * 3) * 1_000;
  return { instrumentId: 'x:BTC', interval, start, end: at + MIN, open, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, close, volume: Math.floor(next() * 9),
    closed: next() < 0.8, source, sourceTimestamp, receivedAt: at + MIN + Math.floor(next() * 5) * 1_000 } as unknown as RuntimeCandle;
}

/** A series of one of the shapes a series can have, of about `n` rows. */
function series(next: () => number, n: number): RuntimeCandle[] {
  const ordered = mergeCandleRows([], Array.from({ length: n }, () => candle(next, T0 + Math.floor(next() * 3 * n) * MIN)), 5_000);
  const shape = Math.floor(next() * 7), rows = ordered.slice();
  const at = (): number => Math.floor(next() * rows.length);
  if (shape === 1 && rows.length) { const i = at(); rows[i] = { ...rows[i]!, low: 200, high: 100 } as RuntimeCandle; }                // a broken row, in its place
  if (shape === 2 && rows.length) rows.splice(at(), 0, { ...rows[at()]!, interval: '5m' } as RuntimeCandle);                            // a start twice, another interval
  if (shape === 3 && rows.length > 2) { const i = at(), j = at(); [rows[i], rows[j]] = [rows[j]!, rows[i]!]; }                       // out of order
  if (shape === 4 && rows.length) { const i = at(); rows[i] = { ...rows[i]!, start: String(rows[i]!.start) } as unknown as RuntimeCandle; } // a start as text
  if (shape === 5) return [];
  return rows;
}

function same(got: readonly RuntimeCandle[], want: readonly RuntimeCandle[], label: string): void {
  assert.equal(got.length, want.length, label);
  for (let i = 0; i < want.length; i++) assert.equal(got[i], want[i], `${label}: row ${i}`);
}

test('findCandle and mergeCandle answer what rows.find by key and mergeCandleRows answered, row for row, on series of every shape', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const next = random(seed);
    const limit = next() < 0.5 ? 2_000 : 5 + Math.floor(next() * 60);
    let rows = series(next, Math.floor(next() * 80));
    for (let step = 0; step < 60; step++) {
      // A candle at a start the series holds, one between, before or after it, now and then of another interval or with its start as text.
      const starts = rows.map(row => Number(row.start)).filter(Number.isFinite);
      const pick = next(), held = starts.length ? starts[Math.floor(next() * starts.length)]! : T0;
      let start: number | string = pick < 0.4 ? held : pick < 0.8 ? T0 + Math.floor(next() * 300) * MIN : held + (next() < 0.5 ? -1 : 1) * Math.floor(next() * 50) * MIN;
      if (next() < 0.03) start = String(start);
      const incoming = candle(next, start, next() < 0.05 ? '5m' : '1m');
      const label = `seed ${seed} step ${step}`;
      assert.equal(findCandle(rows, incoming), rows.find(row => candleKey(row) === candleKey(incoming)), label);
      const want = mergeCandleRows(rows, [incoming], limit), got = mergeCandle(rows, incoming, limit);
      same(got, want, label);
      assert.notEqual(got, rows, `${label}: a new series, as before`);
      rows = got;
    }
  }
});

test('the history read at a start, 1,500 older candles one by one behind the live bar, leaves the series the old merge left', () => {
  const next = random(7);
  const live = candle(next, T0 + 2_000 * MIN);
  let fast: RuntimeCandle[] = [live], old: RuntimeCandle[] = [live];
  for (let k = 0; k < 1_500; k++) {
    const incoming = { ...candle(next, T0 + (500 + k) * MIN), source: 'history', closed: true } as RuntimeCandle;
    assert.equal(findCandle(fast, incoming), old.find(row => candleKey(row) === candleKey(incoming)));
    fast = mergeCandle(fast, incoming); old = mergeCandleRows(old, [incoming]);
  }
  same(fast, old, 'after the history');
  assert.equal(fast.length, 1_501);
});
