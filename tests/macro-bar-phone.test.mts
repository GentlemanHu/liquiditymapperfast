// The coin on a phone's bar: the phone's own list, unseen, over the live view's coin key, which says the coin that is shown.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, FakePage } from './fake-dom.mts';
import { startDevice } from '../src/app/device.ts';
import { MacroBar, type BarHost } from '../src/app/macro/bar.ts';
import { GAUGE_LOOK } from '../src/app/macro/meter.ts';
import { MACRO_COINS, MacroStore, type MacroCoin } from '../src/app/macro/state.ts';
import { PALETTES } from '../src/app/theme.ts';

/** A page as wide and high as that, under a finger or a mouse. */
function device(w: number, h: number, finger: boolean, run: () => void): void {
  const pg = new FakePage(), done = pg.install(), proto = FakeElement.prototype as unknown as Record<string, unknown>, g = globalThis as Record<string, unknown>, had = new Map<string, unknown>(), put = (name: string, v: unknown): void => { had.set(name, g[name]); g[name] = v; };
  put('innerWidth', w); put('innerHeight', h); put('screen', {}); put('Option', function option(text: string, value: string) { const o = new FakeElement('OPTION'); o.textContent = text; o.value = value; return o; });
  const media = (query: string): object => ({ matches: finger && query.includes('coarse'), addEventListener() { /* it stays as it is */ }, removeEventListener() { /* - */ } }), window = g.window as Record<string, unknown>;
  put('matchMedia', media); window.matchMedia = media; window.addEventListener ??= () => { /* never turned or resized */ }; startDevice();
  // What is painted goes nowhere.
  proto.getContext = () => new Proxy({}, { get: () => () => ({}), set: () => true });
  try { run(); } finally { delete proto.getContext; for (const [name, v] of had) if (v === undefined) delete g[name]; else g[name] = v; done(); }
}
function bar(first: MacroCoin): { root: FakeElement; bar: MacroBar; asked: MacroCoin[]; show: (coin: MacroCoin) => void } {
  const store = new MacroStore(), asked: MacroCoin[] = [], still = (): void => { /* not asked for here */ }; let coin = first;
  const host = { state: () => store.state, set: still, palette: () => PALETTES.daylight, coin: () => coin, setCoin: (c: MacroCoin) => { asked.push(c); }, knob: () => document.createElement('span'), span: still, spanNow: () => 'all', reading: () => null, look: () => GAUGE_LOOK, dayWords: () => '', hover: still, sayAll: still, open: still,
    catalogue: still, toggleReplay: still, replaying: () => false, valueFold: () => false, foldMenu: still, costMenu: still, marksMenu: still, magnetMenu: still, toggleDraw: still, drawing: () => false, myData: still, guide: still, tour: still, picture: still, appearance: still, compass: () => null, turnCompass: still, compassCard: still, all: () => null, turnAll: still } satisfies BarHost;
  const made = new MacroBar(host); return { root: made.root as unknown as FakeElement, bar: made, asked, show: c => { coin = c; made.sync(); } };
}

test('the phone\'s list lies over the coin key, one of them for the eye and one for everything else', () => device(412, 892, true, () => {
  const { root } = bar('BTC'), box = root.querySelector('.mc-coin')!, list = box.querySelector('select')!, face = box.querySelector('.coin-btn')!; assert.equal(root.querySelectorAll('select').length, 1);
  assert.equal(face.textContent, 'BTC'); assert.equal(face.getAttribute('aria-hidden'), 'true'); assert.equal(face.tabIndex, -1, 'the keyboard comes to the list alone'); assert.equal(list.getAttribute('aria-label'), 'Coin'); assert.equal(list.value, 'BTC');
  assert.deepEqual(list.querySelectorAll('option').map(o => o.value), [...MACRO_COINS]);
}));

test('a coin chosen in the list is asked for, and the key says it once it is shown', () => device(412, 892, true, () => {
  const { root, asked, show } = bar('BTC'), list = root.querySelector('select')! as FakeElement & { onchange(): void }; list.value = 'ETH'; list.onchange(); assert.deepEqual(asked, ['ETH']); assert.equal(root.querySelector('.coin-btn')!.textContent, 'BTC', 'not before it is there');
  show('ETH'); assert.equal(root.querySelector('.coin-btn')!.textContent, 'ETH'); assert.equal(root.querySelector('select')!.value, 'ETH'); show('SOL'); assert.equal(root.querySelector('.coin-btn')!.textContent, 'SOL');
}));

test('a computer\'s bar has a key for every coin and no list', () => device(1600, 900, false, () => {
  const { root } = bar('BTC'); assert.equal(root.querySelectorAll('select').length, 0); assert.equal(root.querySelectorAll('.mc-coin').length, 0); const keys = root.querySelectorAll('button').map(b => b.textContent); for (const c of MACRO_COINS) assert.ok(keys.includes(c), c);
}));
