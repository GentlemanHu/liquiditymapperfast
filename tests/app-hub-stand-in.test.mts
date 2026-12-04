import test from 'node:test';
import assert from 'node:assert/strict';
import { Hub } from '../src/app/hub.ts';
import { Store, initialState, type CandleRow } from '../src/app/store.ts';
import type { BootstrapState, DataSource, LiveHandlers } from '../src/app/source.ts';
import type { FlowFrame } from '../src/shared/flow.ts';

// A page whose chart market's candles never come (its exchange refuses the visitor's country, as Binance's futures REST refuses the United
// States) while that market streams, so that it can be the reference market itself: another market's candles stand in (hub.ts `#standInSeries`).

const MIN = 60_000, HOUR = 3_600_000;
class FakeWorker { onmessage: ((event: { data: unknown }) => void) | null = null; postMessage(): void {} }
(globalThis as { Worker?: unknown }).Worker = FakeWorker;

const PERP = 'binance:BTCUSDT', BYBIT = 'bybit:BTCUSDT', OKX = 'okx:BTC-USDT-SWAP', BITGET = 'bitget:BTCUSDT', DERIBIT = 'deribit:BTC-PERPETUAL';
const SPOT = 'binancespot:BTCUSDT', COINBASE = 'coinbase:BTC-USD';
// In the venues' order, as a browser lists them (shared/venues.ts).
const MARKETS = [
  { instrumentId: PERP, venue: 'binance', marketType: 'perpetual' }, { instrumentId: BYBIT, venue: 'bybit', marketType: 'perpetual' },
  { instrumentId: OKX, venue: 'okx', marketType: 'perpetual' }, { instrumentId: BITGET, venue: 'bitget', marketType: 'perpetual' },
  { instrumentId: DERIBIT, venue: 'deribit', marketType: 'perpetual' }, { instrumentId: SPOT, venue: 'binancespot', marketType: 'spot' },
  { instrumentId: COINBASE, venue: 'coinbase', marketType: 'spot' },
];
const row = (close: number): CandleRow => [Math.floor(Date.now() / HOUR) * HOUR, close, close, close, close, 1, 1];

/** Answers every candle read at once, from `answers` (nothing for a market not in it), and notes which market each read was for. */
class FakeSource {
  handlers: LiveHandlers | null = null;
  readonly asked: string[] = [];
  readonly venues = { catalog: async () => ({ venues: [], limit: null, recommendedKnown: true }), apply: async () => {} };
  constructor(readonly kind: 'browser' | 'server', readonly reference: string, readonly answers: Map<string, CandleRow[]>) {}
  async bootstrap(): Promise<BootstrapState> {
    return { asOf: 0, now: 0, dataMode: this.kind, markPrice: 100, markInstrumentId: this.reference, markets: MARKETS, layers: {}, steps: {}, recorded: {}, columnMs: MIN, timeframes: [], oiReferences: [] };
  }
  connect(handlers: LiveHandlers): { close(): void; tape(on: boolean): void } { this.handlers = handlers; return { close() {}, tape() {} }; }
  async candles(id: string): Promise<CandleRow[]> { this.asked.push(id); return this.answers.get(id) ?? []; }
  async oi() { return []; }
  async prints() { return []; }
  async columns() { return { from: 0, to: 0, stepMs: MIN, instruments: [] } as never; }
  async flow(): Promise<FlowFrame> { return { from: 0, to: 0, instruments: [] }; }
  async footprint() { return { step: 0, fine: 0, bars: [] }; }
}

/** The page as it opens: no market chosen, the Binance perpetual read at once as the likely one, then the first load. */
async function opened(source: FakeSource): Promise<{ hub: Hub; store: Store }> {
  const store = new Store({ ...initialState(), timeframe: '1h' }), hub = new Hub(store, source as unknown as DataSource);
  (hub.worker as unknown as FakeWorker).onmessage!({ data: { type: 'ready' } });
  await hub.start(PERP);
  await hub.loadSeries();
  return { hub, store };
}
const shown = (store: Store): [string, number | undefined] => [store.state.seriesInstrument, store.state.candles.at(-1)?.[4]];

