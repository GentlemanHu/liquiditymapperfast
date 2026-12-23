import { t, tn } from '../i18n.ts';
import { el, setHidden } from '../dom.ts';
import { HoverCard } from '../hovercard.ts';
import { closePanel, heading, note, openPanel } from '../ui.ts';
import type { InfoLine } from '../infobox.ts';
import { DAY, type Days } from './candles.ts';
import { GROUPS, INDICATORS, groupAsks, groupName, hasFor, indicator, leansOf, type Indicator } from './catalog.ts';
import { lampOf } from './bar.ts';
import { earlierName, gauge, shownOf, turnGauge } from './meter.ts';
import { casesOf, type Case } from './record.ts';
import { changeText, dayWords, macroPrice, shareText } from './dates.ts';
import { knownDay } from './math.ts';
import type { MacroPage, Ready } from './page.ts';
import { GREAT, paintRuler, paintTurn, rulerOf, tagAt, tagsOf, tagsSaid, type Ruler, type Tag } from './tags.ts';
import { heatInks } from './together-map.ts';
import { pixelRatio } from '../pixel-ratio.ts';

/**
 * What an indicator is, said in three depths: a card under the pointer on its instrument, a pop-up with its whole past and record, and the
 * catalogue of all of them. Everything is shown before it is said: the reading over all its days with today's place on it comes first.
 */
export class Cards {
  #hover: HoverCard | null = null; #open: string | null = null;
  #seen: IntersectionObserver | null = null; #follow = 0;
  constructor(private page: MacroPage) {}

