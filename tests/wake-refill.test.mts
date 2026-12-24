import test from 'node:test';
import assert from 'node:assert/strict';
import { MISSED_MS, type Engine, type EngineOptions } from '../src/shared/engine.ts';
import type { Print } from '../src/shared/prints.ts';
import { openRecordings } from '../src/app/browser/idb.ts';
import { LateHours } from '../src/app/browser/late-hours.ts';
import { Refill } from '../src/app/browser/refill.ts';
import { within, type HistoryLatest } from '../src/app/browser/history-import.ts';
import { DAY_HOURS, refillWork } from '../src/app/history-window.ts';
import { hourFile } from './fixtures/hour-file.mts';
import { HOUR, IDS, KEYS, MIN, START, STEP, answers, database, difference, grid, keyRange, open, recordedOn, second, traded, type Row } from './fixtures/recorded-day.mts';

/**
 * A page that slept and woke (a phone closed for a while, a computer suspended) reads what it missed from the recorded history
 * (browser/refill.ts), and ends where a page that was awake all along ends, in everything the panes ask for. Until 2026-12-24 the stretch
 * stayed empty: the hour under way in the map, and everything else for good.
 */

/** Opened as a minute begins: the first minute of a page opened inside one is made whole by the hour read again, and a page that stays awake never reads it again. */
const OPENED = START + 20 * MIN, DAY = 24 * HOUR;
const service = recordedOn(STEP, START + 3 * HOUR + 30 * MIN, null);
type HourOf = (typeof service)[number];
type Stretch = readonly [from: number, to: number];
const clockTime = (h: number, m: number, s = 0): number => START + (h - 10) * HOUR + m * MIN + s * 1_000;
const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

/** The service's answers at `now`, as it writes them: a minute is in its hour's file a while after it has ended, and the file is sealed once the next hour has begun. */
const LAG = 20_000;
function answered(files: readonly HourOf[], now: number, url: string) {
  const written = Math.floor((now - LAG) / MIN) * MIN, openHour = Math.floor(written / HOUR) * HOUR;
  const say = (status: number, body: { json?: unknown; buffer?: ArrayBuffer; cache?: string }) => ({ ok: status === 200, status, headers: { get: (n: string) => n === 'cache-control' ? body.cache ?? null : null }, json: async () => body.json ?? null, arrayBuffer: async () => body.buffer ?? new ArrayBuffer(0) });
  if (url.endsWith('/latest.json')) return say(200, { json: { v: 1, coin: 'BTC', first: START, last: openHour - HOUR, open: openHour, steps: Object.fromEntries(IDS.map(id => [id, STEP])), trades: IDS } satisfies HistoryLatest });
  const hour = Number(url.slice(url.lastIndexOf('/') + 1, -4)), file = files.find(f => f.hour === hour);
  if (!file || hour > openHour) return say(404, {});
  return say(200, { buffer: hourFile(hour, file.columns.filter(c => c.column.t < written), within(file.rows, START - HOUR, written)), cache: hour < openHour ? 'public, max-age=31536000, immutable' : 'max-age=30' });
}

