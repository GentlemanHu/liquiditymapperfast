import { t, tn } from '../i18n.ts';
import { fitText } from '../text-fit.ts';
import type { Palette } from '../theme.ts';
import type { Analysis } from './lang/index.ts';
import type { ScriptCell, ScriptTable } from './protocol.ts';

/**
 * The tables scripts write (`table.row(...)`), as the map shows them (Karl, 2026-12-17, asked for by a user whose script counts its trades).
 * The script gives what a table says; the page and the person decide where it stands and how much of it shows, since a script cannot know
 * the columns beside the map, the panes under it, a phone, or the other scripts. A table stands in the map's legend, under the scripts' names,
 * top left: never over the newest candles. It says the newest candle (in a replay, the newest shown) whatever the pointer is on. One
 * button on the script's legend line folds it away (`ScriptRecord.folded`); on a phone and on a narrow map, which have no room for it, the same
 * button opens it in a panel (`tableElement`). A script with a table has a line in the map's legend even where it draws in a row of its own,
 * and one that draws nothing else has no row (`inPane`).
 */

/** Whether a script draws in a row of the Scripts pane: placed there, and drawing more than a table. */
export const inPane = (place: 'pane' | 'map', a: Pick<Analysis, 'table' | 'draws'> | null): boolean => place === 'pane' && !(a?.table && !a.draws);

/** One script's table to lay out: the script's id, its name and colour as its legend line has them, and the table. */
export interface TableAsk { id: string; name: string; color: string; table: ScriptTable }

/** The widest the tables may be and the tallest they may be together, as shares of the plot, and the widest in px. */
export const TABLE_SHARE_W = 0.42, TABLE_SHARE_H = 0.45, TABLE_MAX_W = 380;
/** The room tables have on a plot of `w` by `h`, beside the corner tools (`room`). */
export const tableRoom = (w: number, h: number, room: number): { width: number; height: number } => ({ width: Math.floor(Math.max(0, Math.min(room, TABLE_MAX_W, w * TABLE_SHARE_W))), height: Math.floor(h * TABLE_SHARE_H) });

const ROW_H = 14, GAP = 14, TOP = 8;
/** The most of a table's width the rows' names take where the values need the rest. */
const NAME_SHARE = 0.5;

interface Placed { text: string; x: number; y: number; right: boolean; ink: 'text' | 'muted' | string }
/** The tables laid out: their size, and the texts, swatches and hairlines that draw them from (0, 0). */
export interface TablesLayout { width: number; height: number; texts: Placed[]; swatches: { x: number; y: number; color: string }[]; lines: number[] }

/**
 * The column widths each script's table last had, so a figure a digit shorter does not move its column: they only grow, until the table has
 * another number of columns or needs less than two thirds of them.
 */
export type HeldWidths = Map<string, number[]>;
function hold(held: HeldWidths, id: string, widths: number[]): number[] {
  const was = held.get(id), sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
  const now = was && was.length === widths.length && sum(widths) > sum(was) * 2 / 3 ? widths.map((w, k) => Math.max(w, was[k]!)) : widths;
  held.set(id, now);
  return now;
}

/**
 * Lay the tables out in `room`, one under another, each headed by its script's name where `headed` (the legend lists more than one script).
 * Too wide a table loses its last columns, then its texts are cut; too tall ones share the height, and a table cut says what is left out.
 */
