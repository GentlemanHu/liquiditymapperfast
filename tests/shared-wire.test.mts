import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WIRE_COLUMNS, WIRE_LEVELS, WIRE_LT, WIRE_TAPE,
  decodeColumns, decodeLevels, decodeLt, decodeTape,
  encodeColumns, encodeLevels, encodeLt, encodeTape, frameType,
} from '../src/shared/wire.ts';
import * as serverWire from '../src/server/v2/wire.mts';
import type { ValuedBook } from '../src/shared/levels.ts';
import type { Column } from '../src/shared/recorder.ts';
import { LT_FIELDS, LT_LENGTH } from '../src/shared/lt-sample.ts';
import { packTape } from '../src/shared/tape.ts';

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);

function buildRawFrame(header: unknown, payload: Uint8Array = new Uint8Array(0)): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const headerEnd = Math.ceil((4 + json.byteLength) / 8) * 8;
  const out = new Uint8Array(headerEnd + payload.byteLength);
  new DataView(out.buffer).setUint32(0, json.byteLength, true);
  out.set(json, 4);
  out.set(payload, headerEnd);
  return out;
}

function mutateHeader(frame: Uint8Array, mutate: (h: Record<string, unknown>) => void): Uint8Array {
  const len = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(0, true);
  const oldBase = Math.ceil((4 + len) / 8) * 8;
  const header = JSON.parse(new TextDecoder().decode(frame.subarray(4, 4 + len))) as Record<string, unknown>;
  mutate(header);
  return buildRawFrame(header, frame.subarray(oldBase));
}

const sampleBook: ValuedBook = {
  instrumentId: 'binance:BTCUSDT',
  venue: 'binance',
  timestamp: T0,
  coarse: false,
  bids: { lo: Float64Array.of(90_000, 89_990), hi: Float64Array.of(90_000, 89_990), usd: Float64Array.of(120_000, 340_000) },
  asks: { lo: Float64Array.of(90_010), hi: Float64Array.of(90_010), usd: Float64Array.of(210_000) },
  touch: { lo: 90_000, hi: 90_010 },
  step: 20,
  epoch: 3,
};

test('shared encoders and server Buffer wrappers produce identical bytes and round-trip cleanly', () => {
  const lt = new Float32Array(LT_LENGTH).fill(1.5);
  const col: Column = { t: T0, n: 12, at: T0 + 55_000, bins: Int32Array.of(10, 11), bid: Float32Array.of(100, 0), ask: Float32Array.of(0, 200), lt, ltN: 12 };

  const lv = encodeLevels([sampleBook], T0);
  const lvBuf = serverWire.encodeLevels([sampleBook], T0);
  assert.ok(Buffer.isBuffer(lvBuf));
  assert.deepEqual(lv, new Uint8Array(lvBuf.buffer, lvBuf.byteOffset, lvBuf.byteLength));
  assert.equal(frameType(lv), WIRE_LEVELS);
  const decLv = decodeLevels(lv);
  assert.equal(decLv.asOf, T0);
  assert.equal(decLv.books.length, 1);
  assert.deepEqual([...decLv.books[0]!.bids.usd], [120_000, 340_000]);
  assert.deepEqual([...decLv.books[0]!.asks.lo], [90_010]);
  assert.deepEqual(decLv.books[0]!.touch, { lo: 90_000, hi: 90_010 });
  assert.equal(decLv.books[0]!.step, 20);
  assert.equal(decLv.books[0]!.epoch, 3);

  const cf = encodeColumns([{ instrumentId: 'binance:BTCUSDT', step: 20, columns: [col] }], T0, T0 + 60_000, 60_000, true);
  const cfBuf = serverWire.encodeColumns([{ instrumentId: 'binance:BTCUSDT', step: 20, columns: [col] }], T0, T0 + 60_000, 60_000, true);
  assert.deepEqual(cf, new Uint8Array(cfBuf.buffer, cfBuf.byteOffset, cfBuf.byteLength));
  assert.equal(frameType(cf), WIRE_COLUMNS);
  const decCf = decodeColumns(cf);
  assert.deepEqual([...decCf.instruments[0]!.bins], [10, 11]);
  assert.deepEqual(decCf.instruments[0]!.at, [T0 + 55_000]);
  assert.equal(decCf.instruments[0]!.lt?.length, LT_LENGTH);

  const ltf = encodeLt(7, T0, T0 + 60_000, 60_000, 2, true, [{ instrumentId: 'binance:BTCUSDT', windows: { times: [T0], values: new Float32Array(LT_FIELDS).fill(4) } }]);
  const ltfBuf = serverWire.encodeLt(7, T0, T0 + 60_000, 60_000, 2, true, [{ instrumentId: 'binance:BTCUSDT', windows: { times: [T0], values: new Float32Array(LT_FIELDS).fill(4) } }]);
  assert.deepEqual(ltf, new Uint8Array(ltfBuf.buffer, ltfBuf.byteOffset, ltfBuf.byteLength));
  assert.equal(frameType(ltf), WIRE_LT);
  assert.equal(decodeLt(ltf).instruments[0]!.values[0], 4);

  const batch = packTape([{ instrumentId: 'binance:BTCUSDT', tradeId: '1', side: 'sell', price: 90_000, usd: 45_000, lo: 89_995, hi: 90_000, t: T0, fills: 1 }], 9);
  const tf = encodeTape(batch);
  const tfBuf = serverWire.encodeTape(batch);
  assert.deepEqual(tf, new Uint8Array(tfBuf.buffer, tfBuf.byteOffset, tfBuf.byteLength));
  assert.equal(frameType(tf), WIRE_TAPE);
  assert.equal(decodeTape(tf)?.usd[0], -45_000);
});

