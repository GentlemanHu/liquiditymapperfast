import { t, tn } from '../../i18n.ts';
import { el } from '../../dom.ts';
import { LANDSCAPE_MAX_HEIGHT, compactBar, isCoarse } from '../../device.ts';
import { DAY } from '../candles.ts';
import { LOSS, PROFIT } from '../chart.ts';
import { changeText, dayWords, lengthWords, macroPrice, shareText } from '../dates.ts';
import { weightAt } from '../here.ts';
import type { MacroPage } from '../page.ts';
import type { MacroSettings } from '../state.ts';
import { asks, sinceDay, type Facts } from './facts.ts';
import { ease, rest, type Film } from './film.ts';
import { pickDay, type LikeDay } from './like.ts';
import { asked, dots, flag, plate, ring, span, wires, yourTurn, type Box, type Stage } from './stage.ts';
import type { Caption, FigureRow, Strip } from './strip.ts';

/**
 * The scenes of the tour of the Macro view. They tell one story with the real page: the hand goes through the coin's life and the dials answer it;
 * the visitor points at a day of their own; that day and today are set side by side; and a day like today, chosen by chance, is shown with its
 * future hidden, so that what the page is for (what could be known then?) is felt before it is explained. Nothing a scene does is kept: it is
 * drawn with settings lent for the time (state.ts `lend`), and the tour takes away what it put up (tour.ts).
 */
export type SceneId = 'life' | 'yours' | 'coins' | 'then' | 'before' | 'after' | 'now' | 'more' | 'dial' | 'fold' | 'ruler' | 'data' | 'compass';
/** What has happened in this tour so far: the day the visitor took (or the page for them), and the day like today with what they said of it. */
export interface Story { day: number; own: boolean; pick: LikeDay | null; shown: number[]; said: 'ahead' | 'behind' | null }
export interface Take {
  readonly page: MacroPage; readonly film: Film; readonly stage: Stage; readonly strip: Strip; readonly f: Facts; readonly story: Story;
  /** Show a caption (with words of its own), and wait until it has been read; where nothing moves by itself, until the visitor goes on. */
  say(id: string, title?: string, body?: string): void; read(): Promise<void>;
  /** The visitor's own hand leads: `tell` is called with each day it points at; the day it took, or null when nobody came. */
  lead(tell: (day: number) => void): Promise<number | null>;
  /** Play another scene of the tour, or one of the closer looks. */
  open(id: SceneId): void; guide(): void; end(): void;
}
export interface Scene {
  readonly id: SceneId;
  captions(f: Facts, page: MacroPage, open: Pick<Take, 'open' | 'guide' | 'end'>): Caption[];
  /** About how long it plays by itself (ms). */
  readonly ms: number;
  can?(page: MacroPage, f: Facts): boolean;
  /** Its view is cut at a day of the past: the replay stays on from the scene before. */
  readonly cut?: true;
  readonly set?: Partial<MacroSettings>;
  play(k: Take): Promise<void>;
}

