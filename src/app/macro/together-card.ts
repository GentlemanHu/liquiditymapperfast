import { t, tn } from '../i18n.ts';
import { el } from '../dom.ts';
import { isCoarse } from '../device.ts';
import { heading, note, openPanel } from '../ui.ts';
import { OFF_BY, RUNS_ON, TOO_ROUGH, UNTOLD } from './ahead.ts';
import { DAY } from './candles.ts';
import { GreatDays, paintSpark, publishedLong, recordOf, toggle } from './cards.ts';
import { INDICATORS, groupName, indicator, leansOf } from './catalog.ts';
import { dayWords, shareText } from './dates.ts';
import { knownDay } from './math.ts';
import { HIGH, LOW } from './meter.ts';
import type { MacroPage } from './page.ts';
import { AllDial } from './together-key.ts';
import { heatInks } from './together-map.ts';
import { ALL_SIGNALS, FAMILIES, TOGETHER, VOTERS, hundred, spanOn, voteOf, votersOf, votesSaid } from './together.ts';

/**
 * How the reading of all signals comes about, as one picture that is its recipe: a row for each family with a mark for every signal in it, from as
 * low as it has ever stood to as high; a ring at the average of the row; and through the four rings' average a line down to the last row, where the
 * reading stands. It opens in that order, the marks first, and follows the day pointed at. A mark says its name, and opens its own card.
 */
