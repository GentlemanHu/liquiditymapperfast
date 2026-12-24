import { t } from '../../i18n.ts';
import { FOOT_H, type GuestRoom } from '../chart.ts';
import { caption, disc, fill, ink, type Room } from './marks.ts';
import { change, usd } from './say.ts';
import type { Scene } from './types.ts';

/**
 * Weeks nobody lived through: a price made up for a question, as a line from 100 on, and under it a bar for each week's step. It lies over the whole chart, axis and
 * dates too, since none of them has anything to do with it.
 */
export function paintMade(r: Room, box: GuestRoom, { closes, words }: NonNullable<Scene['made']>): void {
  const { g, p } = r, wide = box.axisX + box.axisW, n = closes.length - 1, steps = closes.slice(1).map((v, i) => v / closes[i]! - 1), top = 54, mid = box.h * 0.56, zero = box.h * 0.88, x = (k: number): number => box.w * (0.05 + 0.9 * k / n);
  const lo = Math.min(...closes), hi = Math.max(...closes), y = (v: number): number => mid - (mid - top) * (v - lo) / (hi - lo), most = Math.max(...steps.map(Math.abs)), tall = (s: number): number => (zero - box.h * 0.68) * s / most;
  g.save(); g.fillStyle = p.bg; g.fillRect(0, 0, wide, box.h + FOOT_H + 4); g.strokeStyle = p.line; g.lineWidth = 1; g.beginPath(); for (const at of [y(lo), y(hi), zero, zero - tall(most)]) { g.moveTo(0, Math.round(at) + 0.5); g.lineTo(box.w, Math.round(at) + 0.5); } g.moveTo(box.axisX + 0.5, 0); g.lineTo(box.axisX + 0.5, box.h); g.moveTo(0, box.h + 0.5); g.lineTo(wide, box.h + 0.5); g.stroke();
  g.font = '11px ui-sans-serif, system-ui, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillStyle = p.muted; for (const v of [lo, hi]) g.fillText(String(Math.round(v)), box.axisX + 6, y(v)); g.fillText(change(most), box.axisX + 6, zero - tall(most)); g.fillText('0 %', box.axisX + 6, zero);
  const each = (x(1) - x(0)) * 0.6; steps.forEach((s, i) => { g.fillStyle = fill(p, s < 0 ? 'loss' : 'profit'); g.fillRect((x(i) + x(i + 1)) / 2 - each / 2, Math.min(zero, zero - tall(s)), each, Math.abs(tall(s))); });
  g.strokeStyle = p.text; g.lineWidth = 1.8; g.lineJoin = 'round'; g.beginPath(); closes.forEach((v, k) => { if (k) g.lineTo(x(k), y(v)); else g.moveTo(x(k), y(v)); }); g.stroke(); g.fillStyle = p.text; closes.forEach((v, k) => { g.beginPath(); g.arc(x(k), y(v), 2.6, 0, 2 * Math.PI); g.fill(); });
  g.fillStyle = p.muted; g.textAlign = 'center'; for (const k of [1, n]) g.fillText(t('week {n}', { n: k }), (x(k - 1) + x(k)) / 2, box.h + FOOT_H / 2 + 0.5); caption(r, words, 10, 18, { muted: true }); caption(r, t('each week’s step'), 10, box.h * 0.68 - 13, { muted: true }); g.restore();
}

/**
 * Ten coins nobody ever had, each as high as the price on its sticker, and the price the last of them went for as a line. How far a coin stands under it is what it counts
 * for beyond its sticker, and only an outline: nobody has paid it.
 */
export function paintTen(r: Room, box: GuestRoom, { stickers, last, told }: NonNullable<Scene['ten']>): void {
  const { g, p } = r, wide = box.axisX + box.axisW, top = Math.max(86, box.h * 0.2), foot = box.h - 26, y = (v: number): number => foot - (foot - top) * v / Math.max(last, ...stickers), each = box.w * 0.92 / stickers.length, x = (i: number): number => box.w * 0.04 + each * (i + 0.5), bar = Math.min(38, each * 0.6), dollars = (v: number): string => usd(v).replace(/\.00$/, ''), sum = stickers.reduce((n, v) => n + v, 0);
  g.save(); g.fillStyle = p.bg; g.fillRect(0, 0, wide, box.h + FOOT_H + 4); g.strokeStyle = p.line; g.lineWidth = 1; g.beginPath(); for (const v of [0, last / 2]) { g.moveTo(0, Math.round(y(v)) + 0.5); g.lineTo(box.w, Math.round(y(v)) + 0.5); } g.moveTo(box.axisX + 0.5, 0); g.lineTo(box.axisX + 0.5, box.h); g.stroke();
  g.font = '11px ui-sans-serif, system-ui, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillStyle = p.muted; for (const v of [0, last / 2, last]) g.fillText(dollars(v), box.axisX + 6, y(v));
  stickers.forEach((v, i) => {
    g.globalAlpha = 0.45; g.fillStyle = p.muted; g.fillRect(x(i) - bar / 2, y(v), bar, foot - y(v)); g.globalAlpha = 1; if (told && v < last) { g.strokeStyle = ink(p, 'profit'); g.lineWidth = 1.4; g.setLineDash([4, 3]); g.strokeRect(x(i) - bar / 2 + 0.7, y(last), bar - 1.4, y(v) - y(last)); g.setLineDash([]); }
    disc(g, p, x(i), y(v), Math.min(9, each * 0.28), false); caption(r, dollars(v), x(i), foot + 13, { align: 'center' });
  });
  g.strokeStyle = p.ui; g.lineWidth = 1.8; g.beginPath(); g.moveTo(0, Math.round(y(last)) + 0.5); g.lineTo(box.w, Math.round(y(last)) + 0.5); g.stroke(); caption(r, t('the last price: {price}', { price: dollars(last) }), 10, y(last) - 11, { tone: 'accent' });
  caption(r, t('ten made-up coins and their stickers'), 10, 16, { muted: true }); if (told) { caption(r, t('at the last price: {sum}', { sum: dollars(last * stickers.length) }), 10, 36, { tone: 'accent' }); caption(r, t('by their stickers: {sum}', { sum: dollars(sum) }), 10, 53); } g.restore();
}