interface Night {
  files?: readonly HourOf[];
  /** The device's share and the hours it reads. */
  share?: number; hours?: number;
  /** The recordings it opened with reach up to here (its opening, when not said). */
  readTo?: number;
  /** How long an answer takes, and whether the line is down at a time. */
  takes?: number; down?: (now: number) => boolean;
  /** How far apart the loop's passes are outside the stretches slept (a hidden page's timers). */
  beat?: (now: number) => number;
  /** The recordings are handed to the engine at this time (as the page opened, when not said). */
  attached?: number;
  /** Something done at a time. */
  then?: [number, (page: { engine: Engine; refill: Refill; venues: ReturnType<typeof open>['venues'] }) => void][];
  /** What the service's answers wait for, and what the look at the page waits for; the venues' own trade history. */
  hold?: Promise<unknown>; last?: () => Promise<unknown>; venueHistory?: EngineOptions['historyFetch'];
}
/** A page opened at `OPENED` with the day before it, asleep over each of `sleeps`, looked at at `end`. */
async function night(sleeps: readonly Stretch[], end: number, { files = service, share = Infinity, hours = DAY_HOURS, takes = 0, down = () => false, beat = () => 1_000, attached = OPENED + 3_000, readTo = OPENED, then = [], hold, last, venueHistory }: Night = {}) {
  const realNow = Date.now, globals = globalThis as { indexedDB?: unknown; IDBKeyRange?: unknown }, realDb = globals.indexedDB, realRange = globals.IDBKeyRange, info = console.info;
  const clock = { now: OPENED }, db = database(), asked: string[] = [], words: [number, number][] = [], timers: { at: number; run: () => void }[] = [];
  let beside = 0, most = 0;
  const wait = (ms: number): Promise<void> => new Promise(resolve => timers.push({ at: clock.now + ms, run: resolve }));
  Object.assign(globalThis, { indexedDB: db.indexedDB, IDBKeyRange: keyRange }); console.info = () => {}; Date.now = () => clock.now;
  try {
    const page = open(clock, { deferred: true, ...(venueHistory ? { historyFetch: venueHistory } : {}) }), { engine } = page;
    const late = new LateHours(engine, word => words.push([word.from, word.to]));
    let ready!: () => void;
    const kept = await openRecordings('test', START - HOUR, () => true);
    const refill = new Refill({
      engine, late, kept: () => kept, url: 'https://h.test/v1/btc', hours, retentionMs: DAY, share, ready: new Promise<void>(resolve => { ready = resolve; }), now: () => clock.now, wait, retryMs: [1, 1, 1],
      fetcher: async url => {
        if (down(clock.now)) throw new Error('offline');
        const manifest = url.endsWith('/latest.json');
        asked.push(manifest ? 'latest' : new Date(Number(url.slice(url.lastIndexOf('/') + 1, -4))).toISOString().slice(11, 13));
        if (manifest) most = Math.max(most, ++beside);
        if (takes) await wait(takes);
        await hold;
        if (manifest) beside--;
        return answered(files, clock.now, url);
      },
    });
    let busy = false, handed = false;
    const watch = (): void => { busy = true; void refill.idle.then(() => { busy = false; }); };
    engine.onMissed = (from, to) => { const taken = refill.missed(from, to); watch(); return taken; };
    /** Until what is being read waits for the clock, or nothing is read. */
    const settle = async (): Promise<void> => { while (handed && busy && !timers.length) await turn(); };
    second(page, clock.now);
    const cut = Math.floor(readTo / MIN) * MIN;
    for (const file of structuredClone(service.filter(f => f.hour < cut)).reverse()) { kept.importColumns(file.columns.filter(c => c.column.t < cut)); kept.importRows(within(file.rows, START - HOUR, cut)); }
    const owed = [...sleeps], todo = [...then];
    while (clock.now < end) {
      const next = clock.now + beat(clock.now), sleep = owed[0];
      if (sleep && next > sleep[0]) {
        owed.shift();
        clock.now = sleep[1];
        // Woken: the sockets hand on what they held from its first seconds asleep, before the loop's first pass; and the venues, connected
        // again, send their last trades.
        for (let t = sleep[0] + 1_000; t <= sleep[0] + 3_000; t += 1_000) traded(page, t);
        for (let t = Math.max(sleep[0] + 4_000, sleep[1] - 40_000); t <= sleep[1]; t += 1_000) traded(page, t);
        continue;
      }
      // A loop that runs seldom hands on everything that came since its last pass.
      for (let t = clock.now + 1_000; t < next; t += 1_000) { clock.now = t; traded(page, t); page.venues.forEach(v => v.book(60_000, 1)); }
      clock.now = next; second(page, clock.now);
      if (!handed && clock.now >= attached) { handed = true; engine.attach(kept, grid(STEP)); late.begin(); ready(); }
      while (todo.length && clock.now >= todo[0]![0]) { todo.shift()![1]({ engine, refill, venues: page.venues }); watch(); }
      for (let i = timers.length - 1; i >= 0; i--) if (timers[i]!.at <= clock.now) timers.splice(i, 1)[0]!.run();
      await settle();
    }
    late.say();
    await last?.();
    const said = await answers(engine, clock.now), work = engine.workHeld;
    // What is written every half minute has its turn.
    clock.now += MIN; engine.step(clock.now); engine.stop(); await kept.flush(); await kept.flush();
    return { said, asked, words, most, work, engine, stores: db.stores };
  } finally { Object.assign(globalThis, { indexedDB: realDb, IDBKeyRange: realRange }); console.info = info; Date.now = realNow; }
}
type Said = Awaited<ReturnType<typeof night>>;
const awake = new Map<number, Promise<Said>>();
/** The page that never slept, looked at at `end`. */
const stayed = (end: number): Promise<Said> => { let page = awake.get(end); if (!page) awake.set(end, page = night([], end)); return page; };
const stored = (stores: Map<string, Map<string, Row>>, name: string): Row[] => [...stores.get(name)!.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([, row]) => row);
/** The same in every answer, and in what is kept for the next visit. */
async function agree(slept: Said, end: number, name: string): Promise<void> {
  const whole = await stayed(end);
  for (const key of Object.keys(whole.said)) assert.equal(difference(slept.said[key], whole.said[key], true), null, `${name}: ${key}`);
  for (const store of Object.keys(KEYS)) if (store !== 'coverage') assert.equal(difference(stored(slept.stores, store), stored(whole.stores, store)), null, `${name}: the ${store} kept`);
}
/** The seconds of each minute recorded, trades by market. */
const seconds = (said: Record<string, unknown>): number[][] => (said.trades as { seconds: number[] }[]).map(i => i.seconds);