class Recipe {
  readonly root = el('div', { class: 'mc-recipe' }); readonly said = el('button', { type: 'button', class: 'mc-recipe-said mc-flat' });
  readonly #marks = new Map<string, HTMLElement>(); readonly #rings: HTMLElement[] = []; readonly #counts: HTMLElement[] = []; readonly #sum = el('u', {}); readonly #ends = [el('s', { class: 'low' }), el('s', { class: 'high' })]; readonly #line = el('div', { class: 'mc-recipe-line' }, el('i', {})); readonly #total = el('b', {}); #near = '';
  constructor(private page: MacroPage) {
    const rows = FAMILIES.flatMap(f => {
      const mine = votersOf(f), ring = el('u', {}), count = el('b', {}), track = el('div', { class: 'mc-recipe-row' }, ...mine.map(i => { const m = el('i', {}); this.#marks.set(i.id, m); return m; }), ring); this.#rings.push(ring); this.#counts.push(count);
      const pick = (e: PointerEvent): void => { const box = track.getBoundingClientRect(), at = (e.clientX - box.left) / box.width, off = (id: string): number => Math.abs(Number(this.#marks.get(id)!.style.getPropertyValue('--p')) - at), best = mine.map(i => i.id).sort((a, b) => off(a) - off(b))[0]!; this.#point(off(best) * box.width < 26 ? best : ''); };
      track.onpointermove = pick; track.onpointerdown = pick; track.onpointerleave = e => { if (e.pointerType !== 'touch') this.#point(''); };
      // A finger covers the mark it points at: it reads the name first, and opens the card from there.
      track.onclick = e => { if ((e as PointerEvent).pointerType !== 'touch') this.#open(track); };
      return [el('span', {}, groupName(f), el('i', { textContent: String(mine.length) })), track, count];
    });
    this.root.append(...rows, el('span', { class: 'mc-recipe-all', textContent: t('All four') }), el('div', { class: 'mc-recipe-row mc-recipe-all' }, ...this.#ends, this.#sum), this.#total, el('div', { class: 'mc-recipe-ends' }, el('span', { textContent: t('as low as ever') }), el('span', { textContent: t('as high as ever') })), this.#line);
    this.root.setAttribute('role', 'img'); this.said.onclick = () => this.#open(this.said);
    // The marks set out from the middle, the rings close round them, and the line runs down to what comes of it.
    this.root.classList.add('born'); for (const m of this.#marks.values()) m.style.setProperty('--p', '0.5'); void this.root.offsetWidth;
  }
  #open(at: HTMLElement): void { if (this.#near) this.page.about(this.#near, at); }
  #point(id: string): void { if (id === this.#near) return; this.#marks.get(this.#near)?.classList.remove('near'); this.#near = id; this.#marks.get(id)?.classList.add('near'); this.#words(); }
  #words(): void {
    const i = indicator(this.#near), r = i ? this.page.ready(i.id) : null; this.said.disabled = !r; if (!i || !r) { this.said.textContent = isCoarse() ? t('Each mark is one signal. Touch it for its name.') : t('Each mark is one signal. Point at it for its name.'); return; }
    const day = knownDay(r.made.read, this.page.day), v = r.made.read[day]!, place = r.place[day]!;
    this.said.replaceChildren(el('b', { textContent: i.name() }), ` ${Number.isFinite(v) ? i.say(v) : '–'}${Number.isFinite(place) ? `, ${t('higher than {share} of the days before', { share: shareText(place) })}` : ''}${leansOf(i.id) < 0 ? ` (${t('high means the price is low, so it is turned round')})` : ''}`);
  }
  turn(): void {
    const { page } = this, now = page.allOn(), inks = heatInks(page.palette); this.root.classList.toggle('none', !now); if (!now) return;
    const put = (n: HTMLElement, v: number): void => { const p = v.toFixed(4); if (n.style.getPropertyValue('--p') !== p) n.style.setProperty('--p', p); };
    for (const i of VOTERS) {
      const m = this.#marks.get(i.id)!, r = page.ready(i.id), p = r?.place[now.day] ?? NaN, v = leansOf(i.id) < 0 ? 1 - p : p; m.hidden = !Number.isFinite(v); if (m.hidden) continue;
      put(m, v); m.style.setProperty('--ink', v >= HIGH ? inks.high : v <= LOW ? inks.low : ''); m.classList.toggle('end', v >= HIGH || v <= LOW);
    }
    now.votes.forEach((v, k) => { put(this.#rings[k]!, v); this.#counts[k]!.textContent = hundred(v); }); put(this.#sum, now.read); put(this.#line, now.read); this.#total.textContent = hundred(now.read);
    put(this.#ends[0]!, now.ends?.low ?? 0); put(this.#ends[1]!, now.ends?.high ?? 1); this.root.ariaLabel = `${ALL_SIGNALS.name()} ${hundred(now.read)}. ${votesSaid(now.votes)}`; this.#words();
  }
}

/** The pop-up of all signals: the recipe, where the reading has been, how much the four agree, and what it is worth. */
export function openAll(page: MacroPage, at: HTMLElement): void {
  let off = (): void => {}, wait = 0; page.want(TOGETHER);
  openPanel(at, { title: ALL_SIGNALS.name(), width: 480, align: 'left', stays: true, onClose: () => { off(); window.clearInterval(wait); } }, (_tools, body) => {
    const recipe = new Recipe(page), dial = new AllDial('card'), said = el('p', { class: 'mc-said' }), words = el('span', {}), spark = el('canvas', { class: 'mc-spark big' }), great = new GreatDays(page), agree = note(''), record = el('div', { class: 'mc-record' }); let seen = '';
    said.append(el('span', { class: 'mc-said-dial' }, dial.root as unknown as Node), words); const votes = { neither: 0, curve: 0, twice: 0, votes: 0 }; for (const i of INDICATORS) votes[voteOf(i)]++;
    const fill = (): boolean => {
      const r = page.make(TOGETHER), now = page.allOn(), { look } = page, key = `${r ? page.days.n : 0}|${now?.day}|${now?.read}|${look.face}|${look.light}|${look.back}|${page.palette.label}`; if (key === seen) return !!r; const first = !seen.startsWith(String(page.days.n)); seen = key;
      recipe.turn(); dial.turn(look, now, look.back ? page.allOn(look.back) : null); if (!r) { words.textContent = t('Loading its past…'); return false; }
      if (!now) { words.textContent = t('On this day not all four had a year behind them.'); agree.textContent = ''; return true; }
      words.replaceChildren(el('b', { textContent: t('{n} of 100', { n: hundred(now.read) }) }), ` ${dayWords(page.allDays.from + now.day * DAY)}${Number.isFinite(now.place) ? ` · ${t('higher than {share} of the days before', { share: shareText(now.place) })}` : ''}`); paintSpark(spark, r, page.days, now.day, page, true);
      const span = spanOn(page.votes!, now.day)!; agree.textContent = `${t('On this day the four lie between {low} ({lowName}) and {high} ({highName}), closer together than on {share} of the days before.', { low: hundred(span.from), lowName: groupName(span.low), high: hundred(span.to), highName: groupName(span.high), share: shareText(span.closer) })} ${t('Four votes are hardly more than one opinion, though: all of them are made with the same price, and they mostly rise and fall together.')}`;
      great.fill(r, now.day); if (first) record.replaceChildren(...recordOf(r, page)); return true;
    };
    body.append(el('p', { class: 'mc-asks', textContent: ALL_SIGNALS.asks() }), recipe.root, recipe.said, said, el('div', { class: 'mc-choices' }, toggle(t('Draw it'), page.settings.state.on.includes(TOGETHER), on => page.setOn(TOGETHER, on))), note(t('Drawn, it has a row for each of its {n} signals under it, in the colour of the scale’s top where the price stood high by that signal and of its foot where it stood low. A row is thin until the day its signal was published, for nobody could read it before. Point at a row, and the price above turns to its colours.', { n: VOTERS.length })), spark, great.root, heading(t('How much they agree')), agree, heading(t('How it is made')), note(ALL_SIGNALS.how()),
      note(`${t('{n} of the {all} indicators have a vote.', { n: VOTERS.length, all: INDICATORS.length })} ${tn(votes.curve, '{n} curve has none: it was fitted to the past it would judge.', 'The {n} curves have none: they were fitted to the past they would judge.')} ${t('{twice} are another one under a second name, and {neither} say nothing of the price by themselves.', { twice: votes.twice, neither: votes.neither })}`),
      heading(t('What if')), note(t('Point right of today, at a price on the chart, and every row runs on until that day, as if the price went there in equal steps; the reading and its gauge go with them. Point there in the strip instead: in the line at the top the height is a reading, and the chart shows its price; on a row it is the nearest price at which that signal would be among its lowest or its highest. Press to keep it, and pull its ring.')),
      note(`${t('This was tried on the days of 2014 to 2023, given the price that came. After {days} days the reading of all was within {half} points half of the time and within {most} nine times of ten; after {later} days within {half2} and {most2}.', { days: OFF_BY.days[0], half: OFF_BY.half[0], most: OFF_BY.most[0], later: OFF_BY.days[1], half2: OFF_BY.half[1], most2: OFF_BY.most[1] })} ${t('{n} of the {all} rows run on. {untold} follow from what people do with their coins, and no price tells that; {rough} came out too far off to be shown by themselves.', { n: RUNS_ON.size, all: VOTERS.length, untold: UNTOLD.size, rough: TOO_ROUGH.size })}`),
      heading(t('What it is worth')), note(t('It was tried once, by a rule fixed before the first number was seen. On the ten great highs and lows from 2013 to 2022 it told high from low better than 27 of the 33 signals it is made of, and not better than the best of them; and most of those signals were made by people who knew these days. It says where the price stands, not where it goes.')),
      heading(t('Published')), note(publishedLong(ALL_SIGNALS)), record, page.inGuide('macro-all'));
    if (!fill()) wait = window.setInterval(() => { if (fill()) window.clearInterval(wait); }, 150); off = page.tell(() => { fill(); }); requestAnimationFrame(() => { seen = ''; fill(); });
  });
}
