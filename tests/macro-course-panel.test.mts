// The course's panel: every question is put, answered with its keys alone and gone on from; the keyboard always has a place, and the chart gets back what a question borrowed.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Board, Hand } from '../src/app/macro/course/board.ts';
import { watched } from '../src/app/macro/course/ch7.ts';
import { makeControl, type Asked } from '../src/app/macro/course/controls.ts';
import { readKept } from '../src/app/macro/course/kept.ts';
import { Panel } from '../src/app/macro/course/panel.ts';
import { CHAPTERS, NEW, Play } from '../src/app/macro/course/play.ts';
import { END, type Answer, type Control, type Scene } from '../src/app/macro/course/types.ts';
import { rng, truth } from './course-walk.mts';
import { FakeElement, FakePage } from './fake-dom.mts';

const T = await truth(), tick = (ms = 0): Promise<void> => new Promise(done => setTimeout(done, ms));
type Key = { onkeydown(e: object): void; onclick(e: object): void };
const pressed = (n: FakeElement, key: string): void => { (n as unknown as Key).onkeydown({ key, shiftKey: false, preventDefault() { /* the page's own */ } }); };

/** What a question borrows of the chart: its hand, its lamps, and places for keys on it. */
class Table {
  readonly glass = new FakeElement('DIV'); readonly pins = new Set<FakeElement>(); readonly multiples = null; hand: Hand | null = null; onLamp: ((id: string) => void) | null = null; scene: Scene | null = null;
  constructor(private body: FakeElement) { body.append(this.glass); }
  live(): void { /* nothing is drawn here */ } repaint(): void { /* nor here */ } on(): null { return null; }
  pin(n: FakeElement): () => void { this.pins.add(n); this.body.append(n); return () => { this.pins.delete(n); n.remove(); }; }
  /** Whether everything is as it was before the question. */
  get free(): boolean { return !this.hand && !this.onLamp && !this.pins.size && !this.glass.hasAttribute('role'); }
}

interface Desk { readonly page: FakePage; readonly table: Table; readonly panel: Panel; readonly root: FakeElement; readonly took: { a: Answer; said: string }[]; readonly calls: string[]; key(): FakeElement; find(selector: string): FakeElement[] }
async function withPanel(look: (d: Desk) => Promise<void> | void): Promise<void> {
  const page = new FakePage(), uninstall = page.install(), g = globalThis as unknown as Record<string, unknown>, kept = new Map<string, unknown>(), of = (tag: string) => class { static [Symbol.hasInstance](n: unknown): boolean { return n instanceof FakeElement && n.tagName === tag; } };
  for (const [name, value] of Object.entries({ ResizeObserver: class { observe(): void { /* nothing has a size here */ } }, HTMLButtonElement: of('BUTTON'), HTMLAnchorElement: of('A') })) { kept.set(name, g[name]); g[name] = value; }
  try {
    const took: Desk['took'] = [], calls: string[] = [], call = (name: string) => (n?: number): void => { calls.push(n === undefined ? name : `${name} ${n}`); };
    const panel = new Panel({ back: call('back'), list: call('list'), leave: call('leave'), open: call('open'), last: call('last'), on: call('on'), forget: call('forget'), take: (a, said) => { took.push({ a, said }); } }), root = panel.root as unknown as FakeElement; page.body.append(root);
    await look({ page, table: new Table(page.body), panel, root, took, calls, key: () => root.querySelector('.mc-course-go')!, find: s => root.querySelectorAll(s).filter(n => !n.hidden) });
  } finally { for (const [name, value] of kept) if (value === undefined) delete g[name]; else g[name] = value; uninstall(); }
}
/** Put the open question as the course does (run.ts). */
function put(d: Desk, play: Play, you: string): { k: Control; asked: Asked } {
  const q = play.question!, c = play.ctx, k = q.control(c); let asked: Asked | null = null; d.table.scene = q.scene(c);
  d.panel.question(play, { you, reply: play.reply, lead: q.lead?.(c) ?? '', ask: q.ask(c), dk: k.do === 'words' ? '' : q.dk ? q.dk(c) : 'I don’t know', opening: play.met === 1 && !play.reply }, () => asked = makeControl(k, {
    c, board: d.table as unknown as Board, draft: x => d.panel.draft(x), take: (a, said) => { d.took.push({ a, said }); }, sentence: { tapped: play.words, tap: id => { play.tap(id); return play.word(id); }, passed: () => play.passed() },
  })); return { k, asked: asked! };
}
/** Answer it with keys alone: those of the question first, then the one that takes it. */
async function work(d: Desk, k: Control, r: () => number): Promise<{ a: Answer; said: string }> {
  const one = (selector: string): FakeElement => { const of = d.find(selector); assert.ok(of.length, `there is ${selector}`); return of[Math.floor(r() * of.length)]!; }, times = 1 + Math.floor(r() * 6), hand = (key: string): void => { assert.ok(d.table.hand?.key?.({ key, shiftKey: false } as KeyboardEvent), `the chart knows ${key}`); };
  const go = (): void => { const key = d.key(); assert.equal(key.hidden, false); assert.equal(key.disabled, false, 'there is something to take'); assert.ok(key.textContent, 'the key says what it takes'); key.click(); };
  switch (k.do) {
    case 'coins': case 'bar': if (k.do === 'coins' || k.start === undefined) assert.equal(d.key().disabled, true, 'nothing to take yet'); for (let i = 0; i < times; i++) pressed(one(k.do === 'coins' ? '.mc-coins' : '.mc-course-range'), r() < 0.5 ? 'PageUp' : 'PageDown'); go(); break;
    case 'day': assert.equal(d.key().disabled, true); for (let i = 0; i < times; i++) hand(r() < 0.5 ? 'PageUp' : 'ArrowLeft'); go(); break;
    case 'price': for (let i = 0; i < 40 && !d.took.length && (k.until || i < times); i++) { hand('PageUp'); if (k.until) await tick(); } if (k.until) await tick(450); else go(); break;
    case 'keys': one('.mc-course-choice').click(); break;
    case 'lamps': one('.mc-course-chip').click(); break;
    case 'pick': one('.mc-course-chip').click(); if (k.many) go(); break;
    case 'years': for (let i = 0; i < times; i++) one('.mc-course-chip').click(); if (d.key().disabled) one('.mc-course-chip').click(); go(); break;
    case 'cards': assert.equal(d.key().disabled, true); d.find('.mc-course-card').slice(0, k.choose).forEach(c => c.click()); go(); break;
    case 'edges': assert.equal(d.key().disabled, true); for (const g of d.table.pins) pressed(g, g.classList.contains('hi') ? 'PageUp' : 'PageDown'); go(); break;
    case 'words': if (r() < 0.5) one('.mc-course-word').click(); go(); if (!d.took.length) { assert.ok(d.find('.mc-course-why')[0]!.textContent, 'a word let pass is named'); go(); } break;
  }
  assert.equal(d.took.length, 1, `${k.do}: one answer`); return d.took.shift()!;
}
const alive = (d: Desk, where: string): void => { const at = d.page.activeElement; assert.ok(at && at !== d.page.body && at.isConnected && !at.hidden && !at.disabled, `${where}: the keyboard has a place`); };