/** A phone's bar: the lamps are in sight, the dials beside them only a few at a time, and most keys are behind its three dots. */
const narrow = (page: MacroPage): boolean => page.root.clientWidth < 700;
/** A phone held either way: a past day's candles need all the room there is, so the lines and their names make way. */
const cramped = (page: MacroPage): boolean => narrow(page) || page.root.clientHeight <= LANDSCAPE_MAX_HEIGHT;
const dayText = (page: MacroPage, day: number): string => dayWords(page.allDays.from + day * DAY);
const closeOf = (page: MacroPage, day: number): number => page.allDays.c[day]!;
/** The share of the coins at a loss on a day, or null before the first day known. */
export function lossAt(page: MacroPage, day: number): number | null {
  const c = page.cost; if (!c) return null; const w = weightAt(c, 0, 0, page.allDays.from + (day + 1) * DAY, closeOf(page, day)); return w.all ? 1 - w.under / w.all : null;
}
/** The dials in the bar that stand at an end on a day, the furthest out first, no more than two of one deck. */
export function litDials(page: MacroPage, stage: Stage, day: number, most: number): HTMLElement[] {
  const decks = new Map<Element | null, number>();
  return page.settings.state.pins.flatMap(id => { const at = page.bar.dialOf(id), r = page.readingAt(id, day); return at && stage.box(at) && r.ready && (r.place >= 0.95 || r.place <= 0.05) ? [{ at, off: Math.abs(r.place - 0.5) }] : []; })
    .sort((a, b) => b.off - a.off).filter(q => { const d = q.at.closest('.deck'), n = decks.get(d) ?? 0; decks.set(d, n + 1); return !d || n < 2; }).slice(0, most).map(q => q.at);
}
/** Light from the hand to the dials that stand at an end, for as long as the hand rests. */
async function answer({ page, film, stage }: Take, day: number, ms: number): Promise<void> {
  const lit: HTMLElement[] = narrow(page) ? [page.bar.lampsAt] : litDials(page, stage, day, 4), n = page.tally(day), most = Math.max(n.high, n.low); let k = 0, out = 1;
  const off = [stage.add(wires(() => stage.on(day), () => lit.map(b => stage.box(b)), () => k * out)), ...lit.map(b => stage.add(ring(() => stage.box(b), () => Math.max(0, (k - 0.7) / 0.3) * out)))];
  // What all of them together say, beside the hand.
  if (most) off.push(stage.add((g, s) => { g.globalAlpha = Math.min(1, k * 1.6) * out; const q = s.on(day), left = q.x > s.plot.x + s.plot.w * 0.72; plate(g, s.p, n.high >= n.low ? t('{n} of {of} say high', { n: n.high, of: n.of }) : t('{n} of {of} say low', { n: n.low, of: n.of }), q.x + (left ? -16 : 22), q.y + (n.high >= n.low ? -20 : 34), left ? -1 : 1, s.plot.x + s.plot.w); }));
  await film.over(260, v => { k = rest(v); }); await film.over(ms); await film.over(130, v => { out = 1 - v; }); for (const f of off) f();
}
async function glide({ film, stage }: Take, to: number, ms: number): Promise<void> { const from = stage.hand ?? to; await film.over(ms, k => { stage.hand = from + (to - from) * ease(k); }); stage.hand = to; }
/** The hand goes to a key of the bar and presses it. */
async function pressKey({ film, stage }: Take, of: () => Box | null, run: () => void): Promise<void> {
  const b = of(), a = stage.hand !== null ? stage.on(stage.hand) : { x: stage.plot.x + stage.plot.w / 2, y: stage.plot.y + stage.plot.h * 0.4 }; if (!b) { run(); return; } stage.hand = null; stage.release();
  await film.over(800, k => { const e = ease(k); stage.at = { x: a.x + (b.x + b.w * 0.6 - a.x) * e, y: a.y + (b.y + b.h * 0.6 - a.y) * e }; });
  const off = stage.add(ring(of)); await film.over(380); await film.over(140, k => { stage.press = k; }); run(); await film.over(200, k => { stage.press = 1 - k; }); await film.over(500); off();
}
const topKey = (page: MacroPage, word: string): HTMLElement | null => [...page.bar.root.querySelectorAll<HTMLElement>('button')].find(b => b.textContent === word && b.getClientRects().length > 0) ?? page.bar.root.querySelector<HTMLElement>('.mc-more');

// ---- the story -------------------------------------------------------------------------------------------------------------------

const life: Scene = {
  id: 'life', ms: 13_500,
  captions: (f, page) => [
    { id: 'life', title: f.coin === 'BTC' ? t('The whole life of Bitcoin') : t('The life of {coin} so far', { coin: f.coin }), body: narrow(page) ? t('Every great high and low since {year}. Watch the lamps at the top answer each of them.', { year: String(f.year) }) : t('Every great high and low since {year}. Watch the dials at the top answer each of them.', { year: String(f.year) }) },
    { id: 'today', ...todayWords(f, page) }],
  play: async k => {
    const { f, film, stage, page } = k; k.say('life'); stage.hand = f.last; await film.over(700);
    for (const day of f.stops.slice(0, -1)) { await glide(k, day, 540); await answer(k, day, 780); }
    await glide(k, f.last, 540); const w = todayWords(f, page); k.say('today', w.title, w.body); await answer(k, f.last, 1500); await k.read();
  },
};
function todayWords(f: Facts, page: MacroPage): { title: string; body: string } {
  const n = page.tally(f.last), at = { price: macroPrice(f.price), under: shareText(f.under), low: n.low, high: n.high, of: Math.max(n.of, 1) };
  return { title: t('Today'), body: f.under < 0.02 ? t('{price}, about as high as it ever was. {high} of {of} measures say the price stands high, {low} say low.', at) : t('{price}, {under} under its highest. {low} of {of} measures say the price stands low, {high} say high.', at) };
}

