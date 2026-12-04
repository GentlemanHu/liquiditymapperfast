import test from 'node:test';
import assert from 'node:assert/strict';
import { BINANCE_ROUTES, PERP_SOCKET_API, Route, onRoute, refusal, spotRouted, useBinanceRoutes } from '../src/shared/binance-routes.ts';
import { BinancePerpConnector, BinanceSpotBook, BinanceSpotTrades, BROWSER_VENUES } from '../src/shared/venues.ts';
import type { Fetcher } from '../src/shared/history.ts';
import type { BookConnector } from '../src/shared/connector.ts';

/** The connectors' sockets, faked: what each sent, and frames and events the test delivers. */
class FakeSocket {
  static all: FakeSocket[] = [];
  binaryType = ''; sent: unknown[] = []; closed = false;
  onopen: (() => void) | null = null; onmessage: ((event: { data: unknown }) => void) | null = null; onerror: (() => void) | null = null; onclose: (() => void) | null = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  send(payload: unknown): void { this.sent.push(typeof payload === 'string' ? JSON.parse(payload) as unknown : payload); }
  close(): void { this.closed = true; }
  frame(value: unknown): void { this.onmessage?.({ data: JSON.stringify(value) }); }
}
interface Asked { url: string; answer(body: unknown, status?: number): void; refuse(): void }

/** Fake sockets and fetch while `run` runs, with the routes on and nothing learnt: each request waits until the test answers it. */
async function withFakes(run: (net: { asked: Asked[]; sockets: FakeSocket[] }) => Promise<void>): Promise<void> {
  const realSocket = globalThis.WebSocket, realFetch = globalThis.fetch;
  FakeSocket.all = [];
  const asked: Asked[] = [];
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
  globalThis.fetch = ((url: string) => new Promise((resolve, reject) => {
    asked.push({ url, answer: (body, status = 200) => resolve({ ok: status === 200, status, json: async () => body } as Response), refuse: () => reject(new TypeError('Failed to fetch')) });
  })) as typeof fetch;
  for (const route of Object.values(BINANCE_ROUTES)) route.reset();
  useBinanceRoutes(true);
  try { await run({ asked, sockets: FakeSocket.all }); }
  finally { useBinanceRoutes(false); globalThis.WebSocket = realSocket; globalThis.fetch = realFetch; FakeSocket.all = []; for (const route of Object.values(BINANCE_ROUTES)) route.reset(); }
}
const settle = async (): Promise<void> => { for (let i = 0; i < 8; i++) await new Promise<void>(resolve => setImmediate(resolve)); };
type Inside = { url(): string };
const urlOf = (c: BookConnector): string => (c as unknown as Inside).url();
const depth = (U: number, u: number, pu: number, b: [string, string][] = [], a: [string, string][] = []) => ({ e: 'depthUpdate', E: 1, s: 'BTCUSDT', U, u, pu, b, a });
const book = (lastUpdateId: number) => ({ lastUpdateId, bids: [['100', '1'], ['99', '2']], asks: [['101', '1'], ['102', '2']] });

test('off, every route stays on the usual host whatever happens (the server never turns them on)', () => {
  const route = new Route();
  useBinanceRoutes(false);
  route.refused('usual'); route.refused('usual'); route.answered('other');
  assert.equal(route.on, 'usual');
});

test('a host refused before it ever answered hands the route over, and the route settles where an answer came', () => {
  useBinanceRoutes(true);
  try {
    const route = new Route();
    route.refused('usual'); assert.equal(route.on, 'other', 'the usual host refused first');
    route.refused('other'); assert.equal(route.on, 'usual', 'neither has answered: the route goes back (a network that was down)');
    route.refused('usual'); assert.equal(route.on, 'other');
    route.refused('usual'); assert.equal(route.on, 'other', 'a late refusal of a host the route left changes nothing');
    route.answered('other'); route.refused('other');
    assert.equal(route.on, 'other', 'a host that answered keeps the route through a later outage');
    route.answered('usual');
    assert.equal(route.on, 'usual', 'the usual host takes the route back when it answers after all (a request begun before the move)');
  } finally { useBinanceRoutes(false); }
});

