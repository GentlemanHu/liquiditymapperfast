import test from 'node:test';
import assert from 'node:assert/strict';
import { netAverageName, netCardLines, netInk, netPct, netSentence, netTableRows, netText } from '../src/app/panes/ls-pane.ts';
import { NET_BAR_MS, netBars, netLean, spreadOf, type NetReading } from '../src/app/hl-net.ts';
import { PALETTES } from '../src/app/theme.ts';
import { tableLines } from '../src/app/panes/pane-table.ts';
import { LAYOUT_KEYS, readSettings } from '../src/app/store.ts';
import { setUnits } from '../src/app/units.ts';

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** 2026-11-15T00:00:00Z. */
const D = 1_794_700_800_000;
/** Made-up figures: the profitable group `pl` long and `ps` short in dollars, the unprofitable `nl` and `ns`. */
const reading = (t: number, pl: number, ps: number, nl: number, ns: number): NetReading => ({ t, pos: { long: pl, short: ps }, neg: { long: nl, short: ns } });
const ink = { text: '#111111', muted: '#777777' };

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string): number => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };

test('the net view\'s ink is a grey on every theme, never its buy or sell colour, and reads on the panel', () => {
  for (const [id, p] of Object.entries(PALETTES)) {
    const c = netInk(p);
    assert.match(c, /^#([0-9a-f]{2})\1\1$/, `${id}: a grey`);
    for (const side of [p.bid, p.ask, p.candleUp, p.candleDown]) assert.notEqual(c.toLowerCase(), side.toLowerCase(), `${id}: not a side's colour`);
    assert.ok(contrast(c, p.panel) >= 3, `${id}: ${c} on ${p.panel} reads (${contrast(c, p.panel).toFixed(2)})`);
  }
  // Terminal's text is its buy colour and Amber's its only hue: the bars are neither.
  assert.notEqual(netInk(PALETTES.terminal!), PALETTES.terminal!.text);
  assert.notEqual(netInk(PALETTES.amber!), PALETTES.amber!.text);
});

test('figures: a signed difference and a group\'s own net named by its side', () => {
  assert.equal(netPct(-0.2), '−20.0%');
  assert.equal(netPct(0.05), '+5.0%');
  assert.equal(netPct(0), '0.0%');
  assert.equal(netText(-0.25), '25.0% net short');
  assert.equal(netText(0.1), '10.0% net long');
  assert.equal(netText(null), '–');
  assert.equal(netAverageName(NET_BAR_MS, true), 'Partial 12-hour average');
  assert.equal(netAverageName(NET_BAR_MS, false), '12-hour average');
  assert.equal(netAverageName(DAY, false), 'Daily average');
});

test('the table\'s difference is the bar drawn, from the same readings as its group rows', () => {
  const readings = [reading(D + HOUR, 100, 300, 300, 100), reading(D + 2 * HOUR, 200, 200, 250, 150), reading(D + 5 * HOUR, 120, 280, 260, 140)];
  const [bar] = netBars(readings, NET_BAR_MS, D + DAY);
  assert.ok(bar);
  const mean = readings.reduce((a, r) => a + spreadOf(r)!, 0) / readings.length;
  assert.ok(Math.abs(bar.value - mean) < 1e-12);
  const rows = netTableRows(bar, null, ink);
  assert.deepEqual(rows.map(r => r[0]!.text), ['+PnL', '−PnL', 'Difference']);
  assert.equal(rows[2]![1]!.text, netPct(bar.value), 'the difference row is the bar');
  assert.equal(rows[0]![1]!.text, netText(bar.pos.own));
  assert.equal(rows[1]![1]!.text, netText(bar.neg.own));
  for (const row of rows) for (const cell of row) assert.ok(!cell.color || cell.color === ink.text || cell.color === ink.muted, 'neutral ink only');
  // Fixed groups: their names and a column of members.
  const fixed = netTableRows(bar, { since: D, members: [1200, 3400], anchorOpen: 900 }, ink);
  assert.deepEqual(fixed.map(r => r[0]!.text), ['+PnL, fixed', '−PnL, fixed', 'Difference']);
  assert.deepEqual(fixed.map(r => r.length), [4, 4, 4]);
  assert.equal(fixed[0]![3]!.text, '1,200');
  // The positions are dollars with their "$" whatever the page's units: a bare figure would read as coins on a page in coins.
  setUnits('coin');
  try {
    const inCoins = netTableRows(bar, null, ink);
    assert.equal(inCoins[0]![2]!.text, '$400', 'the profitable group\'s mean positions, 400 at each reading');
    assert.equal(inCoins[2]![2]!.text, '$800', 'both groups\' positions');
  } finally { setUnits('usd'); }
});

test('the sentence names the leading side: live by the bar, fixed by each group\'s own net', () => {
  const live = (r: NetReading): string => netSentence(netLean(netBars([r], NET_BAR_MS, D + DAY)[0]!, true)!);
  const fixed = (r: NetReading): string => netSentence(netLean(netBars([r], NET_BAR_MS, D + DAY)[0]!, false)!);
  assert.equal(live(reading(D, 100, 300, 300, 100)), 'Profitable wallets held a larger share of the shorts.');
  assert.equal(live(reading(D, 300, 100, 100, 300)), 'Profitable wallets held a larger share of the longs.');
  assert.equal(live(reading(D, 200, 200, 200, 200)), 'Profitable wallets held about the same share of the longs as of the shorts.');
  // Both net short, the profitable group by a fifth of its positions and the unprofitable by three fifths.
  assert.equal(fixed(reading(D, 40, 60, 20, 80)), 'Both groups were net short; the profitable group less so.');
  assert.equal(fixed(reading(D, 20, 80, 40, 60)), 'Both groups were net short; the unprofitable group less so.');
  assert.equal(fixed(reading(D, 80, 20, 60, 40)), 'Both groups were net long; the profitable group more so.');
  assert.equal(fixed(reading(D, 40, 60, 60, 40)), 'The profitable group was net short and the unprofitable group net long.');
});

test('the card: the bar, its groups and the sentence; fixed groups say when they were fixed, in UTC, and a hole says it was not recorded', () => {
  const [bar] = netBars([reading(D + HOUR, 40, 60, 20, 80), reading(D + 3 * HOUR, 40, 60, 20, 80)], NET_BAR_MS, D + 4 * HOUR);
  const live = netCardLines({ bar: bar!, time: D + HOUR, barMs: NET_BAR_MS, live: true, fixed: null, latest: true, gap: null });
  const words = live.map(l => `${l.label ?? ''} ${l.text}`).join('\n');
  assert.match(words, /Partial 12-hour average · 2 readings/);
  assert.match(words, /Difference \+20\.0%/);
  assert.match(words, /Labels follow unrealised profit/);
  // The table carries the sentence; the explanations the help gives stay out of it.
  const carried = tableLines(live).map(l => l.text);
  assert.ok(carried.some(text => /held a larger share/.test(text)));
  assert.ok(!carried.some(text => /Labels follow/.test(text)));
  const fixed = netCardLines({ bar: bar!, time: D + HOUR, barMs: NET_BAR_MS, live: false, fixed: { since: D + 12 * 60_000, members: [10, 30], anchorOpen: 400 }, latest: false, gap: null });
  const said = fixed.map(l => `${l.label ?? ''} ${l.text}`).join('\n');
  assert.match(said, /Groups fixed at .*00:12 UTC/);
  assert.match(said, /10 members/);
  assert.match(said, /\$200 then · \$400 at the anchor/);
  const hole = netCardLines({ bar: null, time: D + HOUR, barMs: NET_BAR_MS, live: false, fixed: { since: D, members: [10, 30], anchorOpen: 400 }, latest: false, gap: { provider: false } });
  assert.ok(hole.some(l => l.text === 'Fixed groups were not recorded'));
  // Where the provider sent no snapshot, the Depth pane's words, with live labels too.
  const quiet = netCardLines({ bar: null, time: D + HOUR, barMs: NET_BAR_MS, live: true, fixed: null, latest: false, gap: { provider: true } });
  assert.ok(quiet.some(l => l.text === 'No data from provider'));
  assert.ok(!quiet.some(l => l.text === 'Fixed groups were not recorded'));
  // A bar with readings that holds a gap too narrow to name on the chart: the card names it, each kind once, the provider first.
  const part = netCardLines({ bar: bar!, time: D + HOUR, barMs: NET_BAR_MS, live: false, fixed: { since: D, members: [10, 30], anchorOpen: 400 }, latest: false, gap: null, within: [{ provider: false }, { provider: true }, { provider: true }] });
  const said2 = part.map(l => l.text);
  assert.equal(said2.filter(s => s === 'No data from provider for part of this bar').length, 1);
  assert.ok(said2.indexOf('No data from provider for part of this bar') < said2.indexOf('Fixed groups were not recorded for part of this bar'));
  assert.ok(!netCardLines({ bar: bar!, time: D + HOUR, barMs: NET_BAR_MS, live: true, fixed: null, latest: false, gap: null, within: [] }).some(l => /part of this bar/.test(l.text ?? '')));
});

test('the view and the groups are saved settings, carried by layouts, the long shares by default', () => {
  assert.ok(LAYOUT_KEYS.includes('lsView') && LAYOUT_KEYS.includes('lsNetGroups'));
  assert.equal(readSettings({}).lsView, 'share');
  assert.equal(readSettings({}).lsNetGroups, 'live');
  assert.equal(readSettings({ lsView: 'net', lsNetGroups: 'fixed' }).lsView, 'net');
  assert.equal(readSettings({ lsView: 'net', lsNetGroups: 'fixed' }).lsNetGroups, 'fixed');
  assert.equal(readSettings({ lsView: 'spread', lsNetGroups: 7 }).lsView, 'share');
  assert.equal(readSettings({ lsView: 'spread', lsNetGroups: 7 }).lsNetGroups, 'live');
});
