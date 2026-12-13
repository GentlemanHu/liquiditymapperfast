import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { circlesOf, GroupCircles } from '../src/app/positions/group-circles.ts';
import { dotShown, type CircleGroup } from '../src/app/positions/model.ts';
import { DOT_GROUP } from '../src/app/positions/format.ts';
import { legendSentence, legendTitle, positionsLegend } from '../src/app/positions/legend.ts';
import { flowLanes, inLane, laneAt, laneBoxes } from '../src/app/live-lanes.ts';
import type { LiveFlowPick } from '../src/app/live-flows.ts';

const MIN = 60_000, T = 1_790_000_000_000 - 1_790_000_000_000 % MIN;
const band = (index: number, split: 'pnl' | 'size' = 'pnl'): LiveFlowPick => ({ kind: 'band', split, key: `${split}${index}`, index });
const OTHER: LiveFlowPick = { kind: 'other', split: 'pnl' }, PLUS: LiveFlowPick = { kind: 'preset', group: 'profitable' }, MINUS: LiveFlowPick = { kind: 'preset', group: 'losing' }, ALL: LiveFlowPick = { kind: 'preset', group: 'all' };
const source = (path: string): string => fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

test('the four lanes light their own circles; the eight groups, by profit or by account size, none', () => {
  assert.deepEqual(flowLanes(false, 'pnl', false).map(lane => circlesOf(lane.pick)), ['profitable', 'losing', 'all', 'unlabelled'], 'the lanes as the pane draws them');
  assert.deepEqual([PLUS, MINUS, ALL, OTHER].map(circlesOf), ['profitable', 'losing', 'all', 'unlabelled']);
  for (const split of ['pnl', 'size'] as const) for (let i = 0; i < 8; i++) assert.equal(circlesOf(band(i, split)), null, `${split} ${i}`);
  assert.equal(circlesOf({ kind: 'other', split: 'size' }), null, 'a circle says nothing of the size of the account');
  assert.equal(circlesOf(null), null);
});

test('+PnL, −PnL and Unlabelled add up to Everyone among the circles, as among the lanes: each circle in exactly one', () => {
  const codes = Object.values(DOT_GROUP), parts: CircleGroup[] = ['profitable', 'losing', 'unlabelled'];
  for (const code of codes) { assert.ok(dotShown(code, 'all')); assert.equal(parts.filter(g => dotShown(code, g)).length, 1, `${code}`); }
  for (const g of [...parts, 'all'] as const) assert.equal(dotShown(0, g), false);
});

test('what is pointed at goes before what is held; one of the eight pointed at leaves the held circles lit', () => {
  const c = new GroupCircles();
  assert.equal(c.say(null), false); assert.equal(c.group, null);
  assert.equal(c.say({ pick: PLUS }), true); assert.equal(c.group, 'profitable');
  assert.equal(c.say({ pick: PLUS }), false, 'the same lane at every frame draws nothing again');
  assert.equal(c.say({ pick: MINUS }, { pick: PLUS }), true); assert.equal(c.group, 'losing');
  assert.equal(c.say(null, { pick: PLUS }), true); assert.equal(c.group, 'profitable', 'back to the one held');
  assert.equal(c.say({ pick: band(2) }, { pick: PLUS }), false); assert.equal(c.group, 'profitable');
  assert.equal(c.say(null, { pick: band(2) }), true); assert.equal(c.group, null, 'a group locked has no circles of its own');
  assert.equal(c.say(null, null), false);
});

