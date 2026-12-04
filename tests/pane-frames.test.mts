import test from 'node:test';
import assert from 'node:assert/strict';
import { PaneFrames, type PaneJob } from '../src/app/panes/pane-frames.ts';

/** Turns on a fake clock: `frame()` runs what was scheduled, each job taking its `cost` of the clock; errors are collected, not thrown. */
function turns(budget = 8) {
  let clock = 0, scheduled: (() => void) | null = null, count = 0;
  const log: string[] = [], errors: unknown[] = [];
  const frames = new PaneFrames(budget, () => clock, run => { scheduled = run; return ++count; }, error => { errors.push(error); });
  const job = (name: string, cost: number, first = (): boolean => false): PaneJob => ({ run: () => { log.push(name); clock += cost; }, first });
  const frame = (): string[] => { const run = scheduled; scheduled = null; log.length = 0; run?.(); return [...log]; };
  return { frames, job, frame, pending: () => scheduled !== null, errors };
}

test('the panes draw in turns: what does not fit the budget waits for the next frame, keeping its place (2026-12-04)', () => {
  const { frames, job, frame, pending } = turns(8);
  // The nine-pane page's costs (ms a drawing, 8787, 2026-12-04).
  const panes = ['oi', 'sizes', 'delta', 'depth', 'bars', 'ls', 'lt', 'funding'].map((n, i) => job(n, [4.5, 4, 3.4, 2.8, 2.6, 1.6, 1.4, 1.2][i]!));
  for (const p of panes) frames.request(p);
  // 4.5 + 4 = 8.5: the third waits (a pane starts only while the frame has used less than the budget).
  assert.deepEqual(frame(), ['oi', 'sizes']);
  // The map draws again meanwhile and asks every pane again: those still waiting keep their place ahead of those drawn.
  for (const p of panes) frames.request(p);
  assert.deepEqual(frame(), ['delta', 'depth', 'bars']);
  assert.deepEqual(frame(), ['ls', 'lt', 'funding', 'oi']);
  assert.deepEqual(frame(), ['sizes']);
  assert.deepEqual(frame(), []);
  assert.equal(pending(), false, 'nothing waiting, no frame asked for');
});

test('one pane draws each frame however long it takes, and asking twice draws once', () => {
  const { frames, job, frame } = turns(8);
  const slow = job('slow', 30), next = job('next', 1);
  frames.request(slow); frames.request(slow); frames.request(next);
  assert.deepEqual(frame(), ['slow']);
  assert.deepEqual(frame(), ['next']);
});

test('the pane under the pointer draws first, and urgent ones draw whatever the budget', () => {
  const { frames, job, frame } = turns(8);
  let over = false;
  const a = job('a', 6), b = job('b', 6), pointed = job('pointed', 6, () => over), c = job('c', 6);
  frames.request(a); frames.request(b); frames.request(pointed); frames.request(c);
  over = true;
  assert.deepEqual(frame(), ['pointed', 'a'], 'the pointer\'s pane, then the first that asked, then the budget is used');
  frames.request(a, true); frames.request(pointed);
  // `b` and `c` waited longer, but `a` is urgent (the map was panned) and `pointed` is under the pointer: both draw, then the budget stops `b`.
  assert.deepEqual(frame(), ['pointed', 'a']);
  assert.deepEqual(frame(), ['b', 'c']);
  frames.request(a, true); frames.request(b, true); frames.request(c, true);
  assert.deepEqual(frame(), ['a', 'b', 'c'], 'every urgent pane draws in one frame (a pan: they move with the map)');
});

test('a pane that asks again while it draws is drawn at the next frame; cancel forgets a request', () => {
  const { frames, job, frame, pending } = turns(8);
  const again: PaneJob = { run: () => { frames.request(again); }, first: () => false };
  const gone = job('gone', 1);
  frames.request(again); frames.request(gone);
  frames.cancel(gone);
  assert.equal(frames.waiting(gone), false);
  frame();
  assert.equal(frames.waiting(again), true, 'asked again from inside its drawing');
  assert.equal(pending(), true, 'and a frame is asked for it');
});

test('one pane that throws does not stop the others from drawing, and its error is still reported', () => {
  const { frames, job, frame, errors } = turns(8);
  const broken: PaneJob = { run: () => { throw new Error('broken pane'); }, first: () => false };
  const after = job('after', 1);
  frames.request(broken); frames.request(after);
  assert.deepEqual(frame(), ['after']);
  assert.deepEqual(errors.map(e => (e as Error).message), ['broken pane']);
});