const yours: Scene = {
  id: 'yours', ms: 11_000,
  captions: (f, page) => [
    { id: 'yours', title: isCoarse() ? t('Touch a day you remember') : t('Point at a day you remember'), body: t('Your first coin, or the high of {year}. Every dial turns to that day and knows only the days before it.', { year: String(new Date(page.allDays.from + famousOf(page, f) * DAY).getUTCFullYear()) }) },
    { id: 'pointed', ...pointedWords(page, f.last) }],
  play: async k => {
    const { page, f, story, stage } = k; k.say('yours'); let mine = true; stage.add(yourTurn(t('Your turn'), () => mine));
    const day = await k.lead(d => { mine = false; const w = pointedWords(page, d); k.say('pointed', w.title, w.body); }); mine = false; story.own = day !== null; story.day = day ?? famousOf(page, f);
  },
};
function pointedWords(page: MacroPage, day: number): { title: string; body: string } {
  const n = page.tally(day), at = { price: macroPrice(closeOf(page, day)), high: n.high, low: n.low, of: n.of };
  const said = !n.of ? at.price : n.high || n.low ? t('{price}. {high} of {of} measures said the price stood high, {low} said low.', at) : t('{price}. None of {of} measures said the price stood high, and none low.', at);
  return { title: dayText(page, day), body: `${said} ${isCoarse() ? t('Go on with this day, or touch another.') : t('Press to go on with this day.')}` };
}
/** The day the page takes for a visitor who takes none: of the great highs, the one most measures called high. */
export function famousOf(page: MacroPage, f: Facts): number {
  const highs = f.stops.slice(0, -1).filter((_, i) => i % 2 === 0), of = (d: number): number => { const n = page.tally(d); return n.of ? n.high / n.of : 0; };
  return highs.reduce((a, b) => of(b) > of(a) + 1e-9 ? b : a, highs[0] ?? Math.max(60, f.last - 1460));
}

const coins: Scene = {
  id: 'coins', ms: 9_000, can: page => page.coin === 'BTC' && page.cost !== null,
  captions: () => [{ id: 'coins', title: t('What the coins cost'), body: t('Behind the candles, every coin at the price it last moved at. Those above the day’s price are at a loss.') }],
  play: async k => {
    const { page, film, stage, strip, story, f } = k, then = lossAt(page, story.day), now = lossAt(page, f.last); k.say('coins');
    const rows = (a: number, b: number): FigureRow[] => [...(then === null ? [] : [{ word: dayText(page, story.day), value: t('{share} at a loss', { share: shareText(then) }), share: then * a, color: LOSS }]), { word: t('Today'), value: b > 0 && now !== null ? t('{share} at a loss', { share: shareText(now) }) : '', share: (now ?? 0) * b, color: LOSS }];
    let lit = 0; const column = (): Box | null => { const c = stage.column; return c.w > 4 ? c : null; }; strip.figure(rows(0, 0)); stage.hand ??= story.day;
    stage.add(wires(() => stage.on(stage.hand ?? f.last), () => [column()], () => lit)); await glide(k, story.day, 760); await film.over(300, v => { lit = rest(v); }); await film.over(500, v => strip.figure(rows(rest(v), 0))); await film.over(1700);
    await film.over(120, v => { lit = 1 - v; }); await glide(k, f.last, 900); await film.over(300, v => { lit = rest(v); }); await film.over(500, v => strip.figure(rows(1, rest(v)))); await film.over(1200); await k.read();
  },
};