export function layoutTables(measure: (text: string) => number, asks: readonly TableAsk[], room: { width: number; height: number }, headed: boolean, held: HeldWidths = new Map()): TablesLayout {
  const out: TablesLayout = { width: 0, height: 0, texts: [], swatches: [], lines: [] };
  let y = 0, left = Math.floor(room.height / ROW_H);
  asks.forEach((ask, k) => {
    const { columns, rows } = ask.table, titled = columns.some(c => c), heads = (headed ? 1 : 0) + (titled ? 1 : 0);
    const share = Math.floor(left / (asks.length - k));
    if (share < heads + 1 || room.width < 60) return;
    // The widths each column asks: the names', then each value's with its title.
    const n = Math.max(columns.length, ...rows.map(r => r.length - 1), 0);
    const asked = Array.from({ length: n + 1 }, (_, c) => Math.ceil(Math.max(0, c > 0 && columns[c - 1] ? measure(columns[c - 1]!) : 0, ...rows.filter(r => c > 0 || r.length > 1).map(r => r[c] ? measure(r[c]!.text) : 0))));
    const widths = hold(held, ask.id, asked);
    let shown = n;
    const total = (m: number): number => widths.slice(0, m + 1).reduce((a, b) => a + b, 0) + GAP * m;
    while (shown > 1 && total(shown) > room.width) shown--;
    // One value too wide still: the names give way to half the room, then the value.
    let name = widths[0]!, value = shown ? widths[1]! : 0;
    if (shown && total(shown) > room.width) { name = Math.min(name, Math.max(Math.floor(room.width * NAME_SHARE), room.width - GAP - value)); value = Math.min(value, room.width - GAP - name); }
    const widthOf = (c: number): number => c === 0 ? Math.min(name, room.width) : shown === 1 ? value : widths[c]!;
    const right: number[] = []; { let x = widthOf(0); for (let c = 1; c <= shown; c++) { x += GAP + widthOf(c); right[c] = x; } }
    const width = shown ? right[shown]! : widthOf(0);
    // The rows that fit, with a line for what is left out.
    const cutColumns = n - shown, all = heads + rows.length + (cutColumns ? 1 : 0), fits = all <= share;
    const take = fits ? rows.length : Math.max(1, share - heads - 1), cutRows = rows.length - take;
    const foot = [cutRows > 0 ? tn(cutRows, '+{n} more row', '+{n} more rows') : '', cutColumns > 0 ? tn(cutColumns, '+{n} more column', '+{n} more columns') : ''].filter(Boolean).join(' · ');
    out.lines.push(y + 3);
    y += TOP;
    const put = (text: string, x: number, ink: Placed['ink'], max: number, isRight = false): void => { const s = fitText(measure, text, max); if (s) out.texts.push({ text: s, x, y: y + ROW_H / 2, right: isRight, ink }); };
    let wide = width;
    if (headed) { out.swatches.push({ x: 0, y: y + ROW_H / 2, color: ask.color }); const s = fitText(measure, ask.name, room.width - 12); put(s, 12, 'text', room.width - 12); wide = Math.max(wide, 12 + measure(s)); y += ROW_H; }
    if (titled) { for (let c = 1; c <= shown; c++) if (columns[c - 1]) put(columns[c - 1]!, right[c]!, 'muted', widthOf(c), true); y += ROW_H; }
    for (const row of rows.slice(0, take)) {
      const ink = (cell: ScriptCell, other: 'text' | 'muted'): string => cell.color || other;
      // A name alone heads the rows under it, across the table.
      if (row.length === 1) { const s = fitText(measure, row[0]!.text, room.width); put(s, 0, ink(row[0]!, 'text'), room.width); wide = Math.max(wide, measure(s)); }
      else { put(row[0]!.text, 0, ink(row[0]!, 'muted'), widthOf(0)); for (let c = 1; c <= shown; c++) if (row[c]) put(row[c]!.text, right[c]!, ink(row[c]!, 'text'), widthOf(c), true); }
      y += ROW_H;
    }
    if (foot) { const s = fitText(measure, foot, room.width); put(s, 0, 'muted', room.width); wide = Math.max(wide, measure(s)); y += ROW_H; }
    left -= heads + take + (foot ? 1 : 0);
    out.width = Math.max(out.width, Math.ceil(wide)); out.height = y;
  });
  return out;
}

const FONT = '11px ui-sans-serif, system-ui, sans-serif';

/**
 * The tables' picture, laid out and drawn once for each set of answers and each room, then copied: the legend is drawn again at every move of the
 * pointer, and a table changes once a second at most.
 */
export class TablesPicture {
  #canvas: HTMLCanvasElement | null = null;
  #held: HeldWidths = new Map();
  #was: { asks: readonly TableAsk[]; width: number; height: number; headed: boolean; palette: Palette; dpr: number } | null = null;
  width = 0; height = 0;