test('all seven chapters can be worked with keys alone, and every question gives back what it borrowed', async () => {
  await withPanel(async d => {
    const kinds = new Set<string>();
    for (const seed of [3, 8]) {
      const play = new Play(T, NEW), r = rng(seed);
      for (const c of CHAPTERS) {
        play.open(c.n); let you = '', steps = 0;
        while (play.id !== END) {
          assert.ok(steps++ < 90, `chapter ${c.n} ends`); const where = `${c.n}.${play.id}`, { k, asked } = put(d, play, you); kinds.add(k.do); alive(d, where);
          assert.equal(d.find('.mc-course-ask').length, 1, where); assert.equal(d.find('.mc-course-where')[0]!.textContent, `${c.n} of 7`); assert.ok(asked.first, `${where}: somewhere to begin`); const ask = d.find('.mc-course-ask')[0]!.textContent; assert.ok(ask.length > 3);
          assert.equal(d.find('.mc-course-belief').length + d.find('.mc-course-thread').length, 1, `${where}: the sentence it is about is in sight`); const { a, said } = await work(d, k, r), v = play.answer(a); you = said;
          if (play.held) { d.panel.held(play, { ask, you }, a, v); assert.ok(d.table.free, `${where}: the chart is given back`); alive(d, `${where}, looked at`); assert.equal(d.key().textContent, 'Continue'); d.key().click(); assert.equal(d.calls.pop(), 'on'); play.on(); }
          else if (play.id === END) d.panel.end(play); else { const was = d.table.hand; put(d, play, you); assert.ok(!was || d.table.hand !== was, `${where}: the next question has a hand of its own`); }
        }
        d.panel.end(play); assert.ok(d.table.free, `chapter ${c.n}: the chart is given back`); alive(d, `the end of ${c.n}`); assert.equal(d.find('.mc-course-own')[0]!.textContent.replace(/\u00a0/g, ' '), play.done[c.n]); d.key().click(); assert.equal(d.calls.pop(), c.n < 7 ? `open ${c.n + 1}` : 'last');
      }
      d.panel.last(play, watched(play.ctx)); assert.equal(d.find('.mc-course-pairs li').length, 7); assert.ok(d.find('.mc-course-pairs .mc-course-own').every(n => Object.values(play.done).includes(n.textContent))); alive(d, 'the last page'); d.key().click(); assert.equal(d.calls.pop(), 'leave');
    }
    assert.deepEqual([...kinds].sort(), ['bar', 'cards', 'coins', 'day', 'edges', 'keys', 'lamps', 'pick', 'price', 'words', 'years'], 'every way to answer has been used');
  });
});