const then: Scene = {
  id: 'then', ms: 11_500, cut: true,
  captions: (f, page) => [
    { id: 'then', title: t('All that was known that day'), body: thenBody(page, f.last) },
    { id: 'since', title: t('From that day to today'), body: t('{change}. On the way it stood as low as {low}, on {day}.', { change: '+1,234 %', low: '−99 %', day: dayText(page, f.last) }) }],
  can: (page, f) => f.last > 400,
  play: async k => {
    const { page, film, stage, story, f } = k, day = Math.max(60, Math.min(f.last - 30, story.day)), d = page.allDays; page.chart.fit(0); page.replayTo(day);
    k.say('then', undefined, thenBody(page, day));
    stage.add(flag(() => day, dayText(page, day))); const key = topKey(page, t('Replay')); let k1 = 0; stage.add(ring(() => stage.box(key), () => k1)); await film.over(900); await film.over(320, v => { k1 = rest(v); }); await k.read(); k1 = 0;
    await film.over(3000, v => page.replayTo(day + (f.last - day) * ease(v))); const s = sinceDay(d, day); let grown = 0;
    k.say('since', undefined, s.low ? t('{change}. On the way it stood as low as {low}, on {day}.', { change: changeText(s.change), low: changeText(s.low.share), day: dayText(page, s.low.day) }) : t('{change}. It never closed lower again.', { change: changeText(s.change) }));
    stage.add(span(() => ({ day, price: d.c[day]! }), () => ({ day: f.last, price: d.c[f.last]! }), changeText(s.change), () => grown)); if (s.low) { const low = s.low; stage.add((g, st) => { if (grown < 1) return; const q = st.on(low.day); g.fillStyle = st.p.bg; g.strokeStyle = st.p.text; g.lineWidth = 2; g.beginPath(); g.arc(q.x, q.y, 4.5, 0, 2 * Math.PI); g.fill(); g.stroke(); plate(g, st.p, changeText(low.share), q.x, q.y + 20, 0, st.plot.x + st.plot.w); }); }
    await film.over(900, v => { grown = v; }); await k.read();
  },
};
const thenBody = (page: MacroPage, day: number): string => compactBar() ? t('On {day} the chart ended here. Replay, behind the three dots, takes you to any day like this.', { day: dayText(page, day) }) : t('On {day} the chart ended here. The Replay key at the top takes you to any day like this.', { day: dayText(page, day) });

/** The part of the window a past day stands at: what is right of it is empty, and as wide whatever came after. */
const STANDS = 0.58, WINDOW = 4 * 365.25;
const before: Scene = {
  id: 'before', ms: 13_000, cut: true, can: (_, f) => asks(f.like),
  captions: (f, page) => [{ id: 'before', ...beforeWords(page, f, f.like.days[0]?.day ?? f.last, f.like.under) }],
  play: async k => {
    const { page, film, stage, story, f } = k, pick = pickDay(f.like, Math.random, story.shown); if (!pick) return; story.pick = pick; story.said = null; story.shown.push(pick.day);
    if (cramped(page)) page.settings.lend({ on: [] });
    const { day } = pick, w = beforeWords(page, f, day, pick.under), at = page.allDays.from + (day + 1) * DAY, wide = Math.min(WINDOW, f.last * 0.7) * DAY; page.replayTo(day); page.chart.go(at - wide * STANDS, at + wide * (1 - STANDS), 1100);
    k.say('before', w.title, w.body); stage.add(flag(() => day, dayText(page, day))); await film.over(1300);
    let said: (v: 'ahead' | 'behind') => void = () => {}; const answered = new Promise<'ahead' | 'behind'>(done => { said = done; });
    const key = (word: string, is: 'ahead' | 'behind'): HTMLButtonElement => el('button', { type: 'button', class: `mc-tour-side ${is}`, textContent: word, onclick: () => said(is) });
    const both = el('div', { class: 'mc-tour-ask' }, key(t('Already behind'), 'behind'), key(t('Still ahead'), 'ahead')); stage.root.append(both);
    let placed = '', top = 0; stage.add((_g, s) => { const size = `${s.plot.w}|${s.plot.h}|${both.offsetWidth}`; if (size !== placed) { both.classList.remove('aside'); top = answersAt(page, s, day, both); placed = `${s.plot.w}|${s.plot.h}|${both.offsetWidth}`; } both.style.left = `${s.x(day + 0.5).toFixed(1)}px`; both.style.top = `${top.toFixed(1)}px`; }); story.said = await film.ask(11_000, answered); both.remove();
  },
};
/** How high the two answers stand: over the candles beside the day, or under them where they would hide the high it is all about. Without room for
    either (a phone held sideways) they stand one over the other on the empty side of the day. */
