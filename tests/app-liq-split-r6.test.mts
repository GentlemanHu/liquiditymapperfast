// Sol's review of the two new trader splits (2026-11-27, round 6): the candles start at every drawn column's snapshot; a split of traders says
// when its columns stand on different snapshots; each group whose orders are missing is named; the Liq tab draws a ready left half though
// everyone's file is not there, names the population its summary weighs, and gives three columns' own reason; the open control is drawn
// again on a resize.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LiqLevelsSource, type LiqLevels, type LiqSet } from '../src/app/liq-levels.ts';
import type { LiqAnswer } from '../src/app/liq-history.ts';
import { plusUrls, readLiqLevels, type LiqLevelSettings } from '../src/app/liq-url.ts';
import { liveAsk, splitPair, type LiqView } from '../src/app/liq-view.ts';
import { mapOnlyFor, snapshotGap, splitNotes } from '../src/app/liq-words.ts';
import { clock } from '../src/app/format.ts';
import { BTC } from '../src/shared/coins.ts';

const MIN = 60_000, AS_OF = Date.UTC(2026, 10, 15, 11, 25), LEVELS_URL = 'http://127.0.0.1:8791/v1/btc/liquidations.json', U = plusUrls(LEVELS_URL)!;
const choice = (s: Partial<LiqLevelSettings>): LiqLevelSettings => readLiqLevels({ liq: true, stops: true, takes: false, ...s });

test('the ask names the columns drawn from sets of their own: the +PnL traders\' under +PnL | −PnL and under all three, none otherwise', () => {
  const groups = (v: LiqView[]): string[] => v.map(x => x.group);
  assert.deepEqual(groups(liveAsk(choice({ split: 'pnl' })).also), ['profitable']);
  assert.deepEqual(groups(liveAsk(choice({ split: 'cohorts' })).also), ['profitable']);
  for (const split of ['none', 'kinds', 'groups'] as const) assert.deepEqual(liveAsk(choice({ split })).also, [], split);
});

// The service: everyone's file at AS_OF, the +PnL traders' a snapshot (30 minutes) older, so the −PnL traders have no pair yet.
type Bins = number[][];
const snap = (asOf: number): Record<string, number> => ({ asOf, createdAt: asOf + 35 * MIN, fetchedAt: asOf + 41 * MIN });
const head = { v: 1, coin: 'BTC', venue: 'hyperliquid', attribution: 'Powered by HyperTracker' };
const free = (bins: Bins, asOf: number): Record<string, unknown> => ({ ...head, v: 2, snapshot: { id: 'x', ...snap(asOf), completedAt: asOf }, mark: 100, positions: 10, withLiquidation: 8, longSize: 1, shortSize: 1, step: 10, bins, beyond: { longUsd: 0, shortUsd: 0 } });
const groupsDoc = (bins: Bins, asOf: number): Record<string, unknown> => ({ ...head, snapshot: { id: 'x', ...snap(asOf), completedAt: asOf }, mark: 100, step: 10, groups: { profitable: { positions: 4, withLiquidation: 4, longSize: 1, shortSize: 1, bins, beyond: { longUsd: 0, shortUsd: 0 } } } });
const ALL: Bins = [[7, 0, 150, 0, 0, 3, 0, 100, 0], [12, 0, 0, 0, 300, 0, 4, 0, 200]];
const PROF: Bins = [[7, 0, 50, 0, 0, 1, 0, 50, 0], [12, 0, 0, 0, 100, 0, 1, 0, 100]];

test('the candles start at the earliest snapshot of every column drawn, the +PnL traders\' own set included (Sol r6: before midnight UTC their crossed levels stayed)', async () => {
  const older = AS_OF - 30 * MIN;
  const files: Record<string, LiqAnswer> = { [U.groups]: { status: 200, body: groupsDoc(PROF, older) } };
  const src = new LiqLevelsSource(async url => (url.includes('hyperliquid') ? [] : free(ALL, AS_OF)), () => AS_OF + 45 * MIN, () => LEVELS_URL,
    async url => files[url] ?? { status: 404, body: null }, { pass: () => 'v1.pass.sig', refused: () => {} });
  const froms: number[] = [];
  const ensure = src.candles.ensure.bind(src.candles);
  src.candles.ensure = (target, from, barMs, onLoad) => { froms.push(from); ensure(target, from, barMs, onLoad); };
  const liqOnly = choice({ stops: false, split: 'pnl' }), ask = liveAsk(liqOnly), left = splitPair(liqOnly, true)!.left;
  for (let i = 0; i < 3; i++) { src.ensure(BTC, () => {}, ask.view, ask.right, ask.also); await new Promise(r => setTimeout(r, 0)); }
  assert.equal(src.setOf(left).state, 'ready', 'the +PnL column draws its older snapshot');
  assert.equal(src.right?.levels, null, 'the −PnL traders have no pair: nothing of theirs counts');
  assert.ok(froms.at(-1)! <= older - MIN, `asked from ${new Date(froms.at(-1)!).toISOString()}, the +PnL column stood at ${new Date(older).toISOString()}`);
  // Asked as before the fix (no columns of their own): from everyone's snapshot, after theirs.
  src.ensure(BTC, () => {}, ask.view, ask.right);
  assert.equal(froms.at(-1), AS_OF - MIN);
});

