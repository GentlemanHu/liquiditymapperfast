import { t } from '../i18n.ts';
import type { Scene, Theme } from '../guide/figures.ts';
import { tintOf } from './skiron-map.ts';

/**
 * Skiron's moving figure (guide/figures.ts, shown in its panel and on its Guide page): three made-up maps and the two hours between them. In the first
 * hour the price falls and what is sold by force lands where the bars were long; in the second none comes, and the map is only followed by the next.
 * Where it rests, which is all a reader without motion sees, both hours stand with their maps behind them. Every number here is invented.
 */
type Ctx = CanvasRenderingContext2D;
/** What the figures share, handed over so that neither file has to load the other. */
export interface FigureKit {
  readonly smooth: (x: number) => number;
  readonly note: (g: Ctx, text: string, x: number, y: number, th: Theme, align?: CanvasTextAlign, color?: string, size?: number, weight?: number) => void;
  readonly strip: (g: Ctx, w: number, th: Theme, u: number, ms: number, rows: readonly (readonly [from: number, text: string])[]) => void;
  readonly fitSize: (g: Ctx, text: string, room: number, size: number, weight?: number) => number;
}
export interface FigureWords { readonly map: string; readonly falls: string; readonly quiet: string; readonly kept: string }

const MS = 17_000, ROWS = 16, STRIP = 44, FIRST = 18;
/** Shares by step, the lowest price first: sold by force below the price, bought above it. */
const MAPS: readonly { sell: readonly number[]; buy: readonly number[] }[] = [
  { sell: [0, 1, 2, 4, 12, 17, 8, 5, 2, 0, 0, 0, 0, 0, 0, 0], buy: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 5, 9, 14, 10, 7, 3] },
  { sell: [2, 6, 9, 5, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], buy: [0, 0, 0, 0, 0, 0, 1, 4, 9, 18, 14, 11, 8, 5, 3, 2] },
  { sell: [3, 7, 12, 8, 3, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], buy: [0, 0, 0, 0, 0, 0, 1, 3, 7, 13, 17, 10, 7, 4, 3, 1] },
];
/** The price at the end of each five minutes, in steps: before the first map, then its hour, then the quiet one. */
const BEFORE = [10.2, 9.4, 9.8, 9.5], HOURS = [[9.2, 9.5, 8.6, 7.7, 7.9, 6.6, 5.4, 4.7, 5.2, 5.0, 5.9, 6.4], [6.2, 6.7, 6.5, 7.0, 6.6, 6.9, 6.4, 6.6, 7.1, 6.8, 6.5, 6.7]] as const;
/** What landed in the first hour: when (in five minutes), at which price and how large. */
const LANDED = [[5.8, 6.1, 4], [6.5, 5.5, 7], [6.9, 5.1, 5], [7.3, 4.6, 6.5], [7.9, 4.9, 4], [9.4, 5.2, 3.5]] as const;
const START = 0.16, FELL = 0.45, NEXT = 0.52, CALM = 0.8;