test('the bar read is told apart from the circles: moving along a lane asks for the pointer\'s layer alone', () => {
  const c = new GroupCircles(), bar = { from: T, to: T + MIN }, next = { from: T + MIN, to: T + 2 * MIN }; let bars = 0; c.onBar = () => { bars++; };
  assert.equal(c.say({ pick: PLUS, bar }), true); assert.deepEqual([c.bar, bars], [{ ...bar, held: false }, 1]);
  assert.equal(c.say({ pick: PLUS, bar: next }), false, 'the same circles'); assert.deepEqual([c.bar, bars], [{ ...next, held: false }, 2]);
  assert.equal(c.say({ pick: PLUS, bar: { ...next } }), false); assert.equal(bars, 2, 'the same bar says nothing');
  // Clicked: the same bar, now with its edges; another lane pointed at meanwhile is read in it, its own circles lit.
  assert.equal(c.say(null, { pick: PLUS, bar: next, held: true }), false); assert.deepEqual([c.bar, bars], [{ ...next, held: true }, 3]);
  assert.equal(c.say({ pick: ALL, bar: next, held: true }, { pick: PLUS, bar: next, held: true }), true); assert.deepEqual([c.group, c.bar?.held, bars], ['all', true, 3]);
  assert.equal(c.say(null), true); assert.deepEqual([c.group, c.bar, bars], [null, null, 4]);
});

test('the legend over a lane\'s circles: whose they are, and that they are not the orders; no shorter than at rest', () => {
  assert.equal(legendTitle('unlabelled'), 'Unlabelled traders\' BTC positions, at average entry price and opening time');
  for (const group of ['profitable', 'losing', 'all', 'unlabelled'] as const) assert.equal(legendSentence(group, true), 'These are positions still open, not the market orders in the pane.');
  assert.ok(legendSentence('profitable').startsWith('+PnL: traders in profit'), 'at rest as before');
  const ctx = { font: '', measureText: (s: string) => ({ width: s.length * 6 }) } as unknown as CanvasRenderingContext2D;
  const palette = { bid: '#00e5c0', ask: '#ff4d5a', text: '#e6e6e6', muted: '#8a8a8a' } as unknown as Parameters<typeof positionsLegend>[1]['palette'];
  const rest = positionsLegend(ctx, { room: 1_400, palette, group: 'profitable' }), lit = positionsLegend(ctx, { room: 1_400, palette, group: 'profitable', lanes: true });
  assert.notEqual(rest, lit, 'laid out apart, though of one group');
  assert.match(source('src/app/positions/positions.ts'), /height: Math\.max\(lit\.height, rest\.height\)/);
});