test('a page that slept inside the hour under way, across the end of an hour, or for hours, ends as one that stayed awake', async () => {
  for (const [name, from, to, end] of [
    ['inside the hour', clockTime(10, 32, 12), clockTime(10, 47, 39), clockTime(10, 50)],
    ['across an hour\'s end', clockTime(10, 50, 7), clockTime(11, 12, 24), clockTime(11, 15)],
    ['several hours', clockTime(10, 32, 12), clockTime(13, 5, 14), clockTime(13, 8)],
  ] as const) {
    const slept = await night([[from, to]], end);
    await agree(slept, end, name);
    assert.ok(slept.words.length > 0 && Math.min(...slept.words.map(w => w[0])) <= from && Math.max(...slept.words.map(w => w[1])) >= to, `${name}: the page is told of the whole stretch`);
  }
});

test('a page that sleeps again after it woke, and while it still reads what it missed, misses nothing and reads one stretch at a time', async () => {
  const end = clockTime(11, 15);
  await agree(await night([[clockTime(10, 25, 3), clockTime(10, 33, 44)], [clockTime(10, 41, 10), clockTime(10, 58, 9)], [clockTime(11, 1, 22), clockTime(11, 11, 34)]], end), end, 'three sleeps');
  // Each answer takes seven seconds: asleep again before the first is in, and again before the last minutes are.
  const slow = await night([[clockTime(10, 32, 12), clockTime(10, 47, 39)], [clockTime(10, 47, 48), clockTime(10, 53, 19)], [clockTime(10, 54, 2), clockTime(11, 11, 4)]], end, { takes: 7_000 });
  await agree(slow, end, 'asleep while it reads');
  assert.equal(slow.most, 1, 'one reading at a time');
});

test('a page that slept while its recordings were still being read has what it missed too', async () => {
  const end = clockTime(10, 50);
  await agree(await night([[clockTime(10, 20, 11), clockTime(10, 46, 9)]], end, { attached: clockTime(10, 46, 30) }), end, 'asleep as it opened');
});

test('where the service saw it otherwise, the minutes the page was awake for stay its own, those it slept through are the service\'s, and no order counts twice', async () => {
  // Its fills reach it over other connections: every order a millisecond later, and twice the volume by price.
  const files = structuredClone(service).map(({ hour, columns, rows }) => ({ hour, columns, rows: { ...rows, prints: rows.prints.map(p => ({ ...p, t: p.t + 1 })), footprint: rows.footprint.map(r => ({ ...r, bins: r.bins.map(([bin, buy, sell, ...counts]) => [bin, 2 * buy, 2 * sell, ...counts] as typeof r.bins[number]) })) } }));
  const end = clockTime(10, 59), sleeps = [[clockTime(10, 32, 12), clockTime(10, 40, 39)], [clockTime(10, 46, 20), clockTime(10, 54, 14)]] as const;
  const slept = await night(sleeps, end, { files }), whole = await stayed(end);
  const volume = (engine: Engine, t: number): number => { let sum = 0; for (const bar of engine.footprint(IDS[0]!, MIN, t, t + MIN, 0).bars) for (const row of bar.rows) sum += row[1] + row[2]; return sum; };
  const prints = (said: Record<string, unknown>, t: number): number[] => (said.prints as Print[]).filter(p => p.t >= t && p.t < t + MIN).map(p => p.usd);
  let doubled = 0, own = 0, orders = 0;
  for (let t = OPENED; t < Math.floor(end / MIN) * MIN; t += MIN) {
    const touched = sleeps.some(([from, to]) => t + MIN > from && t < to), mine = volume(slept.engine, t), theirs = volume(whole.engine, t);
    assert.ok(Math.abs(mine - (touched ? 2 : 1) * theirs) < 1e-6 * theirs, `${new Date(t).toISOString().slice(11, 16)}: ${mine} against ${theirs}`);
    if (touched) doubled++; else own++;
    assert.deepEqual(prints(slept.said, t), prints(whole.said, t), `the large orders of ${new Date(t).toISOString().slice(11, 16)}`);
    orders += prints(slept.said, t).length;
  }
  assert.ok(doubled === 18 && own > 10 && orders > 50, `${doubled} ${own} ${orders}`);
  assert.equal(difference(slept.said.flow, whole.said.flow, true), null);
  for (const list of seconds(slept.said)) assert.ok(list.slice(1, -1).every(s => s === 60));
});