test('a visitor whose usual host answers never leaves it', () => {
  useBinanceRoutes(true);
  try {
    const route = new Route();
    route.answered('usual');
    for (let i = 0; i < 5; i++) route.refused('usual');
    assert.equal(route.on, 'usual');
  } finally { useBinanceRoutes(false); }
});

test('a refusal is a 451 or a request rejected without any answer; a timeout, a rate limit or another status is not', () => {
  assert.equal(refusal(new TypeError('Failed to fetch')), true, 'what a 451 without CORS headers looks like to a page');
  assert.equal(refusal(Object.assign(new Error('HTTP 451'), { status: 451 })), true);
  for (const status of [403, 418, 429, 500, 503]) assert.equal(refusal(Object.assign(new Error(`HTTP ${status}`), { status })), false, `${status}`);
  assert.equal(refusal(new DOMException('timed out', 'TimeoutError')), false);
  assert.equal(refusal(new DOMException('aborted', 'AbortError')), false);
  assert.equal(refusal(new Error('the socket request failed')), false);
  assert.equal(refusal(new SyntaxError('Unexpected token')), false);
});

test('a refused request is asked once more of the other host, which then keeps the route; any other failure is the caller\'s', async () => {
  useBinanceRoutes(true);
  try {
    const route = new Route(), asked: string[] = [];
    const answer = await onRoute(route, async host => { asked.push(host); if (host === 'usual') throw new TypeError('Failed to fetch'); return 'book'; });
    assert.equal(answer, 'book'); assert.deepEqual(asked, ['usual', 'other']); assert.equal(route.on, 'other');
    asked.length = 0;
    await onRoute(route, async host => { asked.push(host); return 'again'; });
    assert.deepEqual(asked, ['other'], 'the next request goes straight to the host that answered');
    const fresh = new Route(), tried: string[] = [];
    await assert.rejects(onRoute(fresh, async host => { tried.push(host); throw new DOMException('slow', 'TimeoutError'); }), { name: 'TimeoutError' });
    await assert.rejects(onRoute(fresh, async host => { tried.push(host); throw Object.assign(new Error('HTTP 429'), { status: 429 }); }), { status: 429 });
    assert.deepEqual(tried, ['usual', 'usual'], 'a timeout or a rate limit asks no other host');
    assert.equal(fresh.on, 'usual');
    const both = new Route(), order: string[] = [];
    await assert.rejects(onRoute(both, async host => { order.push(host); throw new TypeError(`no ${host}`); }), { message: 'no other' });
    assert.deepEqual(order, ['usual', 'other']); assert.equal(both.on, 'usual', 'neither answered: the next request starts on the usual host again');
  } finally { useBinanceRoutes(false); }
  const off = new Route(), seen: string[] = [];
  await assert.rejects(onRoute(off, async host => { seen.push(host); throw new TypeError('Failed to fetch'); }), TypeError);
  assert.deepEqual(seen, ['usual'], 'with the routes off a refusal is returned as it came');
});

test('Binance spot REST is asked of the market-data host, same path and query, once api.binance.com refuses; other addresses pass as they are', async () => {
  await withFakes(async () => {
    const asked: string[] = [];
    const get: Fetcher = async url => { asked.push(url); if (url.startsWith('https://api.binance.com/')) throw new TypeError('Failed to fetch'); return { url }; };
    const routed = spotRouted(get);
    assert.deepEqual(await routed('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=2'), { url: 'https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=2' });
    assert.deepEqual(await routed('https://api.binance.com/api/v3/aggTrades?symbol=BTCUSDT&limit=1000'), { url: 'https://data-api.binance.vision/api/v3/aggTrades?symbol=BTCUSDT&limit=1000' });
    await routed('https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT'); await routed('https://api.bybit.com/v5/market/time');
    assert.deepEqual(asked, [
      'https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=2', 'https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=2',
      'https://data-api.binance.vision/api/v3/aggTrades?symbol=BTCUSDT&limit=1000',
      'https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT', 'https://api.bybit.com/v5/market/time']);
  });
  await withFakes(async () => {
    const asked: string[] = [];
    const routed = spotRouted(async url => { asked.push(url); return []; });
    await routed('https://api.binance.com/api/v3/ticker/24hr?type=MINI'); await routed('https://api.binance.com/api/v3/ping');
    assert.deepEqual(asked, ['https://api.binance.com/api/v3/ticker/24hr?type=MINI', 'https://api.binance.com/api/v3/ping'], 'a visitor Binance serves sees no other host');
  });
});