test('the circles at rest go while a lane lights another group\'s, and only circles drawn make the marks over them step back', () => {
  const layer = source('src/app/positions/layer.ts');
  assert.match(layer, /ctx\.globalAlpha = !active \? 1 : active\.group === undefined \? DIMMED : 0;/);
  assert.match(layer, /\|\$\{active\.group \?\? ''\}`;/, 'another lane\'s circles are another picture');
  assert.match(layer, /group: active\.group \?\? o\.group, palette: o\.palette, lit: true/);
  assert.match(layer, /this\.lit = lit\.at !== null;/);
  assert.match(source('src/app/positions/positions.ts'), /get circlesLit\(\): boolean \{ return this\.drawn && this\.#lane !== null && this\.layer\.lit; \}/);
});

test('while circles are lit the trade bubbles, the squares and the liquidations step back, without their figures, and a circle answers the pointer before them', () => {
  const pane = source('src/app/panes/heat-pane.ts'), part = (from: string, to: string): string => pane.slice(pane.indexOf(from), pane.indexOf(to, pane.indexOf(from)));
  assert.match(pane, /const back = this\.#back = this\.circlesLit\?\.\(\) === true \? STEP_BACK : 1;/);
  const order = ['this.positionsLayer?.(ctx, pw, ph);', 'this.#paintBubbles(ctx, state, pw, ph);', 'this.#paintLiquidations(ctx, state, pw, ph);', 'this.#paintAbsorption(ctx, state, pw, ph);'].map(call => pane.indexOf(call));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1]!)), `the circles first, then what stands over them, in the same frame: ${order}`);
  for (const [from, to, figures] of [['  #paintAbsorption(', '  /** The threshold each venue', /s\.volume && back === 1/], ['  #paintLiquidations(', '  /** The drawn liquidation', /s\.labels && back === 1/]] as const) {
    const painter = part(from, to);
    assert.match(painter, /back = this\.#back/); assert.match(painter, figures);
    for (const [, alpha] of painter.matchAll(/globalAlpha = ([^;]+);/g)) assert.match(alpha!, /back/, `${from} ${alpha}`);
  }
  assert.match(pane, /const absorbed = [^;]*&& !litHere \? this\.#absorptionAt/); assert.match(pane, /const forced = [^;]*&& !litHere \? this\.#diamondAt/);
});

test('nothing in Market orders or Groups lights a trade bubble', () => {
  for (const f of ['src/app/panes/heat-pane.ts', 'src/app/panes/positions-pane.ts', 'src/app/positions/groups-panel.ts', 'src/app/positions/positions.ts', 'src/app/main.ts']) {
    assert.doesNotMatch(source(f), /group-bubbles|GroupBubbles|bubblesLit|\blitNote\b|ensureMinutes/, f);
  }
  assert.ok(!fs.existsSync('src/app/positions/group-bubbles.ts'));
});

test('a click in Market orders: the lane it is on and the bar, let go everywhere together', () => {
  const pane = source('src/app/panes/positions-pane.ts');
  assert.match(pane, /heldOpen = lock \?\? laneById\(this\.#solo\)\?\.pick \?\? null, kept = clickedPick \?\? heldOpen;/);
  assert.match(pane, /this\.#moCell = this\.#moPin === null \? null : lane;/);
  for (const line of pane.split('\n').filter(l => /this\.#moPin = null/.test(l))) assert.match(line, /this\.#moCell = null/, line.trim());
  assert.match(pane, /t !== pinned\.t \? \(clicked \? 0\.3 : 0\.45\) : clicked && clicked\.id !== id \? 0\.3 : 1/);
  // Esc lets go of a lane shown alone and of the name it was pressed by, which keeps the keyboard when the names are made again.
  assert.match(pane, /this\.#solo = this\.#named = this\.#focused = null; this\.#laneKey = '';/); assert.match(pane, /if \(!this\.#laying && this\.#focused !== id\)/);
  assert.match(pane, /const dark = kept && !circlesOf\(kept\) \? t\('The circles on the chart only tell/, 'one of the eight held says why no circle lights');
  // The map shades the bar with no pointer on the page: drawn with the pointer's layer of every full drawing, its edges once clicked.
  const map = source('src/app/panes/heat-pane.ts');
  assert.match(map, /this\.#paintPaneBar\(ctx, ph\);/); assert.match(map, /if \(bar\.held\) \{/);
});

test('the lane a height is of: the nearest, so the hairline between two never goes dark', () => {
  const boxes = laneBoxes(120, 4, flowLanes(false, 'pnl', false));
  assert.equal(laneAt([], 10), -1);
  boxes.forEach((b, i) => { assert.equal(laneAt(boxes, b.mid), i); assert.equal(laneAt(boxes, b.y0), i); });
  for (let y = -20; y < 160; y += 0.5) assert.notEqual(laneAt(boxes, y), -1, `${y}`);
  assert.deepEqual([laneAt(boxes, -20), laneAt(boxes, 500)], [0, boxes.length - 1]);
});

test('the rows of a lane: itself, or +PnL\'s and −PnL\'s four; none picked out of Everyone', () => {
  const of = (lane: LiveFlowPick): number[] => Array.from({ length: 8 }, (_, i) => i).filter(i => inLane(lane, band(i)));
  assert.deepEqual([of(PLUS), of(MINUS), of(ALL), of(band(6))], [[0, 1, 2, 3], [4, 5, 6, 7], [], [6]]);
  assert.ok(inLane(OTHER, OTHER) && !inLane(PLUS, OTHER) && !inLane(PLUS, band(0, 'size')), 'a size band is of no profit lane');
});