/** A set as the words read it: its group, whether it stands, and when its positions and orders stood. */
const set = (group: LiqView['group'], liq: number | null, orders: number | null = null, ready = true, stops = true): Pick<LiqSet, 'view' | 'state' | 'levels' | 'asOfs'> =>
  ({ view: { liq: true, stops, takes: false, group }, state: ready ? 'ready' : 'loading', levels: ready ? ({} as LiqLevels) : null, asOfs: () => ({ liq, orders }) });

test('the columns of a split of traders on different snapshots say so, each behind the newest by its group and when; nothing where they agree', () => {
  const t0 = AS_OF, t1 = AS_OF - 30 * MIN, t2 = AS_OF - 60 * MIN;
  assert.equal(snapshotGap([set('all', t0), set('profitable', t0), set('losing', t0)]), '');
  assert.equal(snapshotGap([set('all', t0), set('profitable', t1), set('losing', t1)]), `+PnL, −PnL: positions as of ${clock(t1)}`, 'everyone a snapshot ahead');
  assert.equal(snapshotGap([set('profitable', t0), set('losing', t1)]), `−PnL: positions as of ${clock(t1)}`, 'the +PnL traders a snapshot ahead of the rest');
  // Positions and orders apart; the oldest first.
  assert.equal(snapshotGap([set('all', t0, t0), set('profitable', t1, t0), set('losing', t2, t1)]),
    `−PnL: positions as of ${clock(t2)} · +PnL: positions as of ${clock(t1)} · −PnL: stops as of ${clock(t1)}`);
  assert.equal(snapshotGap([set('all', null, t0, true, false), set('losing', null, t1, true, false)]), `−PnL: take profits as of ${clock(t1)}`, 'take profits on alone');
  // A column that does not stand says nothing of when; one standing column has nothing to differ from.
  assert.equal(snapshotGap([set('all', t0), set('losing', t1, null, false)]), '');
});

test('the split column\'s heading: the snapshot words as a warning first, and each group whose orders are missing named once', () => {
  const pair = splitPair(choice({ split: 'pnl' }), true)!;
  assert.deepEqual(splitNotes(pair, false, ['profitable', 'losing'], null, '+PnL, −PnL: positions as of 10:55'), [
    { text: '+PnL, −PnL: positions as of 10:55', role: 'warn' },
    { text: 'Liquidation and stop levels', role: 'name' },
    { text: '+PnL traders\' stops and take profits are not available yet.', role: 'warn' },
    { text: '−PnL traders\' stops and take profits are not available yet.', role: 'warn' },
  ]);
  // The old form: true names the group the split's orders come from, false none.
  assert.equal(splitNotes(pair, false, true).filter(l => l.role === 'warn').length, 1);
  assert.equal(splitNotes(pair, false, false).filter(l => l.role === 'warn').length, 0);
});

test('the map, the stripe and the Liq tab use these; the Liq tab draws a ready left half first and names whose total it weighs; the control is drawn again on a resize', () => {
  const heat = fs.readFileSync('src/app/panes/heat-pane.ts', 'utf8'), tab = fs.readFileSync('src/app/panes/liq-pane.ts', 'utf8'), stripe = fs.readFileSync('src/app/liq-stripe.ts', 'utf8');
  assert.match(heat, /const absent = \[\.\.\.new Set\(held\.filter\(set => set\.ordersAbsent\(\)\)\.map\(set => set\.view\.group\)\)\];/);
  assert.match(heat, /const gap = traderSplit\(pair\.split\) \? snapshotGap\(held\) : '';\n\s+const notes: HeadLine\[\] = splitNotes\(pair, takesShown, absent, stale, gap\)/);
  assert.match(stripe, /return \[head, \.\.\.\(left !== src \? groupNoteParts\(left, times\) : \[\]\), \.\.\.groupNoteParts\(right, times\)\]\.join\(' · '\);/);
  assert.match(tab, /const lset = pair && halves \? leftSet\(src, pair\) : src, lown = lset === src;/);
  assert.match(tab, /if \(\(!s \|\| !levels\) && !rs && !ls\) \{ this\.#empty\(/);
  // Everyone's file missing with only the +PnL half standing: the foot notes each half that stands, never the right half's levels unread
  // (reading them threw: reproduced on the page with everyone's order file blocked, 2026-11-27).
  assert.doesNotMatch(tab, /liqNote\(\{ \.\.\.right, takesState: 'off' \}, right\.view, right\.levels!\.asOf\)/);
  assert.match(tab, /const standing = \[\.\.\.\(!lown && ls && lset\.levels \? \[lset\] : \[\]\), \.\.\.\(rs && right\.levels \? \[right\] : \[\]\)\];/);
  assert.match(tab, /who: trader \? groupName\('all'\) : ''/);
  assert.match(tab, /this\.#within\.textContent = note\?\.who \? `\$\{note\.who\} · \$\{span\}` : span;/);
  assert.match(tab, /first: fallback \? \(columnOnly\(pair!\) \? mapOnlyFor\(\) : narrowFor\(pair!\)\) : ''/);
  assert.match(tab, /return !pair \? null : columnOnly\(pair\) \? mapOnlyFor\(\) : !ladderSplitFits\(this\.#w - AXIS\) \? narrowFor\(pair\) : null;/);
  assert.equal(mapOnlyFor(), 'Three columns on the map only: Everyone');
  assert.match(fs.readFileSync('src/app/levels-control.ts', 'utf8'), /requestAnimationFrame\(\(\) => \{ if \(opened\?\.close === close\) \{ control\.sync\(\); place\(\); \} \}\);/);
});