function answersAt(page: MacroPage, s: Stage, day: number, both: HTMLElement): number {
  const d = page.allDays, h = both.offsetHeight, left = s.x(day) - both.offsetWidth / 2, legend = s.box(page.chart.root.querySelector('.mc-legend')), free = Math.max(s.plot.y + 8, legend && left < legend.x + legend.w ? legend.y + legend.h + 8 : 0);
  let high = Infinity, low = 0; for (let i = day; i >= 0 && s.x(i) > left - 8; i--) { high = Math.min(high, s.y(d.h[i]!)); low = Math.max(low, s.y(d.l[i]!)); }
  // The words at a great high or low stand up to 24 px off it; the day's date is at the foot.
  const over = high - 24 - h, under = low + 28, usual = Math.max(free, s.plot.y + s.plot.h * 0.16); if (over >= free) return Math.min(usual, over); if (under + h <= s.floor - 36) return under;
  both.classList.add('aside'); return usual;
}
function beforeWords(page: MacroPage, f: Facts, day: number, under: number): { title: string; body: string } {
  const at = { day: dayText(page, day), under: shareText(under) };
  return f.like.today ? { title: t('Have we been here before?'), body: t('{day}: {under} under its high, about as far as today. What came after is hidden. Was the low behind it, or still ahead?', at) }
    : { title: t('A day in the middle of a fall'), body: t('{day}: {under} under its high. What came after is hidden, from the dials too. Was the low behind it, or still ahead?', at) };
}

const after: Scene = {
  id: 'after', ms: 9_000, cut: true, can: (_, f) => asks(f.like),
  captions: (f, page) => { const q = f.like.days[0]; return q ? [{ id: 'after', ...afterWords(page, q) }] : []; },
  play: async k => {
    const { page, film, stage, f, story } = k; story.pick ??= pickDay(f.like, Math.random, story.shown); const pick = story.pick; if (!pick) return; const { day, fall } = pick, d = page.allDays, w = afterWords(page, pick);
    // On to well past the low, or to the new high: the fall is seen to its end.
    const end = Math.min(f.last, pick.ahead ? Math.max(fall.low + 150, day + 240) : Math.max(day + 240, Math.min(fall.over + 20, day + 900))), v = page.chart.view, t1 = Math.max(v.t1, d.from + (end + 40) * DAY); page.replayTo(day); if (cramped(page)) page.settings.lend({ on: [] }); if (t1 > v.t1 + DAY) page.chart.go(v.t0, t1, 2600);
    stage.add(flag(() => day, dayText(page, day))); k.say('after', w.title, w.body); await film.over(2900, u => page.replayTo(day + (end - day) * ease(u))); let grown = 0;
    if (fall.low !== day) stage.add(span(() => ({ day, price: d.c[day]! }), () => ({ day: fall.low, price: d.l[fall.low]! }), changeText(d.l[fall.low]! / d.c[day]! - 1), () => grown)); await film.over(900, u => { grown = u; }); await k.read();
  },
};
function afterWords(page: MacroPage, q: LikeDay): { title: string; body: string } {
  const d = page.allDays, { low, over } = q.fall, off = { time: lengthWords(low - q.day), share: shareText(1 - d.l[low]! / d.c[q.day]!), high: lengthWords(over - q.day) };
  if (q.ahead) return { title: t('The low was still ahead'), body: t('It came {time} later, {share} under this day. The next new high took {high} from here.', off) };
  if (low === q.day) return { title: t('This day was the low'), body: t('The next new high came {high} later.', off) };
  return { title: t('The low was already behind'), body: t('It had come {time} before, {share} under this day. The next new high took {high} from here.', off) };
}

