import { DAY, type Days } from '../../../macro/candles.ts';
import type { Pt } from '../../geometry.ts';
import type { Ctx } from '../context.ts';
import { compactMoney } from '../money.ts';
import type { Opt, Tool } from '../tool.ts';
import { atEnd, changeText, coins, dayWords, figure, money, shareText, t, tn } from '../words.ts';

/** The average price of what was traded since a day, weighed by the coins, with its spread as a growth, one value a day from `a` to the last. */
export function vwap(days: Days, a: number): { mean: Float64Array; spread: Float64Array } {
  const n = days.n - a, mean = new Float64Array(n), spread = new Float64Array(n); let dollars = 0, held = 0, square = 0;
  for (let i = 0; i < n; i++) { const d = a + i, p = (days.h[d]! + days.l[d]! + days.c[d]!) / 3, v = Math.max(days.v[d]!, 0) / p; dollars += v * p; held += v; square += v * Math.log(p) ** 2; const m = held > 0 ? dollars / held : p, lm = Math.log(m); mean[i] = m; spread[i] = held > 0 ? Math.sqrt(Math.max(0, square / held - lm * lm)) : 0; } return { mean, spread };
}
export interface Profile { readonly lo: number; readonly step: number; readonly at: Float64Array; readonly up: Float64Array; readonly total: number; readonly most: number; readonly from: number; readonly to: number }
/**
 * The dollars traded in a stretch by price: each day's spread evenly, in growth, over the prices it covered. `most` is the row with the most, and
 * `from` to `to` the rows round it that hold seven tenths of all.
 */
export function profileOf(days: Days, a: number, b: number, rows: number): Profile | null {
  let lo = Infinity, hi = 0; for (let i = a; i <= b; i++) { lo = Math.min(lo, days.l[i]!); hi = Math.max(hi, days.h[i]!); } if (!(hi > lo) || !(lo > 0)) return null; const l0 = Math.log(lo), step = Math.log(hi / lo) / rows, at = new Float64Array(rows), up = new Float64Array(rows); let total = 0;
  for (let i = a; i <= b; i++) { const v = days.v[i]!; if (!(v > 0)) continue; const x0 = (Math.log(days.l[i]!) - l0) / step, x1 = Math.max(x0 + 1e-6, (Math.log(days.h[i]!) - l0) / step); total += v; for (let r = Math.max(0, Math.floor(x0)); r < rows && r < x1; r++) { const part = v * (Math.min(x1, r + 1) - Math.max(x0, r)) / (x1 - x0); at[r]! += part; if (days.c[i]! >= days.o[i]!) up[r]! += part; } }
  if (!total) return null; let most = 0; for (let r = 1; r < rows; r++) if (at[r]! > at[most]!) most = r; let from = most, to = most, held = at[most]!; while (held < 0.7 * total && (from > 0 || to < rows - 1)) { const below = from > 0 ? at[from - 1]! : -1, above = to < rows - 1 ? at[to + 1]! : -1; if (above >= below) held += at[++to]!; else held += at[--from]!; } return { lo, step, at, up, total, most, from, to };
}
const priceIn = (p: Profile, r: number): number => p.lo * Math.exp(r * p.step);
function rowsFor(c: Ctx): number { const n = c.opt('rows', '0'); return n === '0' ? 48 : Math.max(12, Math.min(200, Number(n) || 48)); }
function bars(c: Ctx, p: Profile, x0: number, wide: number, right: boolean): void {
  const top = p.at[p.most]!, way = right ? -1 : 1, box = (r: number, from: number, to: number): Pt[] => { const y0 = c.pr.y(priceIn(p, r)) - 0.5, y1 = c.pr.y(priceIn(p, r + 1)) + 0.5; return [{ x: x0 + way * from, y: y0 }, { x: x0 + way * to, y: y0 }, { x: x0 + way * to, y: y1 }, { x: x0 + way * from, y: y1 }]; };
  for (let r = 0; r < p.at.length; r++) { const w = wide * p.at[r]! / top, u = wide * p.up[r]! / top, inside = r >= p.from && r <= p.to; if (w < 0.3) continue; c.fill(box(r, 0, u), { alpha: inside ? 0.6 : 0.3, ink: 'good', soft: true }); c.fill(box(r, u, w), { alpha: inside ? 0.6 : 0.3, ink: 'bad', soft: true }); }
}
function marks(c: Ctx, p: Profile, from: number, end: number): void {
  const poc = priceIn(p, p.most + 0.5); c.level(poc, from, end, { w: 2 }); for (const q of [priceIn(p, p.from), priceIn(p, p.to + 1)]) c.level(q, from, end, { w: 1, dash: [4, 4] }); c.text({ x: Math.min(c.pr.w - 6, Math.max(6, c.pr.x(end) + 6)), y: c.pr.y(poc) - 8 }, `${t('Most traded')} ${money(poc)}`, { align: c.pr.x(end) > c.pr.w - 140 ? 'right' : 'left' });
}
const rows = (p: Profile): ReturnType<typeof figure>[] => [figure(t('Most traded'), money(priceIn(p, p.most + 0.5))), figure(t('Seven tenths between'), `${money(priceIn(p, p.from))} – ${money(priceIn(p, p.to + 1))}`), figure(t('Dollars traded'), compactMoney(p.total)), figure(t('On days that rose'), shareText(p.up.reduce((s, x) => s + x, 0) / p.total))];
const ROWS: Opt = { kind: 'pick', label: () => t('Rows'), start: '0', of: () => [['0', t('By itself')], ['24', '24'], ['80', '80'], ['140', '140']] };