test('the first page: a newcomer starts, others go on where they were, and nothing is forgotten by accident', async () => {
  await withPanel(d => {
    const play = new Play(T, NEW), beliefs = (): string[] => d.find('.mc-course-list button').map(b => b.textContent); d.panel.cover(play); assert.equal(beliefs().length, 7); assert.ok(beliefs()[2]!.includes('When half of all coins are at a loss, the low is in.')); assert.equal(d.key().textContent, 'Start'); alive(d, 'the first page'); d.key().click(); assert.equal(d.calls.pop(), 'open 1'); assert.equal(d.find('.mc-course-forget').length, 0);
    d.find('.mc-course-list button')[4]!.click(); assert.equal(d.calls.pop(), 'open 5', 'any chapter can be opened');
    play.open(2); play.answer({ kind: 'dk' }); play.on(); d.panel.cover(play); assert.equal(d.key().textContent, 'Continue with chapter 2'); assert.match(beliefs()[1]!, /you are here$/); const forget = d.find('.mc-course-forget')[0]!; forget.click(); assert.equal(d.calls.length, 0, 'one press forgets nothing'); assert.match(forget.textContent, /once more/); forget.click(); assert.equal(d.calls.pop(), 'forget');
    const all = new Play(T, { ...NEW, done: Object.fromEntries(CHAPTERS.map(c => [c.n, 'in the words of yesterday'])) }); d.panel.cover(all); assert.deepEqual(beliefs(), CHAPTERS.map(c => `✓${c.own(all.ctx)}`), 'said in the words of today'); assert.equal(d.key().textContent, 'Your seven sentences'); d.key().click(); assert.equal(d.calls.pop(), 'last');
  });
});

test('Enter takes what is chosen, but a key that has the keyboard answers for itself', async () => {
  await withPanel(d => {
    const play = new Play(T, NEW); play.open(1); put(d, play, ''); assert.equal(d.page.activeElement, d.table.glass, 'the first question is asked of the chart'); assert.equal(d.panel.enter(), false, 'nothing is chosen yet');
    d.table.hand!.key!({ key: 'ArrowRight', shiftKey: false } as KeyboardEvent); assert.equal(d.panel.enter(), true); assert.equal(d.took.length, 1); assert.match(d.took[0]!.said, /\d{4}/); d.key().focus(); assert.equal(d.panel.enter(), false, 'the key has it, and is pressed by the browser');
  });
});

test('until something has been set the keys come after the answers; from then on they are always in sight', async () => {
  await withPanel(async d => {
    const play = new Play(T, NEW), r = rng(5), foot = (): boolean => d.root.querySelector('.mc-course-foot')!.classList.contains('free'); let met = 0;
    for (const c of CHAPTERS) { play.open(c.n); for (let i = 0; play.id !== END && i < 90; i++) { const { k } = put(d, play, ''); assert.equal(foot(), true, `${c.n}.${play.id}: nothing lies over the answers`); if (k.do === 'coins') { pressed(d.find('.mc-coins')[0]!, 'PageUp'); assert.equal(foot(), false); met++; } const { a } = await work2(d, k, r); play.answer(a); play.on(); } }
    assert.ok(met > 3);
    async function work2(e: Desk, k: Control, q: () => number): Promise<{ a: Answer; said: string }> { if (k.do !== 'coins') return work(e, k, q); e.key().click(); return e.took.shift()!; }
  });
});

test('what a browser has kept is read with care: anything of the wrong kind is as if it were not there', () => {
  const days = T.days.n; for (const raw of [null, '', '{', '[]', '7', 'null', '{"v":2,"done":{"1":"x"}}']) assert.deepEqual(readKept(raw, days), NEW);
  const odd = readKept(JSON.stringify({ v: 1, done: { 1: 'own', 2: 5, 9: 'no such chapter' }, at: { n: 2, trail: [{ id: 'gone', reply: '', tries: 'x', m: null }] }, m: { dk: -4, g1: 140, limit: 33, coin: days + 5, moved: 4000, worst: 'none', first: { lo: 2, hi: 1 }, second: { lo: 0.5, hi: 3 }, three: ['loss', 'nonsense'], sure1: 'much' } }), days);
  assert.deepEqual(odd.done, { 1: 'own' }); assert.deepEqual(odd.m, { dk: 0, limit: 33, moved: 4000, second: { lo: 0.5, hi: 3 } }); const play = new Play(T, odd); assert.equal(play.chapter, null, 'a question that is not there any more opens the first page'); assert.equal(play.next, 2);
  // Whatever is missing of what was said before, each chapter can still be begun and every question put.
  for (const c of CHAPTERS) { const alone = new Play(T, NEW); alone.open(c.n); for (let i = 0; alone.id !== END && i < 60; i++) { assert.ok(alone.question!.ask(alone.ctx)); alone.answer({ kind: 'dk' }); alone.on(); } assert.equal(alone.id, END, `chapter ${c.n} by itself`); }
});