export function skironScene(k: FigureKit, words: () => FigureWords): Scene {
  return { duration: MS, rest: 0.97, height: 268, draw(g, w, h, u, th) {
    g.fillStyle = th.bg; g.fillRect(0, 0, w, h);
    const x0 = 8, x1 = w - 8, top = STRIP + 6, foot = h - 20, tall = foot - top, block = Math.round(Math.max(58, Math.min(76, w * 0.19))), gap = 6, slot = (x1 - x0 - block - gap) / 28, y = (p: number): number => foot - p / ROWS * tall;
    // How many five minutes have passed since the first map.
    const gone = u < START ? 0 : u < FELL ? (u - START) / (FELL - START) * 12 : u < NEXT ? 12 : u < CALM ? 12 + (u - NEXT) / (CALM - NEXT) * 12 : 24, at = u < (FELL + NEXT) / 2 ? 0 : u < CALM + 0.02 ? 1 : 2, now = x0 + (4 + gone) * slot, hourX = (i: number): number => x0 + (4 + 12 * i) * slot;
    g.fillStyle = th.panel; g.fillRect(x0, top, x1 - x0, tall);
    g.save(); g.beginPath(); g.rect(x0, top, x1 - x0, tall); g.clip();
    // Each hour's map behind its candles, as far as the hour has come.
    for (let i = 0; i < 2; i++) {
      const from = hourX(i), to = Math.min(now, hourX(i + 1)); if (to <= from) continue;
      MAPS[i]!.sell.forEach((sell, row) => { const buy = MAPS[i]!.buy[row]!, share = Math.max(sell, buy); if (!share) return; g.globalAlpha = tintOf(share, 18); g.fillStyle = buy > sell ? th.bid : th.ask; g.fillRect(from + 1, Math.round(y(row + 1)), to - from - 1, Math.round(y(row)) - Math.round(y(row + 1))); });
    }
    g.globalAlpha = 1;
    const prices = [...BEFORE, ...HOURS[0], ...HOURS[1]], body = Math.max(2, slot * 0.6);
    prices.forEach((close, i) => {
      const age = 4 + gone - i; if (age <= 0) return;
      // The candle under way grows with its five minutes.
      const open = prices[i - 1] ?? 9.9, end = open + (close - open) * Math.min(1, age), x = x0 + (i + 0.5) * slot, wick = 0.25 + (i * 7 % 5) / 12, up = end >= open;
      g.fillStyle = th.text; g.fillRect(Math.round(x), y(Math.max(open, end) + wick), 1, y(Math.min(open, end) - wick) - y(Math.max(open, end) + wick));
      g.fillStyle = up ? th.bid : th.ask; g.fillRect(x - body / 2, y(Math.max(open, end)), body, Math.max(1.5, y(Math.min(open, end)) - y(Math.max(open, end))));
    });
    // What landed: the page's own marks of liquidations, each where the price stood.
    for (const [when, price, size] of LANDED) {
      const on = k.smooth((gone - when) / 0.5); if (on <= 0) continue;
      const x = x0 + (4 + when) * slot, r = size * (1 + (1 - on) * 1.4); g.globalAlpha = on;
      g.beginPath(); g.moveTo(x, y(price) - r); g.lineTo(x + r, y(price)); g.lineTo(x, y(price) + r); g.lineTo(x - r, y(price)); g.closePath();
      g.fillStyle = th.ask; g.fill(); g.lineWidth = 1.5; g.strokeStyle = th.dark ? '#ffffff' : '#14171c'; g.stroke();
    }
    g.globalAlpha = 1;
    // The block of the next hour, right of the newest candle: a new map stands there at once.
    const left = now + gap, right = left + block, map = MAPS[at]!, grown = k.smooth(u / 0.06), most = 18;
    g.fillStyle = th.bg; g.fillRect(left, top, x1 - left, tall); g.fillStyle = th.line; g.fillRect(left, top, 1, tall);
    map.sell.forEach((sell, row) => { const buy = map.buy[row]!, long = (block - 4) / most * grown, high = y(row) - y(row + 1) - 1.5; g.globalAlpha = 0.85; g.fillStyle = th.bid; g.fillRect(right - buy * long, y(row + 1), buy * long, high); g.fillStyle = th.ask; g.fillRect(right - (buy + sell) * long, y(row + 1), sell * long, high); });
    g.globalAlpha = 1; g.restore();
    const buy = map.buy.reduce((a, b) => a + b, 0), all = buy + map.sell.reduce((a, b) => a + b, 0), share = Math.round(buy / all * 100), name = t('Next hour');
    k.note(g, name, left + 5, top + 9, th, 'left', th.text, k.fitSize(g, name, block - 8, 11, 600), 600); k.note(g, `${share} %`, left + 5, top + 23, th, 'left', th.bid, 11, 700); k.note(g, `${100 - share} %`, left + 5, foot - 9, th, 'left', th.ask, 11, 700);
    g.strokeStyle = th.line; g.lineWidth = 1; g.strokeRect(x0 + 0.5, top + 0.5, x1 - x0 - 1, tall - 1);
    for (let i = 0; i < 3; i++) { const x = hourX(i); if (x > now + 1) continue; g.fillStyle = th.line; g.fillRect(Math.round(x), top, 1, tall); k.note(g, `${FIRST + i}:00`, x, foot + 10, th, 'center', th.muted, 10.5); }
    const said = words(); k.strip(g, w, th, u, MS, [[0, said.map], [START, said.falls], [(FELL + NEXT) / 2, said.quiet], [CALM + 0.02, said.kept]]);
  } };
}