export const VOLUME: readonly Tool[] = [
  {
    id: 'avwap', family: 'volume', points: 1, ruler: 'none', look: { width: 2, color: 'amber' }, tested: 'price', auto: 'point', steps: () => [t('The day to start from')], glyph: '<path d="M3 8c4 9 9 9 18 3"/><circle cx="3.5" cy="8.5" r="1.6"/><path d="M8 20v-4M12 20v-6M16 20v-3"/>',
    name: () => t('Average price since'), says: () => t('The average price of everything traded since a day (an anchored VWAP): whether those who came in since then are ahead.'), opts: { bands: { kind: 'pick', label: () => t('Spread around it'), start: '0', of: () => [['0', t('None')], ['1', '1'], ['2', '2'], ['3', '3']] } },
    build(c) {
      const days = c.days; if (!days) { c.dot(c.q[0]!, 4); return; } const a = c.day(c.a[0]!.t), v = c.memo('vwap', () => vwap(days, a)), n = v.mean.length, step = Math.max(1, Math.floor(1 / Math.max(0.05, c.pr.x(c.timeOf(a + 1)) - c.pr.x(c.timeOf(a))) * 1.5)), path = (k: number): Pt[] => { const pts: Pt[] = []; for (let i = 0; i < n; i += step) pts.push(c.at(c.timeOf(a + i), v.mean[i]! * Math.exp(k * v.spread[i]!))); pts.push(c.at(c.timeOf(a + n - 1), v.mean[n - 1]! * Math.exp(k * v.spread[n - 1]!))); return pts; };
      for (let k = Number(c.opt('bands', '0')); k > 0; k--) { c.fill([...path(-k), ...path(k).reverse()], { alpha: 0.05, soft: true }); for (const s of [-k, k]) c.line(path(s), { w: 1, alpha: 0.55 }); } c.line(path(0), { mark: 'price' }); c.dot(c.at(c.timeOf(a), v.mean[0]!), 4); const e = path(0).pop()!; c.text({ x: e.x + 5, y: e.y }, money(v.mean[n - 1]!));
    },
    figures(c) { const days = c.days; if (!days) return []; const a = c.day(c.a[0]!.t), v = c.memo('vwap', () => vwap(days, a)), m = v.mean[v.mean.length - 1]!, now = days.c[days.n - 1]!; let above = 0; for (let i = 0; i < v.mean.length; i++) if (days.c[a + i]! >= v.mean[i]!) above++; return [figure(t('Average price'), money(m)), figure(t('The price now'), `${money(now)} · ${changeText(now / m - 1)}`, now >= m ? 'ok' : 'no'), figure(t('Days above it'), shareText(above / v.mean.length)), figure(t('Since'), dayWords(c.a[0]!.t))]; },
  },
  {
    id: 'profile', family: 'volume', points: 2, ruler: 'none', look: { width: 1, color: 'amber' }, tested: 'price', auto: 'range', steps: () => [t('Where the stretch starts'), t('Where it ends')], glyph: '<path d="M4 3v18"/><path d="M4 6h5M4 9.5h9M4 13h14M4 16.5h7"/>',
    name: () => t('Volume by price'), says: () => t('Where the money changed hands in a stretch, and the price where most of it did. Each day’s dollars are spread over the prices it covered.'), opts: { rows: ROWS },
    build(c) { const days = c.days, t0 = Math.min(c.a[0]!.t, c.a[1]!.t), t1 = Math.max(c.a[0]!.t, c.a[1]!.t), x0 = c.pr.x(t0), x1 = c.pr.x(t1); for (const x of [x0, x1]) c.line([{ x, y: -9 }, { x, y: c.pr.h + 9 }], { w: 1, alpha: 0.4 }); if (!days) return; const p = c.memo(`profile|${rowsFor(c)}`, () => profileOf(days, c.day(t0), c.day(t1), rowsFor(c))); if (!p) return; bars(c, p, x0, Math.max(30, (x1 - x0) * 0.7), false); marks(c, p, t0, c.t1); },
    figures(c) { const days = c.days; if (!days) return []; const p = c.memo(`profile|${rowsFor(c)}`, () => profileOf(days, c.day(Math.min(c.a[0]!.t, c.a[1]!.t)), c.day(Math.max(c.a[0]!.t, c.a[1]!.t)), rowsFor(c))); return p ? rows(p) : []; },
  },
  {
    id: 'profilefrom', family: 'volume', points: 1, ruler: 'none', look: { width: 1, color: 'amber' }, tested: 'price', auto: 'point', steps: () => [t('The day to start from')], glyph: '<path d="M20 3v18"/><path d="M20 6h-5M20 9.5h-9M20 13H6M20 16.5h-7"/><circle cx="4" cy="4.5" r="1.5"/>',
    name: () => t('Volume by price since'), says: () => t('The same from a day until now, at the right edge.'), opts: { rows: ROWS },
    build(c) { const days = c.days, t0 = c.a[0]!.t, x0 = c.pr.x(t0); c.line([{ x: x0, y: -9 }, { x: x0, y: c.pr.h + 9 }], { w: 1, alpha: 0.6 }); c.dot(c.q[0]!, 4); if (!days) return; const p = c.memo(`from|${rowsFor(c)}`, () => profileOf(days, c.day(t0), days.n - 1, rowsFor(c))); if (!p) return; bars(c, p, c.pr.w, Math.min(c.pr.w * 0.24, 260), true); marks(c, p, t0, c.t1); },
    figures(c) { const days = c.days; if (!days) return []; const p = c.memo(`from|${rowsFor(c)}`, () => profileOf(days, c.day(c.a[0]!.t), days.n - 1, rowsFor(c))); return p ? rows(p) : []; },
  },
  {
    id: 'costday', family: 'volume', points: 1, btc: true, ruler: 'none', look: { width: 1, color: 'purple' }, tested: 'price', auto: 'point', steps: () => [t('The day')], glyph: '<path d="M5 3v18"/><path d="M5 5h3M5 8h7M5 11h12M5 14h6M5 17h9M5 20h4"/><circle cx="19" cy="6" r="2"/>',
    name: () => t('Coins’ cost on a day'), says: () => t('Read from the chain, not from an exchange: at which prices all the coins there were on that day had last moved, and how much of them was in profit.'),
    build(c) {
      const cost = c.env.cost, a = c.a[0]!, x = c.pr.x(a.t); c.line([{ x, y: -9 }, { x, y: c.pr.h + 9 }], { w: 1, alpha: 0.6 }); const col = cost ? cost.columnAt(a.t) : -1; if (!cost || col < 0 || !c.days) return; const v = c.memo('column', () => cost.column(col)), top = Math.max(...v), price = c.days.c[c.day(a.t)]!, room = Math.min(c.pr.w * 0.26, 280), way = x + room > c.pr.w ? -1 : 1, half = 10 ** (0.5 / cost.per);
      for (let r = 0; r < cost.rows; r++) { if (!(v[r]! > top * 0.002)) continue; const p = cost.price(r), y0 = c.pr.y(p / half) - 0.3, y1 = c.pr.y(p * half) + 0.3; if (y0 < 0 || y1 > c.pr.h) continue; const w = room * v[r]! / top * way; c.fill([{ x, y: y0 }, { x: x + w, y: y0 }, { x: x + w, y: y1 }, { x, y: y1 }], { alpha: 0.55, ink: p <= price ? 'good' : 'bad', soft: true }); } let most = 0; for (let r = 1; r < v.length; r++) if (v[r]! > v[most]!) most = r; c.level(cost.price(most), a.t, c.t1, { w: 1.4, dash: [4, 4] }); c.dot(c.at(a.t, price), 4);
    },
    figures(c) { const cost = c.env.cost, a = c.a[0]!; const col = cost ? cost.columnAt(a.t) : -1; if (!cost || col < 0 || !c.days) return [figure(t('The chain’s map'), cost ? t('Starts later') : t('Not loaded yet'))]; const v = c.memo('column', () => cost.column(col)), price = c.days.c[c.day(a.t)]!; let all = 0, won = 0, most = 0; v.forEach((x, r) => { all += x; if (cost.price(r) <= price) won += x; if (x > v[most]!) most = r; }); return [figure(t('Coins'), coins(all)), figure(t('In profit'), shareText(won / all)), figure(t('Most of them last moved at'), `${money(cost.price(most))} · ${coins(v[most]!)}`), figure(t('Map of'), dayWords(cost.time(col) - DAY))]; },
  },
];