test('a short stall, or a hidden page whose timers run once a minute, reads nothing', async () => {
  const from = clockTime(10, 32, 12), stalled = await night([[from, from + MISSED_MS - 5_000]], clockTime(10, 40));
  assert.deepEqual(stalled.asked, []);
  assert.ok(seconds(stalled.said)[0]!.slice(1).some(s => s < 60), 'the stall is a gap in the record all the same');
  const hidden = await night([], clockTime(10, 50), { beat: now => now >= clockTime(10, 25) && now < clockTime(10, 45) ? MIN : 1_000 });
  assert.deepEqual(hidden.asked, []);
});

test('a line that comes back a while after the page is asked again; a service that stays away is asked when the page is next looked at', async () => {
  const end = clockTime(10, 52), sleep = [clockTime(10, 32, 12), clockTime(10, 47, 39)] as const;
  let tries = 0;
  await agree(await night([sleep], end, { down: () => ++tries <= 3 }), end, 'the fourth try');
  const away = (now: number): boolean => now < clockTime(10, 49);
  const without = await night([sleep], end, { down: away });
  assert.deepEqual(without.asked, []);
  assert.ok(seconds(without.said)[0]!.slice(33, 47).every(s => s === 0), 'the hole stays one, and says so');
  await agree(await night([sleep], end, { down: away, then: [[clockTime(10, 49, 30), ({ refill }) => refill.again()]] }), end, 'looked at again');
});

test('a page back from the background asks its venues for the trades it missed as well: whichever comes first, none counts twice', async () => {
  const end = clockTime(10, 52), sleep = [clockTime(10, 32, 12), clockTime(10, 47, 39)] as const;
  // The first market's own trade history, by id or by time.
  const history: { a: string; p: number; q: number; T: number; m: boolean }[] = [];
  for (let t = clockTime(10, 30); t <= end; t += 1_000) traded({ venues: [{ id: 'binance', trade: x => history.push({ a: x.tradeId, p: x.price, q: x.amount, T: x.t, m: x.side === 'sell' }) }] }, t);
  history.sort((a, b) => a.T - b.T);
  for (const first of ['the venue', 'the service'] as const) {
    let recovered!: () => void, asked!: () => void, report: { recoveredMs: number }[] = [], done: Promise<unknown> = Promise.resolve(), pages = 0;
    const venueIn = new Promise<void>(resolve => { recovered = resolve; }), venueAsked = new Promise<void>(resolve => { asked = resolve; });
    let refilled: Promise<unknown> = Promise.resolve();
    const slept = await night([sleep], end, {
      takes: 5_000, hold: first === 'the venue' ? venueIn : venueAsked,
      venueHistory: async ({ url }) => {
        const query = new URL(url).searchParams, id = query.get('fromId'), from = id === null ? history.findIndex(r => r.T >= Number(query.get('startTime'))) : history.findIndex(r => r.a === id);
        pages++; asked();
        if (first === 'the service') await refilled;
        return { ok: true, status: 200, body: history.slice(from, from + 1_000).filter(r => r.T <= Date.now()) };
      },
      then: [[sleep[1] + 2_000, ({ engine, refill }) => { refilled = refill.idle; done = engine.recover({ ids: [IDS[0]!], windows: [{ from: clockTime(10, 0), to: end }] }).then(r => { report = r.instruments; recovered(); }); }]],
      last: () => done,
    });
    assert.ok(pages > 0 && report[0]!.recoveredMs > 14 * MIN, `${first}: ${pages} pages, ${report[0]!.recoveredMs} ms`);
    const whole = await stayed(end);
    for (const key of ['minutes', 'footprint', 'both', 'flow', 'prints', 'printSums', 'absorption', 'areas', 'profile', 'sizes', 'liquidations', 'oi']) assert.equal(difference(slept.said[key], whole.said[key], true), null, `${first} first: ${key}`);
    assert.deepEqual(seconds(slept.said), seconds(whole.said));
  }
});