  hover(id: string | null, at: HTMLElement | null): void {
    if (!id || !at) { this.#hover?.hide(); return; }
    const i = indicator(id); if (!i) return;
    const r = this.page.ready(id), day = r ? knownDay(r.made.read, this.page.day) : this.page.day, box = at.getBoundingClientRect(), lines: InfoLine[] = [{ text: i.name(), bold: true }, { text: i.asks(), color: 'muted', wrap: true }];
    if (r) { const v = r.made.read[day]!, place = r.place[day]!; lines.push({ label: dayWords(this.page.allDays.from + day * DAY), text: Number.isFinite(v) ? i.say(v) : '–', rule: true }); if (Number.isFinite(place)) lines.push({ label: t('Higher than'), text: t('{share} of the days before', { share: shareText(place) }) }, ...this.#marks(id)); }
    else lines.push({ text: t('Loading its past…'), color: 'muted', rule: true });
    lines.push({ label: t('Published'), text: published(i) });
    if (r && r.since > 0 && day < r.since) lines.push({ text: t('Dashed: on this day its rule did not exist yet, so nothing lights.'), color: 'muted', wrap: true });
    lines.push({ text: t('Press to draw it. A right click opens its past and record.'), color: 'muted', rule: true, wrap: true });
    (this.#hover ??= new HoverCard()).show(lines, box.left - 6, box.bottom - 8);
  }
  /** What the faint mark on its gauge says, and what it means that it is lit. */
  #marks(id: string): InfoLine[] {
    const { back } = this.page.look, { state, end } = shownOf(this.page.reading(id)), was = back && state === 'known' ? this.page.reading(id, back) : null;
    return [...(was && shownOf(was).state === 'known' ? [{ label: earlierName(back), text: shareText(was.place) }] : []), ...(state === 'known' && end ? [{ text: end === 'high' ? t('Lit: it is among its highest twentieth so far.') : t('Lit: it is among its lowest twentieth so far.'), wrap: true }] : [])];
  }
  /** The card of the panel of lamps: the day, how many readings stand at an edge, and what to make of that. */
  sayAll(lines: readonly string[] | null, at: HTMLElement): void {
    if (!lines) { this.#hover?.hide(); return; }
    const box = at.getBoundingClientRect(); (this.#hover ??= new HoverCard()).show(lines.map((text, i): InfoLine => i === 0 ? { text, bold: true } : i === lines.length - 1 && i > 1 ? { text, color: 'muted', rule: true, wrap: true } : { text, wrap: true }), box.left - 6, box.bottom - 8);
  }
  close(): void { this.#hover?.hide(); if (this.#open) closePanel(); }
  /** An indicator's gauge as it looks now, turned to the day shown where its past is here. */
  #gauge(id: string): SVGElement { const g = gauge(this.page.look, 'card', leansOf(id)); g.dataset.of = id; turnGauge(g, back => this.page.reading(id, back)); return g; }
  #turn(root: Element): void { const g = root.querySelector<SVGElement>('.mc-gauge[data-of]'); if (g) turnGauge(g, back => this.page.reading(g.dataset.of!, back)); }
  /** Those of a pop-up that is open, in another look. */
  dress(): void { if (this.#open) for (const g of document.querySelectorAll<SVGElement>('.panel .mc-gauge[data-of]')) g.replaceWith(this.#gauge(g.dataset.of!)); }

  /** The pop-up of one indicator. */
  open(id: string, at: HTMLElement): void {
    const i = indicator(id); if (!i) return; this.#hover?.hide(); this.page.want(id); this.#open = id;
    openPanel(at, { title: i.name(), width: 470, align: 'left', stays: true, onClose: () => { if (this.#open === id) this.#open = null; } }, (_tools, body) => {
      const spark = el('canvas', { class: 'mc-spark big' }), said = el('p', { class: 'mc-said' }), record = el('div', { class: 'mc-record' }), dial = el('span', { class: 'mc-said-dial' }, this.#gauge(id) as unknown as Node), great = new GreatDays(this.page, spark);
      const fill = (): boolean => {
        const r = this.page.make(id); if (!r) return false;
        const day = knownDay(r.made.read, this.page.day), v = r.made.read[day]!, place = r.place[day]!; this.#turn(dial);
        said.replaceChildren(dial, el('b', { textContent: Number.isFinite(v) ? i.say(v) : '–' }), ` ${dayWords(this.page.allDays.from + day * DAY)}${Number.isFinite(place) ? ` · ${t('higher than {share} of the days before', { share: shareText(place) })}` : ''}`);
        great.fill(r, day);
        record.replaceChildren(...recordOf(r, this.page)); return true;
      };
      const s = this.page.settings.state, draw = toggle(t('Draw it'), s.on.includes(id), on => this.page.setOn(id, on)), pin = toggle(t('Keep in the bar'), s.pins.includes(id), on => this.page.setPin(id, on));
      body.append(el('p', { class: 'mc-asks', textContent: i.asks() }), spark, said, el('div', { class: 'mc-choices' }, draw, pin), great.root, heading(t('How it is made')), note(i.how()), heading(t('Published')), note(publishedLong(i)), record, this.page.inGuide('macro-dials'));
      if (!fill()) { said.textContent = t('Loading its past…'); const wait = window.setInterval(() => { if (!spark.isConnected || fill()) window.clearInterval(wait); }, 120); }
      requestAnimationFrame(() => { fill(); });
    });
  }

  /** All the indicators by the question they answer: each with its past, its needle, and whether it is drawn and pinned. */
  catalogue(at: HTMLElement): void {
    this.#hover?.hide(); this.#open = 'catalogue';
    openPanel(at, { title: t('Indicators'), width: 860, align: 'edge', stays: true, resizable: 'macro-catalogue', onClose: () => { this.#seen?.disconnect(); window.clearInterval(this.#follow); this.#open = null; } }, (tools, body) => {
      const find = el('input', { type: 'search', class: 'mc-find', placeholder: t('Find an indicator'), ariaLabel: t('Find an indicator') }); tools.append(find);
      const cards: { i: Indicator; root: HTMLElement; group: HTMLElement }[] = [];
      // The names follow the day pointed at, and the indicators still being worked out as they come in.
      const lit = el('section', { class: 'mc-lit' }); this.#lit(lit); body.append(lit); window.clearInterval(this.#follow); this.#follow = window.setInterval(() => { if (lit.isConnected) this.#lit(lit); else window.clearInterval(this.#follow); }, 200);
      this.#seen?.disconnect(); const seen = this.#seen = new IntersectionObserver(found => { for (const f of found) if (f.isIntersecting) { seen.unobserve(f.target); this.#fill(f.target as HTMLElement); } }, { rootMargin: '120px' });
      for (const g of GROUPS) {
        const mine = [...INDICATORS.filter(i => i.group === g && hasFor(i, this.page.coin))]; if (!mine.length) continue;
        const grid = el('div', { class: 'mc-cards' }), box = el('section', { class: 'mc-group' }, el('h4', { textContent: groupName(g) }), el('p', { class: 'mc-asks', textContent: groupAsks(g) }), grid);
        for (const i of mine) { const root = this.#card(i); grid.append(root); cards.push({ i, root, group: box }); seen.observe(root); }
        body.append(box);
      }
      if (this.page.coin !== 'BTC') body.append(note(t('What the coins cost, who moves them and what miners earn is read from the chain, so far only Bitcoin’s.')));
      body.append(this.page.inGuide('macro-dials'));
      find.oninput = () => { const q = find.value.trim().toLowerCase(); setHidden(lit, !!q); for (const c of cards) c.root.hidden = !!q && ![c.i.name(), c.i.short(), c.i.asks(), c.i.since.by, c.i.id].some(w => w.toLowerCase().includes(q)); for (const c of cards) c.group.hidden = ![...c.group.querySelectorAll<HTMLElement>('.mc-card')].some(n => !n.hidden); };
      if (matchMedia('(pointer: fine)').matches) window.setTimeout(() => find.focus({ preventScroll: true }), 0);
    });
  }
  /** What the lit lamps are, by name: the indicators that call the price high or low on the day shown. */
  #lit(root: HTMLElement): void {
    const { page } = this, day = page.day, all = INDICATORS.filter(i => hasFor(i, page.coin)).map(i => ({ i, lamp: lampOf(i, page.readingAt(i.id, day)) })), known = all.filter(x => x.lamp !== 'none').length;
    const said = `${day} ${known ? 1 : 0} ${all.filter(x => x.lamp === 'high' || x.lamp === 'low').map(x => x.i.id + x.lamp).join()}`; if (root.dataset.said === said) return; root.dataset.said = said;
    const row = (lamp: 'high' | 'low', word: string): Node[] => { const mine = all.filter(x => x.lamp === lamp); return [el('span', {}, word, el('b', { textContent: String(mine.length) })), el('div', {}, ...(mine.length ? mine.map(({ i }) => { const b = el('button', { type: 'button', class: 'mc-lit-name', textContent: i.short(), tip: i.name() }); b.onclick = () => this.open(i.id, b); return b; }) : [el('i', { textContent: t('none') })]))]; };
    root.replaceChildren(el('h4', { textContent: t('What they call the price on {day}', { day: dayWords(page.allDays.from + day * DAY) }) }), ...(known ? [el('div', { class: 'mc-lit-rows' }, ...row('high', t('high')), ...row('low', t('low')))] : [el('p', { class: 'mc-asks', textContent: t('No indicator has a year of readings by then.') })]));
  }
  #card(i: Indicator): HTMLElement {
    const s = this.page.settings.state, name = el('button', { type: 'button', class: 'mc-card-name', textContent: i.name(), tip: t('Its past, how it is made and its record') });
    const root = el('div', { class: 'mc-card' }, el('div', { class: 'mc-card-head' }, name, this.#gauge(i.id) as unknown as Node), el('canvas', { class: 'mc-spark' }), el('p', { textContent: i.asks() }), el('div', { class: 'mc-card-foot' }, toggle(t('Draw'), s.on.includes(i.id), on => this.page.setOn(i.id, on)), toggle(t('In the bar'), s.pins.includes(i.id), on => this.page.setPin(i.id, on)), el('span', { class: 'mc-when', textContent: i.since.sure === 'none' || i.since.sure === 'old' ? '' : published(i, true) })));
    root.dataset.id = i.id; name.onclick = () => this.open(i.id, name); return root;
  }
  #fill(root: HTMLElement): void {
    const id = root.dataset.id!; this.page.want(id);
    const draw = (): boolean => { const r = this.page.make(id); if (!r) return false; paintSpark(root.querySelector('canvas')!, r, this.page.days, knownDay(r.made.read, this.page.day), this.page, false); this.#turn(root); return true; };
    if (!draw()) { const wait = window.setInterval(() => { if (!root.isConnected || draw()) window.clearInterval(wait); }, 150); }
  }
}

/**
 * A reading's past (`spark`), and what it was on the great highs and lows, found with hindsight: gone where it knows fewer than two of them. The two
 * pictures are one: the marks on the ruler are the marks on the line above it, and pointing at one shows its day on both.
 */
export class GreatDays {
  readonly #tags = el('canvas', { class: 'mc-spark mc-tags', role: 'img' }); readonly #said = el('p', { class: 'panel-note' });
  readonly root = el('div', {}, heading(t('Where it stood on the great highs and lows')), this.#tags, this.#said);
  #r: Ready | null = null; #day = 0; #own: readonly Tag[] = []; #ruler: Ruler | null = null; #lit: number | null = null; #card: HoverCard | null = null;
  constructor(private page: MacroPage, private spark: HTMLCanvasElement) {
    this.#tags.onpointermove = this.#tags.onpointerdown = e => { const box = this.#tags.getBoundingClientRect(), at = this.#ruler && tagAt(this.#ruler, e.clientX - box.left, e.clientY - box.top, e.pointerType === 'mouse' ? 12 : 18); this.#point(at?.tag ?? null, e.clientX, e.clientY); };
    this.#tags.onpointerleave = this.#tags.onpointercancel = () => this.#point(null, 0, 0);
  }
  fill(r: Ready, day: number): void {
    const { page } = this, { i } = r, v = r.made.read[day]!, own = tagsOf(page.turnsFrom(GREAT), r.made.read, page.days.n); this.#r = r; this.#day = day; this.#own = own.length < 2 ? [] : own; setHidden(this.root, own.length < 2);
    if (own.length >= 2) { const words = tagsSaid(own, v, i.say); this.#tags.setAttribute('aria-label', words); this.#said.textContent = `${words} ${t('Which days they were is known only now.')}`; } this.#paint();
  }
  #paint(): void {
    const { page } = this, r = this.#r; if (!r) return; const { i } = r; paintSpark(this.spark, r, page.days, this.#day, page, true, this.#own, this.#lit); if (!this.#own.length) return;
    const g = this.#tags.getContext('2d')!; g.font = '600 10px ui-sans-serif, system-ui, sans-serif'; this.#ruler = rulerOf(this.#own, page.days.from, r.made.read[this.#day]!, i.over ? [1] : i.marks ?? [], this.#tags.getBoundingClientRect().width, !!i.log || i.over, text => g.measureText(text).width, i.say);
    if (this.#ruler) paintRuler(this.#tags, this.#ruler, r.since, page.colorOf(i), page.palette, this.#lit);
  }
  /** A great day pointed at: its date, the price, what this read, and its place on both pictures. */
  #point(tag: Tag | null, x: number, y: number): void {
    const { page } = this, r = this.#r, day = tag?.day ?? null; this.#tags.style.cursor = tag ? 'pointer' : ''; if (day !== this.#lit) { this.#lit = day; this.#paint(); } if (!tag || !r) { this.#card?.hide(); return; }
    (this.#card ??= new HoverCard()).show([{ text: tag.side === 'high' ? t('Great high') : t('Great low'), bold: true }, { label: dayWords(page.days.from + tag.day * DAY), text: macroPrice(tag.side === 'high' ? page.days.h[tag.day]! : page.days.l[tag.day]!) }, { label: r.i.short(), text: r.i.say(tag.v) }, ...(tag.day < r.since ? [{ text: t('Before its rule was published.'), color: 'muted' as const, wrap: true }] : [])], x, y);
  }
}
/** What a reading's extremes were followed by, as the cases they are. */
export function recordOf(r: Ready, page: MacroPage): HTMLElement[] {
  const { days } = page, out: HTMLElement[] = [heading(t('Its record'))], all = (['high', 'low'] as const).map(side => ({ side, cases: casesOf(r.place, days, side, r.since) }));
  if (all.every(a => !a.cases.length)) return [];
  for (const { side, cases } of all) {
    if (!cases.length) continue;
    const known = cases.filter(c => c.known), shown = cases.slice(-6);
    const head = side === 'high' ? t('Among its highest twentieth so far') : t('Among its lowest twentieth so far');
    const count = r.since < 0 ? tn(cases.length, '{n} time', '{n} times') : t('{known} of {n} since it was published', { known: known.length, n: cases.length });
    out.push(el('p', { class: 'mc-case-head' }, el('b', { textContent: head }), el('span', { textContent: count })), el('table', { class: 'mc-cases' }, el('tbody', {}, ...shown.map(c => caseRow(c, days, page)))));
  }
  out.push(note(t('Each line is one stretch of days, not a rule: with so few of them, what followed says little about what will follow.'))); return out;
}
function caseRow(c: Case, days: Days, page: MacroPage): HTMLElement {
  const row = el('tr', { class: c.known ? '' : 'early', tip: c.known ? '' : t('Before the rule was published') }, el('td', { textContent: dayWords(days.from + c.day * DAY) }), el('td', { textContent: tn(c.days, '{n} day', '{n} days') }), el('td', { textContent: macroPrice(c.price) }), el('td', { textContent: Number.isFinite(c.after) ? t('{change} a year later', { change: changeText(c.after) }) : t('the year is not over') }));
  row.onclick = () => { const at = days.from + c.day * DAY; page.chart.go(at - 400 * DAY, at + 500 * DAY); }; return row;
}

export function toggle(label: string, on: boolean, set: (on: boolean) => void): HTMLButtonElement {
  const b = el('button', { type: 'button', class: 'led-btn mc-toggle', textContent: label }), show = (v: boolean): void => { b.dataset.state = v ? 'on' : 'off'; b.setAttribute('aria-pressed', String(v)); }; show(on);
  b.onclick = () => { const v = b.dataset.state !== 'on'; set(v); show(v); }; return b;
}

const monthOf = (at: number): string => dayWords(at).replace(/\b0?1\b,?\s?/, '').replace(/\s+/g, ' ').trim();
/** When and by whom, in a few words. */
export function published(i: Indicator, short = false): string {
  const { at, by, sure } = i.since;
  if (sure === 'old') return t('Older than Bitcoin');
  if (sure === 'none' || at === null) return by ? t('No date found, {by}', { by }) : t('No date found');
  const when = sure === 'day' ? dayWords(at) : sure === 'year' ? String(new Date(at).getUTCFullYear()) : sure === 'by' ? t('by {month}', { month: monthOf(Date.UTC(new Date(at).getUTCFullYear(), new Date(at).getUTCMonth(), 1)) }) : monthOf(at);
  return short || !by ? when : `${when}, ${by}`;
}
export function publishedLong(i: Indicator): string {
  const { sure } = i.since;
  if (sure === 'old') return t('A rule older than Bitcoin itself: nothing on this chart was used to make it.');
  if (sure === 'none') return `${published(i)}. ${t('Without one, nobody can say which part of its past it was made from, so none of it is marked here.')}`;
  return `${published(i)}. ${t('What is faint on the chart and dashed on its gauge was before that day: the rule was made knowing it.')}`;
}

/** A reading over all its days: solid from the day it was published, with the lines its author drew and the day pointed at. */
export function paintSpark(canvas: HTMLCanvasElement, r: Ready, days: Days, day: number, page: MacroPage, big: boolean, turns: readonly Tag[] = [], lit: number | null = null): void {
  const box = canvas.getBoundingClientRect(), ratio = pixelRatio(), w = box.width, h = box.height; if (w < 10) return;
  canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
  const g = canvas.getContext('2d')!, p = page.palette, d = r.made.read, n = Math.min(days.n, d.length), log = !!r.i.log || r.i.over; g.scale(ratio, ratio); g.clearRect(0, 0, w, h);
  let first = 0; while (first < n && !Number.isFinite(d[first]!)) first++; if (first >= n - 2) return;
  const f = (v: number): number => log ? Math.log(Math.max(1e-12, v)) : v, seen = Array.from(d.subarray(first, n)).filter(v => Number.isFinite(v) && (!log || v > 0)).map(f).sort((a, b) => a - b);
  // The scale leaves out the wildest two hundredths at each end, which would flatten all the rest.
  let lo = seen[Math.floor(seen.length * 0.004)]!, hi = seen[Math.ceil(seen.length * 0.996) - 1]!; for (const m of r.i.marks ?? []) { if (log && !(m > 0)) continue; lo = Math.min(lo, f(m)); hi = Math.max(hi, f(m)); } if (!(hi > lo)) hi = lo + 1;
  const left = 2, right = w - (big ? 54 : 2), top = 5, foot = h - (big ? 16 : 4), x = (i: number): number => left + (i - first) / Math.max(1, n - 1 - first) * (right - left), y = (v: number): number => foot - (Math.min(hi, Math.max(lo, f(v))) - lo) / (hi - lo) * (foot - top);
  g.font = '10px ui-sans-serif, system-ui, sans-serif'; g.textBaseline = 'middle'; g.lineWidth = 1;
  const marks = r.i.over ? [1] : r.i.marks ?? [];
  for (const m of marks) { if (log && !(m > 0)) continue; g.strokeStyle = p.muted; g.globalAlpha = 0.6; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(left, y(m)); g.lineTo(right, y(m)); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; if (big) { g.fillStyle = p.muted; g.fillText(r.i.say(m), right + 9, y(m)); } }
  const step = Math.max(1, Math.floor((n - first) / (w * 2)));
  const run = (a: number, b: number, alpha: number): void => { g.globalAlpha = alpha; g.beginPath(); let on = false; for (let i = a; i < b; i += step) { const v = d[i]!; if (!Number.isFinite(v) || (log && !(v > 0))) { on = false; continue; } if (on) g.lineTo(x(i), y(v)); else { g.moveTo(x(i), y(v)); on = true; } } g.stroke(); g.globalAlpha = 1; };
  g.strokeStyle = page.colorOf(r.i); g.lineWidth = big ? 1.6 : 1.2; g.lineJoin = 'round'; const since = Math.max(first, Math.min(n, r.since)); run(first, since + 1, 0.4); run(since, n, 1);
  if (big) { g.fillStyle = p.muted; g.textAlign = 'center'; for (let year = new Date(days.from + first * DAY).getUTCFullYear() + 1, last = -99; year < 2100; year++) { const i = (Date.UTC(year, 0, 1) - days.from) / DAY; if (i > n) break; const at = x(i); if (at - last < 40) continue; last = at; g.fillText(String(year), at, h - 6); } g.textAlign = 'left'; }
  if (big && r.since > first && r.since < n) { const at = x(r.since); g.strokeStyle = p.text; g.globalAlpha = 0.5; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(at, top); g.lineTo(at, foot); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; g.fillStyle = p.muted; const text = t('published'), wide = g.measureText(text).width; g.fillText(text, at + 4 + wide > right ? at - 4 - wide : at + 4, top + 4); }
  // The great highs and lows on the line itself, the ones the ruler under it lays out by what they read.
  const inks = heatInks(p); for (const q of turns) { if (log && !(q.v > 0)) continue; const at = x(q.day), up = q.side === 'high'; if (q.day === lit) { g.strokeStyle = up ? inks.high : inks.low; g.lineWidth = 1.5; g.beginPath(); g.moveTo(at, top); g.lineTo(at, foot); g.stroke(); } paintTurn(g, at, Math.max(top + 7, Math.min(foot - 7, y(q.v) + (up ? -3 : 3))), q.side, q.day >= r.since, up ? inks.high : inks.low, p, q.day === lit ? 5 : 3.2); }
  const v = d[Math.min(day, n - 1)]!; if (Number.isFinite(v)) { g.fillStyle = p.bg; g.strokeStyle = page.colorOf(r.i); g.lineWidth = 2; g.beginPath(); g.arc(x(Math.min(day, n - 1)), y(v), big ? 4 : 3, 0, 2 * Math.PI); g.fill(); g.stroke(); }
}
