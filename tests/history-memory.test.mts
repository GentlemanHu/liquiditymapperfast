import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HOUR_MS, decodeHour, heldOf, hourWork, importHistory, type HistoryLatest } from '../src/app/browser/history-import.ts';
import { HISTORY_WORK, historyWork, memoryClass } from '../src/app/history-window.ts';
import { openRecordings } from '../src/app/browser/idb.ts';

/**
 * What a phone or a tablet holds of the recorded history and of its own recordings (app/history-window.ts `HISTORY_WORK`): an iPhone's
 * Safari ended the page as it read three hours of 2026-12-03, a fall of 12 % that put six times the usual footprint rows and large trades in
 * every hour. Its hours are weighed before they are read, read one at a time, newest first, and what it reads back of its own recordings
 * counts against the same share.
 */

const MIN = 60_000, HOUR = HOUR_MS;
const fixture = (name: string): ArrayBuffer => { const b = fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', name)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };

test('the classes: a phone in the hand, any other touch screen, a desktop; each a share, a desktop none', () => {
  assert.equal(memoryClass(true, true), 'phone');
  assert.equal(memoryClass(false, true), 'tablet');
  assert.equal(memoryClass(false, false), 'desktop');
  assert.ok(HISTORY_WORK.phone < HISTORY_WORK.tablet && HISTORY_WORK.tablet < Infinity);
  assert.equal(historyWork('phone'), HISTORY_WORK.phone);
  assert.equal(historyWork('desktop'), Infinity);
  for (const junk of [undefined, null, 'watch', 3]) assert.equal(historyWork(junk), Infinity, 'an unknown class reads as a desktop');
});

test('an hour file\'s work is its footprint rows and large trades, counted from the records\' headers as decoding them would', () => {
  for (const name of ['history-hour.bin', 'history-hour-trades.bin', 'history-hour-footprint-f32.bin']) {
    const buffer = fixture(name), file = decodeHour(buffer);
    assert.ok(file, name);
    const rows = file.rows.footprint.reduce((sum, row) => sum + row.bins.length, 0);
    assert.equal(hourWork(buffer), rows + file.rows.prints.length, name);
  }
  assert.equal(hourWork(new ArrayBuffer(8)), 0, 'not a file');
  const cut = fixture('history-hour-trades.bin');
  assert.ok(hourWork(cut.slice(0, 200)) <= hourWork(cut), 'a record cut short ends the count');
});

/** An hour file of `prints` large trades of one venue (kind 5, as hlm-history's rows.rs writes them), each one unit of work. */
function printsFile(hour: number, prints: number): ArrayBuffer {
  const id = 'binance:BTCUSDT', out: number[] = [0x48, 0x4c, 0x4d, 0x43, 1, 0, 0, 0];
  const bytes = (size: number, set: (view: DataView) => void): number[] => { const b = new Uint8Array(size); set(new DataView(b.buffer)); return [...b]; };
  out.push(...bytes(8, d => d.setBigInt64(0, BigInt(hour), true)));
  for (let i = 0; i < prints; i++) {
    const body = [5, id.length, ...[...id].map(c => c.charCodeAt(0)),
      ...bytes(8, d => d.setBigInt64(0, BigInt(hour + i * 1_000), true)), 1, ...bytes(8, d => d.setFloat64(0, 60_000 + i, true)), ...bytes(8, d => d.setFloat64(0, 30_000, true)),
      0, ...bytes(8, () => {}), ...bytes(8, () => {}), ...bytes(4, () => {})];
    out.push(...bytes(4, d => d.setUint32(0, body.length, true)), ...body);
  }
  return Uint8Array.from(out).buffer;
}

/** A stand-in for the service: `latest.json` names `hours` (the last the open one), each hour a file of `per` trades; what was asked, and how many at once. */
function service(hours: number[], per: number) {
  const asked: number[] = [];
  let inFlight = 0, most = 0;
  const latest: HistoryLatest = { v: 1, coin: 'BTC', first: hours[0]!, last: hours[hours.length - 2] ?? null, open: hours[hours.length - 1]!, steps: {}, trades: ['binance:BTCUSDT'] };
  const fetcher = async (url: string) => {
    if (url.endsWith('/latest.json')) return { ok: true, status: 200, json: async () => latest as unknown, arrayBuffer: async () => new ArrayBuffer(0) };
    const hour = Number(url.slice(url.lastIndexOf('/') + 1, -4));
    asked.push(hour); inFlight++; most = Math.max(most, inFlight);
    await new Promise(resolve => setTimeout(resolve, 5));
    inFlight--;
    return { ok: true, status: 200, json: async () => null as unknown, arrayBuffer: async () => printsFile(hour, per) };
  };
  return { fetcher, asked, most: () => most };
}

test('a bounded import reads one hour at a time, newest first, and stops before the hour that would pass its share', async () => {
  const open = 1_793_584_800_000, hours = [open - 2 * HOUR, open - HOUR, open], now = open + 30 * MIN;
  const run = async (work: number, strict = false) => {
    const s = service(hours, 10), taken: number[] = [];
    const done = await importHistory({ url: 'https://h.test/v1/btc', held: heldOf([]), add: c => c.length, addRows: rows => { taken.push(rows.prints.length); return rows.prints.length; }, since: open - 2 * HOUR, now, work, strict, fetcher: s.fetcher });
    return { done, taken, asked: s.asked, most: s.most() };
  };
  const bounded = await run(15);
  assert.deepEqual(bounded.asked, [open, open - HOUR], 'newest first; the hour that would pass the share is fetched and weighed, never read');
  assert.equal(bounded.most, 1, 'one file at a time');
  assert.deepEqual(bounded.taken, [10]);
  assert.equal(bounded.done.hours, 1);
  assert.equal(bounded.done.over, 2, 'that hour and the one before it are left unread');
  const small = await run(5);
  assert.deepEqual(small.taken, [10], 'the newest hour is read whatever it costs');
  const strict = await run(5, true);
  assert.deepEqual(strict.taken, [], 'unless the page brought its own recordings: then it is weighed too');
  assert.equal(strict.done.over, 3);
  const whole = await run(Infinity);
  assert.deepEqual(whole.taken.sort(), [10, 10, 10], 'unbounded: every hour');
  assert.ok(whole.most > 1, 'read side by side, as before');
  assert.equal(whole.done.over, 0);
});

// ---- Reading back a phone's own recordings ----------------------------------------------------------------------------------------------

/** A key range on the time index (IndexedDB's refuses an empty bound). */
class Range {
  constructor(readonly lower: number, readonly upper: number, readonly lowerOpen: boolean, readonly upperOpen: boolean) {}
  includes(t: number): boolean { return (this.lowerOpen ? t > this.lower : t >= this.lower) && (this.upperOpen ? t < this.upper : t <= this.upper); }
}
const keyRange = {
  bound: (lower: number, upper: number, lowerOpen = false, upperOpen = false): Range => {
    if (lower > upper || (lower === upper && (lowerOpen || upperOpen))) throw new DOMException('the range is empty', 'DataError');
    return new Range(lower, upper, lowerOpen, upperOpen);
  },
  lowerBound: (lower: number, open = false): Range => new Range(lower, Infinity, open, false),
  upperBound: (upper: number, open = false): Range => new Range(-Infinity, upper, false, open),
};
interface Row { t: number; [key: string]: unknown }
/** IndexedDB as the recordings read it: each request answered a task later; every request asked, in order. */
function standIn(rows: Record<string, Row[]>, asked: { store: string; lower: number; upper: number }[]) {
  const request = <T,>(result: () => T) => {
    const r: { result?: T; onsuccess: (() => void) | null; onerror: (() => void) | null } = { onsuccess: null, onerror: null };
    setTimeout(() => { r.result = result(); r.onsuccess?.(); }, 0);
    return r;
  };
  const db = {
    objectStoreNames: { contains: () => true }, onversionchange: null as unknown, onclose: null as unknown, close() {},
    transaction: () => ({ objectStore: (store: string) => ({ index: () => ({ getAll: (range: Range) => {
      asked.push({ store, lower: range.lower, upper: range.upper });
      return request(() => (rows[store] ?? []).filter(row => range.includes(row.t)).sort((a, b) => a.t - b.t));
    } }) }) }),
  };
  return { open: () => request(() => db) };
}
async function withStandIn<T>(rows: Record<string, Row[]>, run: (asked: { store: string; lower: number; upper: number }[]) => Promise<T>): Promise<T> {
  const asked: { store: string; lower: number; upper: number }[] = [];
  const realDb = (globalThis as { indexedDB?: unknown }).indexedDB, realRange = (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange, info = console.info;
  Object.assign(globalThis, { indexedDB: standIn(rows, asked), IDBKeyRange: keyRange });
  console.info = () => {};
  try { return await run(asked); } finally { Object.assign(globalThis, { indexedDB: realDb, IDBKeyRange: realRange }); console.info = info; }
}

/** One stored footprint minute of `rows` rows. */
const minute = (inst: string, t: number, rows: number): Row => ({ inst, t, step: 0.5, bins: Array.from({ length: rows }, (_, i) => [156_000 + i, 100, 50, 1, 1]), stats: null });
const print = (id: string, t: number, usd = 30_000): Row => ({ t, id, side: 'buy', price: 60_000, usd, k: `${id}|${t}|60000|${usd}` });
const column = (inst: string, t: number): Row => ({ inst, t, step: 10, n: 12, bins: Int32Array.of(1), bid: Float32Array.of(1), ask: Float32Array.of(0) });

test('a phone reads its own recordings back newest first, an hour at a time, as far as its share goes; the rest from where that stopped', async () => {
  const now = Date.now(), hour = Math.floor(now / HOUR) * HOUR, since = now - 24 * HOUR;
  // Three hours of 150 work each (a minute of 100 rows and 50 trades), the newest the one under way.
  const hours = [hour - 2 * HOUR, hour - HOUR, hour];
  const rows: Record<string, Row[]> = {
    footprint: hours.map(h => minute('bybit:BTCUSDT', h + MIN, 100)),
    prints: hours.flatMap(h => Array.from({ length: 50 }, (_, i) => print('bybit:BTCUSDT', h + 2 * MIN + i))),
    columns: hours.flatMap(h => [column('bybit:BTCUSDT', h + MIN), column('bybit:BTCUSDT', h + 30 * MIN)]).filter(row => row.t < now),
    coverage: [{ inst: 'bybit:BTCUSDT', metric: 'trades', from: hour - 2 * HOUR, to: Math.floor(now / MIN) * MIN, kind: 'live', first: { id: 'a', t: hour - 2 * HOUR }, t: Math.floor(now / MIN) * MIN }],
  };
  await withStandIn(rows, async asked => {
    const recordings = await openRecordings('test', since, () => false, {}, { since: now - 3 * HOUR, take: () => {} }, { from: hour - 2 * HOUR, work: 200 });
    assert.equal(recordings.readFrom, hour, 'the hour that would pass the share is left out, and everything older');
    assert.equal(recordings.work, 150);
    const fp = asked.filter(a => a.store === 'footprint');
    assert.deepEqual(fp.map(a => a.lower), [hour, hour - HOUR], 'newest first, an hour at a time, nothing older than the hour that did not fit');
    assert.equal(fp[0]!.upper, Infinity, 'the newest hour reaches on past now');
    const minutes = [...recordings.footprint.load(since)].map(r => r.t);
    assert.deepEqual(minutes, [hour + MIN], 'the footprint of the hours read');
    assert.equal(recordings.prints.load(since, 20_000).length, 50, 'and their trades');
    assert.ok([...recordings.columns.load(since)].every(c => c.column.t >= hour), 'the map\'s minutes from where they stopped, the newest minutes read first among them');
    const stretch = [...recordings.coverage.load(since)];
    assert.equal(stretch.length, 1);
    assert.equal(stretch[0]!.from, hour, 'a stretch read back is cut where what was read back begins');
    assert.equal(stretch[0]!.first, undefined, 'its first trade is before it');
  });
  await withStandIn(rows, async () => {
    const all = await openRecordings('test', since, () => false, {}, undefined, { from: hour - 2 * HOUR, work: Infinity });
    assert.equal(all.readFrom, hour - 2 * HOUR, 'every hour fit');
    assert.equal(all.work, 450);
    const desktop = await openRecordings('test', since, () => false);
    assert.equal(desktop.readFrom, since, 'a desktop reads its day');
    assert.equal(desktop.work, 0, 'and counts nothing');
    assert.equal([...desktop.footprint.load(since)].length, 3);
  });
});

test('the footprint is handed to the recorder once and let go; the newest trades once, the store keeping every one', async () => {
  const now = Date.now(), hour = Math.floor(now / HOUR) * HOUR, since = now - 24 * HOUR;
  const rows: Record<string, Row[]> = {
    footprint: [minute('a:BTC', hour - HOUR, 3), minute('a:BTC', hour, 2)],
    prints: [print('a:BTC', hour - HOUR + 5), print('a:BTC', hour + 5), print('a:BTC', hour - HOUR + 1, 50_000)],
  };
  await withStandIn(rows, async () => {
    const recordings = await openRecordings('test', since, () => false);
    assert.deepEqual([...recordings.footprint.load(since)].map(r => r.t), [hour - HOUR, hour]);
    assert.deepEqual([...recordings.footprint.load(since)], [], 'handed over once: nothing is kept here after');
    assert.deepEqual(recordings.prints.load(since, 2).map(p => p.t), [hour - HOUR + 5, hour + 5], 'the newest, oldest first');
    assert.equal(recordings.prints.query!(since, now + HOUR, 0, 10).length, 3, 'every trade is still answered');
    const each: number[] = [];
    recordings.prints.each!(since, 40_000, p => each.push(p.t));
    assert.deepEqual(each, [hour - HOUR + 1]);
  });
});
