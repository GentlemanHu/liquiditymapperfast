import { rgbaHex } from '../colour.ts';
import { t } from '../i18n.ts';
import type { LegendBlock } from '../positions/legend.ts';
import { fitText } from '../text-fit.ts';
import type { Palette } from '../theme.ts';
import { shareText, tintOf } from './skiron-map.ts';
import type { PastSaid } from './skiron-past.ts';
import type { LegendWords } from './skiron-words.ts';

/**
 * Skiron's lines in the map's legend, under the candle's figures as the PnL positions' (positions/legend.ts): what the map of the next hour says, and
 * over the hourly maps the scale they are tinted by, both sides against each other from nothing to the darkest shade, which says the share it stands for.
 */
const FONT = '11px ui-sans-serif, system-ui, sans-serif', ROW_H = 14, TOP = 7;
/** The room the "?" takes after the first line, px. */
export const WHY_W = 20;
/** One side's ramp on the scale's line, px. */
const RAMP_W = 44, RAMP_H = 8;

/** The two sides' shades against each other as a background of the page, forced selling at the left as on the legend's scale. */
export function sidesRamp(p: Palette): string {
  const steps = 6, stops = Array.from({ length: 2 * steps + 1 }, (_, i) => { const far = (i - steps) / steps; return rgbaHex(far < 0 ? p.ask : p.bid, tintOf(Math.abs(far), 1)); });
  return `linear-gradient(to right, ${stops.join(', ')}), ${p.bg}`;
}

export interface SkironLegend {
  readonly room: number; readonly palette: Palette; readonly words: LegendWords;
  /** Over the hourly maps: what their last drawing says (skiron-past.ts), else null. */
  readonly past: PastSaid | null;
  /** The room kept for the "?" and where it goes, in the drawing's own pixels; a phone has none. */
  readonly why: ((x: number, y: number) => void) | null;
}
let held: { key: string; block: LegendBlock } | null = null;

/** Laid out once for each words, room and palette, then only drawn: the pointer's layer draws the legend on every move. */
export function skironLegend(ctx: CanvasRenderingContext2D, o: SkironLegend): LegendBlock {
  const p = o.palette, max = Math.max(120, Math.floor(o.room - 14)), said = o.past, key = [max, p.bid, p.ask, p.text, p.muted, p.bg, o.why ? 1 : 0, o.words.texts.join('\n'), said ? `${said.state}${said.top}` : ''].join('|');
  if (held?.key === key) return held.block;
  const font = ctx.font; ctx.font = FONT;
  const wide = (text: string): number => ctx.measureText(text).width, room = max - (o.why ? WHY_W : 0), { texts, share, side } = o.words;
  const line = texts.find(text => wide(text) <= room) ?? fitText(wide, texts[texts.length - 1]!, room), lineW = wide(line);
  // The share stands in its side's colour, wherever the language puts it in the sentence.
  const cut = share ? line.lastIndexOf(share) : -1, before = cut > 0 ? wide(line.slice(0, cut)) : 0, after = cut > 0 ? wide(line.slice(0, cut + share.length)) : 0;
  let scale: { w: number; draw: (c: CanvasRenderingContext2D, x: number, mid: number) => void } | null = null;
  if (said?.state === 'drawn') {
    const most = `≥ ${shareText(said.top)}`, sell = t('forced selling'), buy = t('forced buying'), full = `${sell} ${most}`, tail = `${most} ${buy}`, note = t('of an hour\'s map');
    // With the sides' names and what the shares are of where there is room, else the two ends' shares alone.
    const [left, right] = wide(full) + wide(tail) + 2 * RAMP_W + 14 <= max ? [full, tail] : [most, most], ends = wide(left) + wide(right) + 2 * RAMP_W + 14, noted = ends + 8 + wide(note) <= max;
    scale = { w: ends + (noted ? 8 + wide(note) : 0), draw: (c, x, mid) => {
      c.fillStyle = p.text; c.fillText(left, x, mid + 4); const at = x + wide(left) + 6;
      c.fillStyle = p.bg; c.fillRect(at, mid - RAMP_H / 2, 2 * RAMP_W + 2, RAMP_H);
      for (let i = 0; i < RAMP_W; i++) for (const [ink, px] of [[p.ask, at + RAMP_W - 1 - i], [p.bid, at + RAMP_W + 2 + i]] as const) { c.globalAlpha = tintOf(i + 1, RAMP_W); c.fillStyle = ink; c.fillRect(px, mid - RAMP_H / 2, 1, RAMP_H); }
      c.globalAlpha = 1; c.fillStyle = p.text; c.fillText(right, at + 2 * RAMP_W + 8, mid + 4);
      if (noted) { c.fillStyle = p.muted; c.fillText(note, x + ends + 8, mid + 4); }
    } };
  } else if (said?.state === 'loading' || said?.state === 'failed') {
    const text = fitText(wide, said.state === 'loading' ? t('Loading the hourly maps…') : t('The hourly maps cannot be reached right now'), max);
    scale = { w: wide(text), draw: (c, x, mid) => { c.fillStyle = p.muted; c.fillText(text, x, mid + 4); } };
  }
  ctx.font = font;
  const width = Math.max(lineW + (o.why ? WHY_W : 0), scale?.w ?? 0), height = TOP + ROW_H * (scale ? 2 : 1) + 2, why = o.why;
  const block: LegendBlock = { width, height, paint: (c, x, y) => {
    c.save(); c.font = FONT; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    c.globalAlpha = 0.12; c.fillStyle = p.text; c.fillRect(x, y + 3, width, 1); c.globalAlpha = 1;
    const mid = y + TOP + ROW_H / 2;
    c.fillStyle = side ? p.text : p.muted;
    if (cut > 0 && side) { c.fillText(line.slice(0, cut), x, mid + 4); c.fillText(line.slice(cut + share.length), x + after, mid + 4); c.fillStyle = side === 'buy' ? p.bid : p.ask; c.fillText(share, x + before, mid + 4); }
    else c.fillText(line, x, mid + 4);
    scale?.draw(c, x, mid + ROW_H);
    c.restore();
    why?.(x + lineW + 6, mid);
  } };
  held = { key, block };
  return block;
}