test('decoders accept unaligned Uint8Array views without throwing alignment errors', () => {
  const lv = encodeLevels([sampleBook], T0);
  const padded = new Uint8Array(lv.byteLength + 3);
  padded.set(lv, 3);
  const unaligned = padded.subarray(3, 3 + lv.byteLength);
  const decoded = decodeLevels(unaligned);
  assert.deepEqual([...decoded.books[0]!.bids.lo], [90_000, 89_990]);
});

test('open rejects truncated buffers, bad UTF-8, bad headers, invalid part specs, and misaligned offsets', () => {
  assert.throws(() => frameType(new ArrayBuffer(3)), RangeError);
  assert.throws(() => frameType(new ArrayBuffer(8)), /header length/);
  assert.throws(() => frameType(buildRawFrame(['not-an-object'])), /Malformed frame header/);
  assert.throws(() => frameType(buildRawFrame({ type: 123, parts: [] })), /Malformed frame header/);
  assert.throws(() => frameType(buildRawFrame({ type: 'levels' })), /part table/);

  // Truncated 8-byte header padding (header fits in 4+len, but buffer cuts off before padded payload start).
  const rawJson = new TextEncoder().encode('{"type":"levels","parts":[]}');
  const shortPad = new Uint8Array(4 + rawJson.byteLength);
  new DataView(shortPad.buffer).setUint32(0, rawJson.byteLength, true);
  shortPad.set(rawJson, 4);
  if ((4 + rawJson.byteLength) % 8 !== 0) {
    assert.throws(() => frameType(shortPad), /padding/);
  }

  // Invalid UTF-8 bytes in header.
  const badUtf8 = new Uint8Array(16);
  new DataView(badUtf8.buffer).setUint32(0, 4, true);
  badUtf8.set([0xff, 0xfe, 0xfd, 0xfc], 4);
  assert.throws(() => frameType(badUtf8));

  const valid = encodeLevels([sampleBook], T0);
  assert.throws(() => decodeLevels(mutateHeader(valid, h => { (h.parts as Record<string, unknown>[])[0]!.kind = 'u8'; })), /invalid kind/);
  assert.throws(() => decodeLevels(mutateHeader(valid, h => { (h.parts as Record<string, unknown>[])[0]!.offset = -8; })), /invalid offset/);
  assert.throws(() => decodeLevels(mutateHeader(valid, h => { (h.parts as Record<string, unknown>[])[0]!.offset = 1.5; })), /invalid offset/);
  assert.throws(() => decodeLevels(mutateHeader(valid, h => { (h.parts as Record<string, unknown>[])[0]!.offset = 4; })), /invalid offset/);
  assert.throws(() => decodeLevels(mutateHeader(valid, h => { (h.parts as Record<string, unknown>[])[0]!.length = -1; })), /invalid length/);
  assert.throws(() => decodeLevels(mutateHeader(valid, h => { (h.parts as Record<string, unknown>[])[0]!.length = Number.MAX_SAFE_INTEGER; })), /exceeds/);
});