test('a browser whose chart market is the reference and has no candles fills it from Binance spot, and a reload asks only those two', async () => {
  const source = new FakeSource('browser', PERP, new Map([[SPOT, [row(99)]], [BITGET, [row(98)]]]));
  const { hub, store } = await opened(source);
  assert.equal(store.state.marketId, PERP);
  assert.deepEqual(source.asked, [PERP, SPOT], 'the first read (asked before the source said anything), then Binance spot, at once');
  assert.deepEqual(shown(store), [SPOT, 99]);
  source.asked.length = 0;
  await hub.loadSeries(true);
  assert.deepEqual(source.asked, [PERP, SPOT], "the minute's reload: its own, then the one that stood in, and no walk past the others");
  assert.deepEqual(shown(store), [SPOT, 99]);
});

test('past refused exchanges the walk keeps the venues\' order, the market\'s own kind first, and asks at most four others', async () => {
  const source = new FakeSource('browser', PERP, new Map([[BITGET, [row(98)]]]));
  const { store } = await opened(source);
  assert.deepEqual(source.asked, [PERP, SPOT, BYBIT, OKX, BITGET]);
  assert.deepEqual(shown(store), [BITGET, 98]);
  const none = new FakeSource('browser', PERP, new Map());
  const quiet = await opened(none);
  assert.deepEqual(none.asked, [PERP, SPOT, BYBIT, OKX, BITGET], 'Deribit and Coinbase are not asked');
  assert.deepEqual([quiet.store.state.candles.length, quiet.store.state.seriesInstrument], [0, PERP]);
});

test('a reference market that has candles fills the chart as before, and one that has none is passed for the next', async () => {
  const deribit = new FakeSource('browser', DERIBIT, new Map([[DERIBIT, [row(97)]], [SPOT, [row(99)]]]));
  const a = await opened(deribit);
  assert.deepEqual(deribit.asked, [PERP, DERIBIT], 'nothing asked beyond the reference');
  assert.deepEqual(shown(a.store), [DERIBIT, 97]);
  const bybit = new FakeSource('browser', BYBIT, new Map([[SPOT, [row(99)]]]));    // the reference's exchange refuses this visitor too
  const b = await opened(bybit);
  assert.deepEqual(bybit.asked, [PERP, BYBIT, SPOT]);
  assert.deepEqual(shown(b.store), [SPOT, 99]);
  bybit.asked.length = 0;
  await b.hub.loadSeries(true);
  assert.deepEqual(bybit.asked, [PERP, SPOT], 'the one that stood in is asked before the reference that had nothing');
});

test('a market whose candles came once is not stood in for: an empty answer later asks no other market', async () => {
  const answers = new Map([[PERP, [row(100)]], [SPOT, [row(99)]]]);
  const source = new FakeSource('browser', PERP, answers);
  const { hub, store } = await opened(source);
  assert.deepEqual([source.asked, shown(store)], [[PERP], [PERP, 100]]);
  answers.delete(PERP); source.asked.length = 0;
  await hub.loadSeries(true);
  assert.deepEqual(source.asked, [PERP], 'a passing failure');
  assert.equal(store.state.seriesInstrument, PERP);
});

test('a stand-in that comes back empty is forgotten and the walk goes on past it', async () => {
  const answers = new Map([[SPOT, [row(99)]], [BITGET, [row(98)]]]);
  const source = new FakeSource('browser', PERP, answers);
  const { hub, store } = await opened(source);
  assert.deepEqual(shown(store), [SPOT, 99]);
  answers.delete(SPOT); source.asked.length = 0;
  await hub.loadSeries(true);
  assert.deepEqual(source.asked, [PERP, SPOT, BYBIT, OKX, BITGET]);
  assert.deepEqual(shown(store), [BITGET, 98]);
});

test('nothing stands in while no reference market is known; once one is, the market is read again and filled', async () => {
  const source = new FakeSource('browser', '', new Map([[SPOT, [row(99)]]]));
  const { hub, store } = await opened(source);
  assert.deepEqual([source.asked, store.state.marketId, store.state.candles.length], [[PERP], PERP, 0]);
  source.handlers!.onTick({ t: 'tick', price: 100, instrumentId: PERP, asOf: Date.now(), candles: {} });
  await hub.loadSeries();                                                                   // joins the read the reference started
  assert.deepEqual(source.asked, [PERP, PERP, SPOT]);
  assert.deepEqual(shown(store), [SPOT, 99]);
});

test("the server's page asks nothing beyond the reference market, as before", async () => {
  const source = new FakeSource('server', PERP, new Map([[SPOT, [row(99)]]]));
  const { hub, store } = await opened(source);
  assert.deepEqual(source.asked, [PERP]);
  assert.deepEqual([store.state.candles.length, store.state.seriesInstrument], [0, PERP]);
  await hub.loadSeries(true);
  assert.deepEqual(source.asked, [PERP, PERP]);
});