test('the minutes the service had not written yet as the page opened come with the first sleep in that hour, on a phone as on a computer', async () => {
  const end = clockTime(10, 48), whole = await stayed(end);
  for (const share of [Infinity, 1_000_000]) {
    const page = await night([[clockTime(10, 32, 12), clockTime(10, 38, 14)]], end, { share, readTo: OPENED - 2 * MIN });
    for (const key of Object.keys(whole.said)) assert.equal(difference(page.said[key], whole.said[key], true), null, `a share of ${share}: ${key}`);
  }
});

test('a piece of an order that a venue sent again as the page opened gives way to the whole order', async () => {
  const end = clockTime(10, 48), t = OPENED - 7_500, whole = await stayed(end), at = (said: Said): Print[] => stored(said.stores, 'prints').filter(row => row.t === t) as unknown as Print[];
  assert.deepEqual(at(whole).map(p => [p.id, Math.round(p.usd)]), [[IDS[1], 30_110]], 'the order the service recorded');
  // The page hears nine tenths of it, before its recordings are read; the service had not written that minute as it opened.
  const again: Night['then'] = [[OPENED + 1_000, ({ venues }) => venues[1]!.trade({ tradeId: 'again', side: 'sell', price: 60_220, amount: 0.45, t })]];
  const page = await night([[clockTime(10, 32, 12), clockTime(10, 38, 14)]], end, { readTo: OPENED - 2 * MIN, then: again });
  await agree(page, end, 'an order heard in part');
  const left = await night([], end, { readTo: OPENED - 2 * MIN, then: again });
  assert.deepEqual(at(left).map(p => Math.round(p.usd)), [27_099], 'the piece was taken, and stays where nothing better comes');
});

test('an order the service wrote into the hour after its own is kept when its own hour is read after that one', async () => {
  const end = clockTime(11, 15), files = structuredClone(service), [ten, eleven] = [START, START + HOUR].map(hour => files.find(f => f.hour === hour)!);
  const moved = ten!.rows.prints.splice(ten!.rows.prints.findLastIndex(p => p.t < START + HOUR), 1);
  assert.ok(moved[0]!.t >= START + HOUR - MIN, 'an order of the hour\'s last minute');
  eleven!.rows.prints.unshift(...moved);
  await agree(await night([[clockTime(10, 50, 7), clockTime(11, 12, 24)]], end, { files }), end, 'written an hour later');
});

test('a phone takes the trades it missed within its share, the newest first, and the map, the flow and the rest whole; it reads no further back than its hours', async () => {
  const end = clockTime(13, 8), whole = await stayed(end), share = 3_000;
  const phone = await night([[clockTime(10, 32, 12), clockTime(13, 5, 14)]], end, { share, hours: 3 });
  for (const key of ['minutes', 'pairs', 'quarters', 'flow', 'liquidations', 'oi', 'depth', 'absorption']) assert.equal(difference(phone.said[key], whole.said[key], true), null, key);
  const held = seconds(phone.said)[0]!, first = held.findIndex((s, m) => m > 40 && s === 60);
  assert.ok(first > 60 && first < 180 && held.slice(first, -1).every(s => s === 60) && held.slice(34, first).every(s => s === 0), `the trades from minute ${first} on, and no word of any before`);
  assert.ok(phone.work <= share * 1.1 && phone.work > share / 2 && whole.work > share * 1.5, `${phone.work} held, ${whole.work} on a page that has it all`);
  // Two hours: nothing before eleven o'clock is asked for.
  const two = await night([[clockTime(10, 32, 12), clockTime(13, 5, 14)]], end, { share, hours: 2 });
  assert.deepEqual([...new Set(two.asked)].sort(), ['11', '12', '13', 'latest']);
  // However often it wakes with its share spent, its sleeps bring half a share past it at most.
  const often = await night(Array.from({ length: 10 }, (_, i) => [clockTime(10, 25, 12) + i * 16 * MIN, clockTime(10, 38, 14) + i * 16 * MIN] as const), end, { share: 600, hours: 3 });
  for (const key of ['minutes', 'flow', 'liquidations', 'oi', 'depth', 'absorption']) assert.equal(difference(often.said[key], whole.said[key], true), null, `ten sleeps: ${key}`);
  assert.ok(often.work < whole.work * 0.75, `${often.work} held after ten sleeps, ${whole.work} on a page that has it all`);
  assert.deepEqual([[300_000, 100_000, 0], [300_000, 290_000, 0], [300_000, 700_000, 0], [300_000, 700_000, 120_000], [300_000, 700_000, 150_000], [300_000, 700_000, 400_000]].map(([s, h, b]) => refillWork(s!, h!, b!)), [200_000, 50_000, 50_000, 30_000, 0, 0]);
  assert.equal(refillWork(Infinity, 5e6, 5e6), Infinity);
});