test('Binance spot: a stream refused before it opens moves the book and its trades to the market-data stream; the snapshot follows its own route', async () => {
  await withFakes(async ({ asked, sockets }) => {
    const spot = new BinanceSpotBook(), trades = new BinanceSpotTrades();
    spot.start();
    assert.equal(sockets[0]!.url, 'wss://stream.binance.com:9443/ws/btcusdt@depth@100ms');
    sockets[0]!.onerror?.();
    assert.equal(BINANCE_ROUTES.spotStream.on, 'other', 'Binance refuses the upgrade');
    assert.equal(urlOf(trades), 'wss://data-stream.binance.vision/ws/btcusdt@aggTrade', 'the trades take the same route');
    spot.stop(); spot.start();
    const socket = sockets[1]!;
    assert.equal(socket.url, 'wss://data-stream.binance.vision/ws/btcusdt@depth@100ms');
    socket.onopen?.();
    socket.frame(depth(95, 104, 0, [['100', '3']]));
    await settle();
    assert.equal(asked[0]!.url, 'https://api.binance.com/api/v3/depth?symbol=BTCUSDT&limit=5000', 'the snapshot asks the usual REST host first');
    asked[0]!.refuse(); await settle();
    assert.equal(asked[1]!.url, 'https://data-api.binance.vision/api/v3/depth?symbol=BTCUSDT&limit=5000', 'then, on the same connection, the market-data host');
    asked[1]!.answer(book(100)); await settle();
    socket.frame(depth(105, 106, 0, [], [['101', '0']]));
    const valued = spot.valued(Date.now())!;
    assert.ok(valued, 'a live book');
    assert.equal(spot.state, 'live');
    assert.equal(valued.bids.lo[0], 100); assert.equal(valued.bids.usd[0], 300, 'the buffered event that straddles the snapshot was applied');
    assert.equal(valued.asks.lo[0], 102, 'and the one after it');
    assert.equal(BINANCE_ROUTES.spotRest.on, 'other');
    spot.stop(); trades.stop();
  });
});

test('Binance spot: a visitor Binance serves stays on stream.binance.com and api.binance.com, through a later outage too', async () => {
  await withFakes(async ({ asked, sockets }) => {
    const spot = new BinanceSpotBook();
    spot.start(); sockets[0]!.onopen?.();
    await settle();
    asked[0]!.answer(book(100)); await settle();
    assert.equal(spot.state, 'live');
    sockets[0]!.onclose?.();
    asked.length = 0;
    spot.stop(); spot.start(); sockets[1]!.onerror?.();
    spot.stop(); spot.start();
    assert.deepEqual(sockets.map(s => s.url), Array(3).fill('wss://stream.binance.com:9443/ws/btcusdt@depth@100ms'), 'a socket that ends after it opened, or one that fails later, moves nothing');
    assert.equal(BINANCE_ROUTES.spotStream.on, 'usual'); assert.equal(BINANCE_ROUTES.spotRest.on, 'usual');
    spot.stop();
  });
});