const now: Scene = {
  id: 'now', ms: 10_500, can: (_, f) => asks(f.like),
  captions: f => [{ id: 'now', title: f.like.today ? t('And today?') : t('And the next time?'), body: f.like.today ? tn(f.like.falls, '{n} earlier fall went this deep; its days like today are marked. Where this one stands, nobody knows yet.', '{n} earlier falls went this deep; their days like today are marked. Where this one stands, nobody knows yet.')
    : tn(f.like.falls, '{n} fall went this deep, and its days at that depth are marked. On such a day nobody knows which kind it is.', '{n} falls went this deep, and their days at that depth are marked. On such a day nobody knows which kind it is.') }],
  play: async k => {
    const { film, stage, strip, f } = k, all = f.like.days.length, ink = (): { ahead: string; behind: string } => stage.p.dark ? { ahead: '#c084fc', behind: '#2dd4bf' } : { ahead: LOSS, behind: PROFIT }; k.say('now'); let u = 0;
    const rows = (q: number): FigureRow[] => [{ word: t('Low still ahead'), value: tn(Math.round(f.like.ahead * q), '{n} day', '{n} days'), share: f.like.ahead / all * q, color: ink().ahead }, { word: t('Low behind'), value: tn(Math.round((all - f.like.ahead) * q), '{n} day', '{n} days'), share: (1 - f.like.ahead / all) * q, color: ink().behind }]; strip.figure(rows(0));
    await film.over(700); stage.add(dots(f.like.days, ink, () => u)); await film.over(2600, v => { u = v; strip.figure(rows(v)); }); if (f.like.today) stage.add(asked(() => f.last, t('Today?'))); await film.over(1500); await k.read();
  },
};

const more: Scene = {
  id: 'more', ms: 0,
  captions: (_f, page, q) => {
    const key = (word: string, run: () => void, cls = ''): HTMLButtonElement => el('button', { type: 'button', class: cls, textContent: word, onclick: run }), look = (id: SceneId, word: string): HTMLButtonElement[] => LOOKS[id]?.can?.(page, _f) === false ? [] : [key(word, () => q.open(id))];
    return [{ id: 'more', title: t('The page is yours'), body: t('Look at one thing more closely, or begin. The lever at the top goes back to Live.'),
      keys: [...look('dial', t('A dial’s line')), ...look('fold', t('Fold')), ...look('ruler', t('Magnet')), ...(asks(_f.like) ? [key(t('Another such day'), () => q.open('before'))] : []), ...look('compass', t('Compass')), ...look('data', t('My data')), key(t('Guide'), () => q.guide()), key(t('Begin'), () => q.end(), 'mc-tour-begin')] }];
  },
  play: async k => { k.say('more'); await k.film.over(400); },
};

// ---- one thing more closely ------------------------------------------------------------------------------------------------------

