// The messages that come while the page is closed, as a tab knows and changes them (src/app/away/away.ts), against a server and a browser made up here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AwayApi, type Ask, type AwayKind } from '../src/app/away/api.ts';
import { ASK_MS, Away, AWAY_KEY, LEAVE_MS, readKept, SLOW_MS } from '../src/app/away/away.ts';
import type { AwayBrowser, NoAddress, Told } from '../src/app/away/browser.ts';

const START = Date.UTC(2026, 4, 6, 9), DAY = 86_400_000, LINK = 'https://t.me/SomeTestBot?start=abc';
/** What waits on the timers and the answers of these tests. */
const settle = async (): Promise<void> => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

class Clock {
  now = START; #due: { at: number; then: () => void }[] = [];
  later = (ms: number, then: () => void): (() => void) => { const one = { at: this.now + ms, then }; this.#due.push(one); return () => { this.#due = this.#due.filter(d => d !== one); }; };
  get waiting(): number { return this.#due.length; }
  async go(ms: number): Promise<void> { const end = this.now + ms; for (;;) { const next = this.#due.filter(d => d.at <= end).sort((a, b) => a.at - b.at)[0]; if (!next) break; this.now = next.at; this.#due = this.#due.filter(d => d !== next); next.then(); await settle(); } this.now = end; }
}
interface Place { id: string; kind: 'push' | 'telegram'; rings: AwayKind[]; lang: string; since: number; rang: number | null }
class Server {
  may: AwayKind[] = ['argus', 'compass']; places: Place[] = []; asked: { path: string; body: Record<string, unknown> | undefined; pass: string | null; leaving: boolean }[] = []; there = true; up = true; example = 'sent'; until = 600_000; #n = 0;
  /** An answer is held back until this is called. */
  hold: Promise<void> | null = null;
  constructor(private clock: Clock) {}
  of(path: string): typeof this.asked { return this.asked.filter(a => a.path === path); }
  chat(rings: AwayKind[] = ['argus']): Place { const place: Place = { id: `t${++this.#n}`, kind: 'telegram', rings, lang: 'en', since: START - START % DAY, rang: null }; this.places.push(place); return place; }
  ask: Ask = async (path, pass, raw, leaving) => {
    const body = raw as Record<string, unknown> | undefined; this.asked.push({ path, body, pass, leaving }); await this.hold; if (!this.up) return null; const one = this.places.find(p => p.id === body?.id), state = { now: this.clock.now, rings: this.may, push: 'KEY', telegram: 'SomeTestBot', looked: { argus: this.clock.now - 5_000 }, ways: this.places.map(p => ({ ...p, rings: [...p.rings] })) };
    if (path === '/off') { this.places = this.places.filter(p => p !== one); return { status: 200, body: { ok: true } }; }
    if (pass === null || !this.there) return { status: 404, body: { error: 'not_found' } };
    if (path === '') return { status: 200, body: state };
    if (path === '/telegram') return { status: 200, body: { link: LINK, until: this.clock.now + this.until, now: this.clock.now } };
    if (path === '/push') { const { endpoint } = body!.address as { endpoint: string }, id = `b-${endpoint}`; let place = this.places.find(p => p.id === id); if (!place) this.places.push(place = { id, kind: 'push', rings: [], lang: '', since: START - START % DAY, rang: null }); Object.assign(place, { rings: body!.rings, lang: body!.lang }); return { status: 200, body: { ...state, ways: this.places.map(p => ({ ...p, rings: [...p.rings] })), id } }; }
    if (!one) return { status: 404, body: { error: 'no_such_way' } };
    if (path === '/test') { if (this.example === 'gone') this.places = this.places.filter(p => p !== one); return { status: 200, body: { test: this.example } }; }
    one.rings = body!.rings as AwayKind[]; if (body!.lang) one.lang = body!.lang as string; if (!one.rings.length) this.places = this.places.filter(p => p !== one); return { status: 200, body: { ...state, ways: this.places.map(p => ({ ...p, rings: [...p.rings] })) } };
  };
}
class Browser implements AwayBrowser {
  given: 'default' | 'granted' | 'denied' = 'default'; says: 'granted' | 'denied' | 'dismissed' = 'granted'; endpoint: string | null = null; fails: NoAddress | null = null; forgot = 0; made = 0; heard: ((told: Told) => void) | null = null;
  /** The address is held back until this is called. */
  hold: Promise<void> | null = null;
  can(): 'yes' { return 'yes'; } allowed(): boolean { return this.given === 'granted'; }
  async allow(): Promise<'granted' | 'denied' | 'dismissed'> { if (this.says !== 'dismissed') this.given = this.says; return this.says; }
  async address(key: string): ReturnType<AwayBrowser['address']> { assert.equal(key, 'KEY'); await this.hold; if (this.fails) return { ok: false, why: this.fails }; this.endpoint ??= `e${++this.made}`; return { ok: true, address: { endpoint: this.endpoint, p256dh: 'P', auth: 'A' } }; }
  async addressed(): Promise<boolean> { return this.allowed() && this.endpoint !== null; }
  async forget(): Promise<void> { this.forgot++; this.endpoint = null; }
  listen(then: (told: Told) => void): () => void { this.heard = then; return () => {}; }
}
class Shelf { kept = new Map<string, string>(); getItem(k: string): string | null { return this.kept.get(k) ?? null; } setItem(k: string, v: string): void { this.kept.set(k, v); } removeItem(k: string): void { this.kept.delete(k); } }
interface World { clock: Clock; server: Server; browser: Browser; shelf: Shelf; member: boolean; pass: string | null; lang: string; hidden: boolean }
function world(more: Partial<World> = {}): World & { tab(): Away } {
  const clock = more.clock ?? new Clock(), w = { clock, server: new Server(clock), browser: new Browser(), shelf: new Shelf(), member: true, pass: 'PASS', lang: 'en', hidden: false, ...more } as World;
  return Object.assign(w, { tab: () => new Away({ api: new AwayApi(() => w.pass, w.server.ask, () => clock.now), browser: w.browser, storage: w.shelf, member: () => w.member, pass: () => w.pass, lang: () => w.lang, now: () => clock.now, later: clock.later, hidden: () => w.hidden }) });
}
const kept = (w: World): ReturnType<typeof readKept> => readKept(w.shelf.getItem(AWAY_KEY));

test('nothing is there until the server says so, and that is remembered for the next visit', async () => {
  const w = world(), a = w.tab(); assert.equal(a.there, false); await a.look(); assert.equal(a.there, true); assert.equal(a.may('argus'), true); assert.equal(w.tab().there, true);
  w.server.there = false; await a.look(true); assert.equal(a.there, false); assert.equal(a.state, null); assert.equal(w.shelf.kept.size, 0, 'nothing is left of it');
  const none = world({ pass: null }), b = none.tab(); await b.look(); assert.equal(none.server.asked.length, 0); assert.equal(b.there, false);
  const other = world(); other.server.may = ['compass']; const c = other.tab(); await c.look(); assert.equal(c.may('argus'), false); assert.equal(c.may('compass'), true);
});
test('a panel that is written again and again asks once; no answer is said, and what was known stands', async () => {
  const w = world(), a = w.tab(); await Promise.all([a.look(), a.look()]); await a.look(); assert.equal(w.server.asked.length, 1); await w.clock.go(3_000); w.server.up = false; await a.look(); assert.equal(a.silent, true); assert.ok(a.state); w.server.up = true; await a.look(true); assert.equal(a.silent, false);
});

test('this browser: the question, the address, the server, and an example at once', async () => {
  const w = world(), a = w.tab(), steps: (string | undefined)[] = []; await a.look(); a.tell(() => { const at = a.doing('browser').step?.at; if (at !== steps.at(-1)) steps.push(at); }); await a.turn('browser', 'argus', true);
  assert.deepEqual(steps, ['ask', 'make', undefined]); assert.equal(a.comes('browser', 'argus'), true); assert.equal(a.here('argus'), true); assert.equal(a.here('compass'), false); assert.deepEqual(kept(w), { there: true, id: 'b-e1', kinds: ['argus'], lang: 'en', day: Math.floor(START / DAY) });
  assert.deepEqual(w.server.of('/test').map(t => [t.body, t.leaving]), [[{ id: 'b-e1', ring: 'argus' }, false]]); assert.deepEqual(a.doing('browser').trip, { kind: 'argus', from: START, sent: 0, here: null });
  w.clock.now += 420; w.browser.heard!({ lmf: 'rang', tag: 'argus|5', to: 'argus' }); assert.equal(a.doing('browser').trip!.here, null, 'a real one is not the example'); w.browser.heard!({ lmf: 'rang', tag: 'test|argus', to: 'argus' }); assert.equal(a.doing('browser').trip!.here, 420);
  await a.turn('browser', 'compass', true); assert.deepEqual(w.server.places[0]!.rings, ['argus', 'compass'], 'the second one joins the first'); assert.equal(w.browser.made, 1); assert.equal(a.others.length, 0);
});
test('a browser whose first address takes a while: the page says why, and a press ends the wait', async () => {
  const w = world(), a = w.tab(); let give = (): void => {}; const held = (): void => { w.browser.hold = new Promise(done => { give = done; }); }; held(); await a.look();
  const first = a.turn('browser', 'argus', true); await settle(); assert.equal(a.doing('browser').step?.at, 'make'); await w.clock.go(SLOW_MS); assert.equal(a.doing('browser').step?.at, 'slow'); await a.turn('browser', 'argus', false); assert.equal(a.doing('browser').step, null);
  give(); await first; assert.equal(a.comes('browser', 'argus'), false, 'left is left'); assert.equal(w.server.of('/push').length, 0);
  held(); const second = a.turn('browser', 'argus', true); await settle(); give(); await second; assert.equal(a.comes('browser', 'argus'), true); await w.clock.go(SLOW_MS); assert.equal(a.doing('browser').step, null, 'nothing is slow once it is there');
});
test('a browser that says no: the switch stays off, and it says why', async () => {
  for (const [set, why] of [[(b: Browser) => { b.says = 'denied'; }, 'denied'], [(b: Browser) => { b.says = 'dismissed'; }, 'dismissed'], [(b: Browser) => { b.fails = 'brave'; }, 'brave'], [(b: Browser) => { b.fails = 'service'; }, 'service']] as const) {
    const w = world(), a = w.tab(); set(w.browser); await a.look(); await a.turn('browser', 'argus', true); assert.deepEqual(a.doing('browser'), { step: null, trip: null, problem: { kind: 'argus', why }, connected: null }); assert.equal(a.comes('browser', 'argus'), false); assert.equal(w.server.places.length, 0); assert.equal(kept(w).id, null);
  }
  const w = world(), a = w.tab(); await a.look(); w.server.up = false; await a.turn('browser', 'argus', true); assert.equal(a.doing('browser').problem?.why, 'unreachable'); w.server.up = true; await a.turn('browser', 'argus', true); assert.equal(a.comes('browser', 'argus'), true); assert.equal(a.doing('browser').problem, null);
});
test('switching off: one of two leaves the other, the last takes the address back', async () => {
  const w = world(), a = w.tab(); await a.look(); await a.turn('browser', 'argus', true); await a.turn('browser', 'compass', true); await a.turn('browser', 'argus', false); assert.deepEqual(kept(w).kinds, ['compass']); assert.equal(w.browser.forgot, 0); assert.equal(a.comes('browser', 'compass'), true);
  await a.turn('browser', 'compass', false); assert.equal(w.browser.forgot, 1); assert.equal(w.server.places.length, 0); assert.deepEqual([kept(w).id, kept(w).kinds], [null, []]); assert.equal(a.lost, false, 'that is no loss');
  await a.turn('browser', 'argus', true); w.server.up = false; await a.turn('browser', 'argus', false); assert.equal(a.comes('browser', 'argus'), true, 'it is still on: the server was not reached'); assert.equal(a.doing('browser').problem?.why, 'unreachable');
});
test('a press while something is under way ends it, and its answer changes nothing any more', async () => {
  const w = world(), a = w.tab(); await a.look(); let go = (): void => {}; w.server.hold = new Promise<void>(done => { go = done; }); const turning = a.turn('browser', 'argus', true); await settle(); assert.equal(a.doing('browser').step?.at, 'make');
  await a.turn('browser', 'argus', true); assert.equal(a.doing('browser').step, null); w.server.hold = null; go(); await turning; assert.equal(kept(w).id, null); assert.equal(w.server.of('/test').length, 0);
});
test('the other kind switched on while the browser still asks comes with the first', async () => {
  const w = world(), a = w.tab(); await a.look(); let go = (): void => {}; const asks = new Promise<void>(done => { go = done; }), allow = w.browser.allow.bind(w.browser); w.browser.allow = async () => { await asks; return allow(); };
  const first = a.turn('browser', 'argus', true), second = a.turn('browser', 'compass', true); assert.equal(a.doing('browser').step?.kind, 'compass'); go(); await Promise.all([first, second]); assert.deepEqual(w.server.places.map(p => p.rings), [['argus', 'compass']]); assert.equal(w.server.of('/push').length, 1);
});

test('a chat: a link, and Start is asked after while the tab is in sight', async () => {
  const w = world(), a = w.tab(); await a.look(); await a.turn('telegram', 'argus', true); assert.deepEqual(a.doing('telegram').step, { kind: 'argus', at: 'start', link: LINK, until: START + 600_000 }); assert.deepEqual(w.server.of('/telegram')[0]!.body, { rings: ['argus'], lang: 'en' });
  const asked = (): number => w.server.of('').length, before = asked(); await w.clock.go(3 * ASK_MS); assert.equal(asked(), before + 3); w.hidden = true; await w.clock.go(5 * ASK_MS); assert.equal(asked(), before + 3, 'not while nobody looks');
  w.server.chat(); w.hidden = false; a.back(); await settle(); assert.equal(a.comes('telegram', 'argus'), true, 'whoever comes back sees it at once'); assert.equal(a.doing('telegram').connected, 'argus'); assert.equal(a.doing('telegram').step, null); const then = asked(); await w.clock.go(60_000); assert.equal(asked(), then); assert.equal(w.server.of('/test').length, 0, 'the bot sends its own example');
  await a.turn('telegram', 'compass', true); assert.equal(w.server.of('/telegram').length, 1, 'the second kind needs no other link'); assert.deepEqual(w.server.places[0]!.rings, ['argus', 'compass']); assert.deepEqual(w.server.of('/test').map(t => t.body?.ring), ['compass']);
});
test('a link that ran out is said, and another one can be had', async () => {
  const w = world(), a = w.tab(); await a.look(); w.server.until = 10_000; await a.turn('telegram', 'argus', true); await w.clock.go(9_000); assert.equal(a.doing('telegram').step?.at, 'start'); await w.clock.go(6_000); assert.equal(a.doing('telegram').step?.at, 'late'); assert.equal(w.clock.waiting, 0);
  await a.turn('telegram', 'argus', true); assert.equal(a.doing('telegram').step?.at, 'start'); a.stop('telegram'); assert.equal(a.doing('telegram').step, null); assert.equal(w.clock.waiting, 0, 'and nobody asks any more');
});
test('the other kind switched on while Start is waited for comes with the same chat', async () => {
  const w = world(), a = w.tab(); await a.look(); await a.turn('telegram', 'argus', true); await a.turn('telegram', 'compass', true); assert.deepEqual(w.server.of('/telegram').map(t => t.body?.rings), [['argus'], ['argus', 'compass']]); assert.equal(a.doing('telegram').step?.kind, 'compass'); assert.equal(w.clock.waiting, 1);
});
test('a bot that was blocked meanwhile: the switch goes off, and it says so', async () => {
  const w = world(), place = w.server.chat(), a = w.tab(); await a.look(); assert.equal(a.comes('telegram', 'argus'), true); w.server.places = w.server.places.filter(p => p !== place); await a.turn('telegram', 'compass', true); assert.equal(a.doing('telegram').problem?.why, 'gone'); assert.equal(a.way('telegram'), null);
  const u = world(), c = u.tab(); await c.look(); u.server.example = 'lost'; await c.turn('browser', 'argus', true); assert.equal(c.doing('browser').problem?.why, 'lost'); u.clock.now += 900; u.browser.heard!({ lmf: 'rang', tag: 'test|argus', to: 'argus' });
  assert.equal(c.doing('browser').problem, null, 'it came after all'); assert.equal(c.doing('browser').trip?.here, 900);
  const v = world(); v.server.chat(); v.server.example = 'gone'; const b = v.tab(); await b.look(); b.arm('argus'); b.leave(); await settle(); assert.equal(b.doing('telegram').problem?.why, 'gone'); assert.equal(b.way('telegram'), null);
});

test('the example with the page closed: as the person leaves, or ten seconds later, to every place it comes to', async () => {
  const w = world(), a = w.tab(); await a.look(); await a.turn('browser', 'argus', true); w.server.chat(['argus']); w.server.asked = []; await a.look(true); a.arm('argus'); assert.deepEqual(a.armed, { kind: 'argus', until: w.clock.now + LEAVE_MS }); assert.equal(w.server.of('/test').length, 0); a.leave(); await settle();
  assert.deepEqual(w.server.of('/test').map(t => [t.body?.id, t.leaving]), [['b-e1', true], ['t1', true]]); assert.equal(a.armed, null); a.leave(); await w.clock.go(LEAVE_MS); assert.equal(w.server.of('/test').length, 2, 'once');
  a.arm('argus'); await w.clock.go(LEAVE_MS - 1); assert.equal(w.server.of('/test').length, 2); await w.clock.go(1); assert.deepEqual(w.server.of('/test').slice(2).map(t => t.leaving), [false, false]); a.arm('argus'); a.disarm(); await w.clock.go(LEAVE_MS); assert.equal(w.server.of('/test').length, 4);
  a.arm('compass'); a.leave(); await settle(); assert.equal(w.server.of('/test').length, 4, 'a kind that comes nowhere has no example');
});

test('once a day the address is looked after: one the browser dropped is made again', async () => {
  const w = world(), a = w.tab(); await a.look(); await a.turn('browser', 'argus', true); w.server.asked = []; await a.tend(); assert.equal(w.server.asked.length, 0, 'not twice a day'); w.clock.now += DAY; await w.tab().tend(); assert.deepEqual(w.server.asked.map(q => q.path), ['']); assert.equal(kept(w).day, Math.floor(START / DAY) + 1);
  w.clock.now += DAY; w.browser.endpoint = null; const b = w.tab(); await b.tend(); assert.deepEqual(w.server.places.map(p => [p.id, p.rings]), [['b-e2', ['argus']]], 'the old one is deleted'); assert.equal(kept(w).id, 'b-e2'); assert.equal(b.comes('browser', 'argus'), true);
});
test('what the person took back in the browser is not asked for again: the address goes', async () => {
  const w = world(); const a = w.tab(); await a.look(); await a.turn('browser', 'argus', true); w.clock.now += DAY; w.browser.given = 'denied'; const b = w.tab(); await b.tend(); assert.equal(w.server.places.length, 0); assert.equal(kept(w).id, null); assert.equal(b.comes('browser', 'argus'), false);
});
test('another language is told to the server the next time the page opens', async () => {
  const w = world(), a = w.tab(); await a.look(); await a.turn('browser', 'argus', true); w.lang = 'de'; await w.tab().tend(); assert.equal(w.server.places[0]!.lang, 'de'); assert.equal(kept(w).lang, 'de');
});
test('without the membership nothing goes on ringing: the address is deleted by its name alone', async () => {
  const w = world(), a = w.tab(); await a.look(); await a.turn('browser', 'argus', true); await a.tend(); w.member = false; w.pass = null; await a.tend(); assert.equal(w.server.places.length, 0); assert.equal(w.server.asked.at(-1)!.pass, null); assert.equal(w.browser.forgot, 1); assert.equal(w.shelf.kept.size, 0); assert.equal(a.there, false);
});
test('a place the server has no more is said to be lost, until it is on again', async () => {
  const w = world(), a = w.tab(); await a.look(); await a.turn('browser', 'argus', true); w.server.places = []; await a.look(true); assert.equal(a.lost, true); assert.equal(w.browser.forgot, 1); assert.equal(w.tab().here('argus'), false); await a.turn('browser', 'argus', true); assert.equal(a.lost, false); assert.equal(a.comes('browser', 'argus'), true);
});
test('two tabs of a browser: what one switches on is this browser to the other too', async () => {
  const w = world(), a = w.tab(), b = w.tab(); await a.look(); await b.look(); await a.turn('browser', 'argus', true); await w.clock.go(3_000); await b.look(); assert.equal(b.others.length, 1, 'before it heard of it'); b.reread(); assert.equal(b.others.length, 0); assert.equal(b.comes('browser', 'argus'), true);
});
test('another browser of the member is let go from here', async () => {
  const w = world(), a = w.tab(), phone = world({ clock: w.clock, server: w.server }), p = phone.tab(); phone.browser.endpoint = 'phone'; await p.look(); await p.turn('browser', 'argus', true); await a.look(); assert.deepEqual(a.others.map(o => o.id), ['b-phone']); await a.remove('b-phone'); assert.equal(a.others.length, 0); assert.equal(w.server.places.length, 0); await p.look(true); assert.equal(p.lost, true);
});
test('what is kept is read with care', () => {
  assert.deepEqual(readKept(null), { there: false, id: null, kinds: [], lang: '', day: 0 }); for (const raw of ['{', 'null', '5', '{"id":5,"kinds":"x","day":"y"}']) assert.equal(readKept(raw).id, null); assert.deepEqual(readKept('{"there":true,"id":"x","kinds":["argus","weather"],"lang":"de","day":7}'), { there: true, id: 'x', kinds: ['argus'], lang: 'de', day: 7 });
});