test('Binance perpetual: where fapi refuses, the snapshot comes from the futures WebSocket API on the same connection, its reply checked', async () => {
  await withFakes(async ({ asked, sockets }) => {
    const perp = new BinancePerpConnector();
    perp.start(); const stream = sockets[0]!;
    assert.equal(stream.url, 'wss://fstream.binance.com/public/ws/btcusdt@depth@100ms', 'the diff stream is fstream either way');
    stream.onopen?.();
    stream.frame(depth(90, 99, 89, [['100', '5']]));
    stream.frame(depth(100, 104, 99, [['100', '3']]));
    await settle();
    assert.equal(asked[0]!.url, 'https://fapi.binance.com/fapi/v1/depth?symbol=BTCUSDT&limit=1000');
    asked[0]!.refuse(); await settle();
    const api = sockets[1]!;
    assert.equal(api.url, PERP_SOCKET_API);
    api.onopen?.();
    const request = api.sent[0] as { id: string; method: string; params: { symbol: string; limit: number } };
    assert.equal(request.method, 'depth'); assert.deepEqual(request.params, { symbol: 'BTCUSDT', limit: 1000 });
    api.frame({ id: request.id, status: 200, result: { E: 1, T: 1, ...book(102) }, rateLimits: [] });
    await settle();
    assert.equal(api.closed, true, 'the request\'s socket is closed once it answered');
    stream.frame(depth(105, 106, 104, [], [['101', '0']]));
    const valued = perp.valued(Date.now())!;
    assert.ok(valued, 'a live book'); assert.equal(perp.state, 'live');
    assert.equal(valued.bids.usd[0], 300, 'the buffered event that straddles the snapshot (U <= 102 <= u) was applied, the older one dropped');
    assert.equal(valued.asks.lo[0], 102, 'and the chain after it');
    assert.equal(BINANCE_ROUTES.perpSnapshot.on, 'other');
    perp.stop(); perp.start(); sockets[2]!.onopen?.(); await settle();
    assert.equal(asked.length, 1, 'the next connection asks the WebSocket API straight away');
    assert.equal(sockets[3]!.url, PERP_SOCKET_API);
    sockets[3]!.onopen?.(); sockets[3]!.frame({ id: 'someone else', status: 200, result: book(1) }); await settle();
    assert.match(perp.lastFailure ?? '', /not its reply/, 'a reply to another request is not taken for the snapshot');
    perp.stop(); perp.start(); sockets[4]!.onopen?.(); await settle();
    const refused = sockets[5]!; refused.onopen?.();
    refused.frame({ id: (refused.sent[0] as { id: string }).id, status: 429, error: { code: -1003, msg: 'Too many requests' } }); await settle();
    assert.match(perp.lastFailure ?? '', /status 429/);
    perp.stop();
  });
});

test('Binance perpetual: a visitor fapi serves never opens the WebSocket API', async () => {
  await withFakes(async ({ asked, sockets }) => {
    const perp = new BinancePerpConnector();
    perp.start(); sockets[0]!.onopen?.(); sockets[0]!.frame(depth(100, 104, 99));
    await settle();
    asked[0]!.answer(book(102)); await settle();
    assert.equal(perp.state, 'live');
    assert.deepEqual(sockets.map(s => s.url), ['wss://fstream.binance.com/public/ws/btcusdt@depth@100ms']);
    assert.equal(BINANCE_ROUTES.perpSnapshot.on, 'usual');
    perp.stop();
  });
});

test('a replay that fails the connection stops there: one failure, not one for every buffered event', () => {
  const perp = new BinancePerpConnector();
  for (let i = 0; i < 4; i++) perp.onMessage(JSON.stringify(depth(200 + i * 10, 205 + i * 10, 195 + i * 10)));
  perp.seed(100, book(100).bids.map(([p, q]) => [Number(p), Number(q)]), book(100).asks.map(([p, q]) => [Number(p), Number(q)]));
  assert.equal(perp.failures, 1, 'snapshot behind stream, once');
  assert.match(perp.lastFailure ?? '', /snapshot behind stream/);
  const spot = new BinanceSpotBook();
  for (let i = 0; i < 4; i++) spot.onMessage(JSON.stringify(depth(200 + i * 10, 205 + i * 10, 0)));
  spot.seed(100, [[100, 1]], [[101, 1]]);
  assert.equal(spot.failures, 1);
});

test('with the routes off the browser venues read Binance exactly as before', () => {
  useBinanceRoutes(false);
  const made = BROWSER_VENUES.filter(v => v.id === 'binance' || v.id === 'binancespot').map(v => v.make());
  assert.deepEqual(made.flatMap(m => [m.book, ...m.feeds, ...(m.liquidations ?? [])]).map(urlOf), [
    'wss://fstream.binance.com/public/ws/btcusdt@depth@100ms', 'wss://fstream.binance.com/market/ws/btcusdt@aggTrade',
    'wss://fstream.binance.com/market/stream?streams=btcusdt@forceOrder/btcusdt@markPrice@1s',
    'wss://stream.binance.com:9443/ws/btcusdt@depth@100ms', 'wss://stream.binance.com:9443/ws/btcusdt@aggTrade']);
});