const dial: Scene = {
  id: 'dial', ms: 9_000, set: { on: [] },
  captions: () => [{ id: 'dial', title: t('One dial, one measure'), body: t('Needle to the right: as high as it had been by that day. To the left: as low. A press draws the measure itself.') }],
  play: async k => {
    const { page, film, stage, f } = k, id = ['lossshare', 'mvrv', 'rsiw', 'rsim'].find(q => page.ready(q) && page.bar.dialOf(q)) ?? page.settings.state.pins.find(q => page.bar.dialOf(q)) ?? ''; k.say('dial'); const at = page.bar.dialOf(id); if (at) page.bar.slideTo(at); await film.over(400);
    await pressKey(k, () => stage.box(at), () => page.settings.lend({ on: [id] })); stage.at = null; const [a, b] = [famousOf(page, f), f.last]; stage.hand = a; await film.over(700); await glide(k, b, 2600); await k.read();
  },
};
const fold: Scene = {
  id: 'fold', ms: 9_000,
  captions: (_f, page) => [{ id: 'fold', title: t('Fold'), body: page.coin === 'BTC' ? t('The four-year stretches laid over one another, each from its halving at ×1. The line reads all of them at the same age.') : t('The cycles laid over one another, each from its high at ×1. The line reads all of them at the same age.') }],
  play: async k => {
    const { page, film, stage } = k; k.say('fold'); await film.over(400); await pressKey(k, () => stage.box(topKey(page, t('Fold'))), () => page.settings.lend({ fold: page.coin === 'BTC' ? 'halving' : 'top' })); stage.at = null; await film.over(700);
    await film.over(3000, v => page.foldAt(0.02 + (page.foldToday - 0.02) * ease(v))); page.foldAt(null); await film.over(900); await k.read();
  },
};
const ruler: Scene = {
  id: 'ruler', ms: 10_000, can: page => page.turnsFrom(0.35).some(q => q.side === 'low'),
  captions: () => [{ id: 'ruler', title: t('Drawing with the magnet'), body: t('A point you draw goes to the high or low it is near, to the very day, even on monthly candles. What is drawn here is not kept.') }],
  play: async k => {
    const { page, film, stage, f } = k, d = page.allDays, lows = f.stops.slice(0, -1).filter((_, i) => i % 2 === 1), a = lows[lows.length - 1] ?? 0, b = f.high > a ? f.high : f.last; k.say('ruler'); if (!isCoarse()) page.settings.lend({ tray: true }); await film.over(500);
    const from = { x: 0, y: 0 }, to = { t: d.from + (a + 0.5) * DAY, p: d.l[a]! }, far = { t: d.from + (b + 0.5) * DAY, p: d.h[b]! }, spot = (q: { t: number; p: number }): { x: number; y: number } => ({ x: stage.x((q.t - d.from) / DAY - 0.5), y: stage.y(q.p) }); from.x = stage.plot.x + stage.plot.w * 0.35; from.y = stage.plot.y + stage.plot.h * 0.45;
    // Near the low the point leaves the hand and goes to it; then the ruler is drawn out to the high, and caught there.
    await film.over(1200, v => { const e = ease(v), z = spot(to); stage.at = { x: from.x + (z.x + 13 - from.x) * e, y: from.y + (z.y + 11 - from.y) * e }; }); const caught = (q: { t: number; p: number }, words: string): (() => void) => stage.add((g, s) => { const z = spot(q); g.strokeStyle = s.p.accent; g.lineWidth = 2.2; g.beginPath(); g.arc(z.x, z.y, 7, 0, 2 * Math.PI); g.stroke(); plate(g, s.p, words, z.x + 16, z.y - 20, 1, s.plot.x + s.plot.w); });
    const first = caught(to, t('The low: {price}, {day}', { price: macroPrice(to.p), day: dayText(page, a) })); await film.over(700); await film.over(140, v => { stage.press = v; }); await film.over(140, v => { stage.press = 1 - v; }); await film.over(500); first();
    await film.over(1700, v => { const e = ease(v), z = spot(far), s = spot(to); stage.at = { x: s.x + 13 + (z.x - s.x) * e, y: s.y + 11 + (z.y - s.y) * e }; const p = v >= 0.97 ? far : { t: stage.tAt(stage.at.x), p: stage.priceAt(stage.at.y) }; page.drawing.show('measure', [to, p]); });
    page.drawing.show('measure', [to, far]); caught(far, t('The high: {price}, {day}', { price: macroPrice(far.p), day: dayText(page, b) })); await film.over(1200); await k.read();
  },
};
const data: Scene = {
  id: 'data', ms: 7_000,
  captions: () => [{ id: 'data', title: t('What you make is yours'), body: t('Your drawings, settings and scripts stay in this browser. My data saves them as one file, and brings them back anywhere.') }],
  play: async k => { const { page, film, stage } = k; k.say('data'); await film.over(300); let u = 0; stage.add(ring(() => stage.box(topKey(page, t('My data'))), () => u)); await film.over(400, v => { u = rest(v); }); await film.over(1500); await k.read(); },
};
const compass: Scene = {
  id: 'compass', ms: 9_000, can: page => page.compass.held !== null,
  captions: () => [{ id: 'compass', title: t('The Compass'), body: t('One dial for where the price stands in its cycle, from Deep value to Extreme risk. Its strip under the chart shows every day of it.') }],
  play: async k => {
    const { page, film, stage, f } = k; k.say('compass'); const key = page.bar.root.querySelector('.mc-compass'); if (key) page.bar.slideTo(key); await film.over(300); let u = 0; stage.add(ring(() => stage.box(key), () => u)); await film.over(400, v => { u = rest(v); }); page.settings.lend({ compass: { ...page.settings.state.compass, on: true } }); stage.hand = f.last; await film.over(600);
    for (const day of f.stops.slice(0, -1).slice(-4)) { await glide(k, day, 700); await film.over(900); } await glide(k, f.last, 700); await k.read();
  },
};

/** The tour, in its order. */
export const STORY: readonly Scene[] = [life, yours, coins, then, before, after, now, more];
/** What can be looked at by itself, from the tour's end or from the guide. */
export const LOOKS: Partial<Record<SceneId, Scene>> = { dial, fold, ruler, data, compass };