  /** Work out the picture for `asks`; its size is then `width` by `height` (0 where nothing shows). */
  set(asks: readonly TableAsk[], room: { width: number; height: number }, headed: boolean, palette: Palette, dpr: number): void {
    const w = this.#was;
    if (w && w.width === room.width && w.height === room.height && w.headed === headed && w.palette === palette && w.dpr === dpr && w.asks.length === asks.length
      && w.asks.every((a, k) => a.table === asks[k]!.table && a.name === asks[k]!.name && a.color === asks[k]!.color && a.id === asks[k]!.id)) return;
    this.#was = { asks, ...room, headed, palette, dpr };
    for (const id of this.#held.keys()) if (!asks.some(a => a.id === id)) this.#held.delete(id);
    if (!asks.length) { this.width = 0; this.height = 0; return; }
    const canvas = this.#canvas ??= document.createElement('canvas'), ctx = canvas.getContext('2d')!;
    ctx.font = FONT;
    const at = layoutTables(text => ctx.measureText(text).width, asks, room, headed, this.#held);
    this.width = at.width; this.height = at.height;
    if (!at.height) return;
    canvas.width = Math.max(1, Math.ceil(at.width * dpr)); canvas.height = Math.max(1, Math.ceil(at.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, at.width, at.height);
    ctx.font = FONT; ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.line; for (const y of at.lines) ctx.fillRect(0, y, at.width, 1);
    for (const s of at.swatches) { ctx.fillStyle = s.color || palette.vwap; ctx.fillRect(0, s.y - 4, 8, 8); }
    for (const x of at.texts) { ctx.textAlign = x.right ? 'right' : 'left'; ctx.fillStyle = x.ink === 'text' ? palette.text : x.ink === 'muted' ? palette.muted : x.ink; ctx.fillText(x.text, x.x, x.y); }
  }

  /** Copy it with its top left at (`x`, `y`) of `ctx`, whose pixels are the page's CSS pixels. */
  paint(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    if (!this.#canvas || !this.height) return;
    // On whole device pixels, or every letter is blurred where the screen's ratio is not a whole number.
    const m = ctx.getTransform(), dpr = this.#was!.dpr, at = (v: number, scale: number, move: number): number => (Math.round(v * scale + move) - move) / scale;
    ctx.drawImage(this.#canvas, at(x, m.a, m.e), at(y, m.d, m.f), this.#canvas.width / dpr, this.#canvas.height / dpr);
  }
}

/** The whole table as a page element, for the panel a phone and a narrow map open it in. */
export function tableElement(table: ScriptTable): HTMLElement {
  const root = document.createElement('table'); root.className = 'script-table';
  const n = Math.max(table.columns.length, ...table.rows.map(r => r.length - 1), 0);
  const cell = (tag: 'td' | 'th', text: string, color?: string): HTMLElement => { const c = document.createElement(tag); c.textContent = text; if (color) c.style.color = color; return c; };
  if (table.columns.some(c => c)) { const head = root.createTHead().insertRow(); head.append(cell('td', '')); for (let c = 0; c < n; c++) { const h = cell('th', table.columns[c] ?? ''); h.setAttribute('scope', 'col'); head.append(h); } }
  const body = root.createTBody();
  for (const row of table.rows) {
    const tr = body.insertRow(), name = cell('th', row[0]!.text, row[0]!.color); name.setAttribute('scope', row.length === 1 ? 'rowgroup' : 'row');
    tr.append(name);
    if (row.length === 1) { tr.className = 'heading'; (name as HTMLTableCellElement).colSpan = n + 1; continue; }
    for (let c = 1; c <= n; c++) tr.append(cell('td', row[c]?.text ?? '', row[c]?.color));
  }
  return root;
}

/** What the table's button says: it shows or folds the table, or opens it where the map has no room for one. */
export const tableButtonWords = (folded: boolean, sheet: boolean): string => sheet ? t('Open this script\'s table') : folded ? t('Show this script\'s table') : t('Fold this script\'s table away');