test('decodeLevels rejects wrong part kinds, side length mismatches, declared count mismatches, and bad item fields', () => {
  const valid = encodeLevels([sampleBook], T0);

  // Older servers without explicit `bids`/`asks` counts still decode if all three side arrays agree.
  const withoutCounts = mutateHeader(valid, h => {
    const inst = (h.instruments as Record<string, unknown>[])[0]!;
    delete inst.bids;
    delete inst.asks;
  });
  assert.equal(decodeLevels(withoutCounts).books[0]!.bids.usd.length, 2);

  assert.throws(() => decodeLevels(mutateHeader(valid, h => { (h.parts as Record<string, unknown>[])[0]!.kind = 'f32'; })), /part kind/);
  assert.throws(() => decodeLevels(mutateHeader(valid, h => { (h.parts as Record<string, unknown>[])[1]!.length = 1; })), /side length/);
  assert.throws(() => decodeLevels(mutateHeader(valid, h => { (h.instruments as Record<string, unknown>[])[0]!.bids = 5; })), /side length/);
  assert.throws(() => decodeLevels(mutateHeader(valid, h => { (h.instruments as Record<string, unknown>[])[0]!.bids = -1; })), /side count/);
  assert.throws(() => decodeLevels(mutateHeader(valid, h => { (h.instruments as Record<string, unknown>[])[0]!.coarse = 'yes'; })), /Malformed levels frame/);
  assert.throws(() => decodeLevels(mutateHeader(valid, h => { h.asOf = null; })), /Malformed levels frame/);
});

test('decodeColumns rejects wrong part kinds, counts sum mismatch, bad lengths, and drops unknown extra keys', () => {
  const col: Column = { t: T0, n: 12, bins: Int32Array.of(10, 11), bid: Float32Array.of(100, 0), ask: Float32Array.of(0, 200) };
  const valid = encodeColumns([{ instrumentId: 'binance:BTCUSDT', step: 20, columns: [col] }], T0, T0 + 60_000, 60_000);

  assert.throws(() => decodeColumns(mutateHeader(valid, h => { (h.parts as Record<string, unknown>[])[0]!.kind = 'f32'; })), /part kind/);
  assert.throws(() => decodeColumns(mutateHeader(valid, h => { (h.instruments as Record<string, unknown>[])[0]!.counts = [3]; })), /counts mismatch/);
  assert.throws(() => decodeColumns(mutateHeader(valid, h => { (h.instruments as Record<string, unknown>[])[0]!.counts = [-1]; })), /Malformed columns frame/);
  assert.throws(() => decodeColumns(mutateHeader(valid, h => { (h.instruments as Record<string, unknown>[])[0]!.samples = [12, 12]; })), /Malformed columns frame/);
  assert.throws(() => decodeColumns(mutateHeader(valid, h => { h.stepMs = 'bad'; })), /Malformed columns frame/);

  const withExtra = mutateHeader(valid, h => { (h.instruments as Record<string, unknown>[])[0]!.injected = 'nope'; });
  const decoded = decodeColumns(withExtra).instruments[0] as unknown as Record<string, unknown>;
  assert.equal('injected' in decoded, false);
});

test('decodeLt rejects non-object instrument rows and negative windows', () => {
  const valid = encodeLt(1, T0, T0 + 60_000, 60_000, 0, true, [{ instrumentId: 'binance:BTCUSDT', windows: { times: [T0], values: new Float32Array(LT_FIELDS) } }]);
  assert.throws(() => decodeLt(mutateHeader(valid, h => { h.instruments = [null]; })), /Malformed tracker frame/);
  assert.throws(() => decodeLt(mutateHeader(valid, h => { (h.instruments as Record<string, unknown>[])[0]!.windows = -1; })), /Malformed tracker frame/);
});
