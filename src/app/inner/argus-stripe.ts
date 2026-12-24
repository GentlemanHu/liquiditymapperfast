import { el } from '../dom.ts';
import { deviceLength, pixelRatio, sharpens } from '../pixel-ratio.ts';
import { setTip, tipAbove } from '../tip.ts';
import { ABOVE, lampsOf, ROWS } from './argus-lamps.ts';

/**
 * Argus's stripe in the bottom bar: a strip of round lamps behind black glass, set into the bar as the frame-rate meter is and the same in every theme. What is
 * new runs in once from the right and stands still; from then on nothing is drawn until it says something else. The lamp at its right end is lit while
 * something else happened that it does not say. A press opens Argus's panel. What it says: argus-news.ts; its place in the bar: status-led.ts.
 */
/** From one lamp to the next, the rim of the glass, and the height of it all (CSS px). */
const PITCH = 2, RIM = 1, HEIGHT = ROWS * PITCH + 2 * RIM;
/** Dark columns before the words; between the arrow and them; and the room at the right end for the lamp (CSS px). */
const BEFORE = 3, AFTER_ARROW = 3, LAMP_ROOM = 20;
/** How many columns the words have on a stripe of this width. */
export const columnsOf = (width: number): number => Math.floor((width - 2 * RIM - LAMP_ROOM) / PITCH) - BEFORE;
/** What the arrow's colours have to stand out from: the glass where it is lightest. */
export const GLASS = '#161b18';
/** How long something new takes to run in. */
const RUN_MS = 4_500;
const TONES = { news: '#ffe9c9', warning: '#ffb02e', idle: '#8a837b' } as const, ARROWS = { up: [0x10, 0x18, 0x1c, 0x18, 0x10], down: [0x04, 0x0c, 0x1c, 0x0c, 0x04] } as const;

export interface Face {
  /** The same in several lengths, the fullest first: the first that fits is shown. */
  readonly words: readonly string[];
  readonly arrow: 'up' | 'down' | null; readonly tone: keyof typeof TONES; readonly lamp: boolean;
}
/** A text in lamps, or, where its letters are not among them (Japanese, Korean, Chinese), in small print; `wide`: how many columns it takes. */
type Written = { readonly columns: readonly number[]; readonly wide: number } | { readonly print: string; readonly wide: number };
const PRINT = '600 14px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif', PRINT_SPACE = 1;

/** The first of the texts that fits in `columns`, else the last. `measure`: how wide small print is (px). */
export function written(words: readonly string[], columns: number, measure: (text: string) => number): Written {
  let last: Written = { columns: [], wide: 0 };
  for (const text of words) { const lamps = lampsOf(text); last = lamps ? { columns: lamps, wide: lamps.length } : { print: text, wide: Math.ceil(measure(text) / PITCH) }; if (last.wide <= columns) return last; }
  return last;
}
const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class ArgusStripe {
  readonly root = el('div', { class: 'ar-stripe', role: 'button', tabIndex: 0 });
  readonly #canvas = el('canvas', { ariaHidden: 'true' }); readonly #ctx = this.#canvas.getContext('2d')!;
  #face: Face | null = null; #glass: HTMLCanvasElement | null = null; #strip: HTMLCanvasElement | null = null;
  /** The device's pixels to one of the page's, from one lamp to the next in them, where the first column begins, how many columns the words have, and where the words stand now. */
  #ratio = 1; #pitch = PITCH; #left = 0; #columns = 0; #at = BEFORE; #frame = 0;
  /** `colours`: the theme's of buying and of selling, for the arrow. */
  constructor(press: (at: HTMLElement) => void, private colours: () => { readonly up: string; readonly down: string }) {
    this.root.append(this.#canvas); tipAbove(this.root);
    this.root.onclick = () => { press(this.root); }; this.root.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); press(this.root); } };
    sharpens({ resize: () => { this.resize(); }, paint: () => { this.#draw(); } });
  }

  /** Say this from now on. `runs`: it comes in from the right, being new. */
  show(face: Face, runs: boolean): void {
    const was = this.#face, same = was !== null && was.words.join('|') === face.words.join('|') && was.arrow === face.arrow && was.tone === face.tone; if (same && was.lamp === face.lamp && !runs) return;
    this.#face = face; if (!same) this.#write(); if (runs && !document.hidden && !still() && this.#columns) this.#run(); else if (!same) this.#halt(); this.#draw();
  }
  /** What it says to the pointer and to a screen reader. */
  say(words: string, name: string): void { setTip(this.root, words); this.root.setAttribute('aria-label', `${name}. ${words.replaceAll('\n', '. ')}`); }
  /** The theme is another one: the arrow's colour. */
  recolour(): void { this.#write(); this.#draw(); }

  /** Its place in the bar, the screen's sharpness or both have changed. */
  resize(): void {
    const box = this.root.getBoundingClientRect(); if (!box.width) return;
    const ratio = this.#ratio = Math.max(1, Math.min(4, pixelRatio())), w = deviceLength(box.left, box.width, ratio), h = deviceLength(box.top, HEIGHT, ratio); this.#canvas.width = w; this.#canvas.height = h; this.#pitch = PITCH * ratio;
    this.#left = RIM * ratio; this.#columns = columnsOf(box.width) + BEFORE; this.#glass = glass(w, h, ratio, this.#left, this.#columns); this.#write(); this.#halt(); this.#draw();
  }

  #halt(): void { cancelAnimationFrame(this.#frame); this.#frame = 0; this.#at = BEFORE; }
  /** A column at a time, as such a stripe moves. */
  #run(): void {
    this.#halt(); const from = this.#columns, began = performance.now(); this.#at = from;
    const step = (now: number): void => {
      const at = Math.max(BEFORE, from - Math.floor((now - began) / RUN_MS * (from - BEFORE))); if (at !== this.#at) { this.#at = at; this.#draw(); }
      this.#frame = at > BEFORE ? requestAnimationFrame(step) : 0;
    };
    this.#frame = requestAnimationFrame(step);
  }
  /** The words as they stand on the glass, drawn once and then only moved. */
  #write(): void {
    const face = this.#face; if (!face || !this.#columns) return; const arrow = face.arrow ? ARROWS[face.arrow] : [], before = face.arrow ? arrow.length + AFTER_ARROW : 0, r = this.#ratio, p = this.#pitch;
    this.#ctx.font = PRINT; this.#ctx.letterSpacing = `${PRINT_SPACE}px`; const text = written(face.words, this.#columns - BEFORE - before, s => this.#ctx.measureText(s).width);
    // Its edge falls on the same part of a pixel as where it comes to stand, so that its lamps lie exactly over the glass's.
    const rest = this.#left + BEFORE * p, edge = 4 * r, off = rest - Math.floor(rest) + edge, plain = canvasOf(off + (before + text.wide) * p + edge, this.#canvas.height), x = plain.getContext('2d')!, y = this.#top();
    const light = (columns: readonly number[], from: number, colour: string): void => { x.fillStyle = colour; columns.forEach((bits, i) => { for (let k = 0; k < ROWS; k++) if (bits >> k & 1) lamp(x, off + (from + i) * p, y + k * p, p, 0.92 * r, LIT); }); };
    if (face.arrow) light(arrow.map(bits => bits << ABOVE), 0, this.colours()[face.arrow]);
    if ('columns' in text) light(text.columns, before, TONES[face.tone]);
    else { x.fillStyle = TONES[face.tone]; x.setTransform(r, 0, 0, r, off + before * p, 0); x.font = PRINT; x.letterSpacing = `${PRINT_SPACE}px`; x.textBaseline = 'middle'; x.fillText(text.print, 0, HEIGHT / 2 + 0.5); x.setTransform(1, 0, 0, 1, 0, 0); }
    // The glow round what is lit, as behind any such glass.
    const strip = this.#strip = canvasOf(plain.width, plain.height), s = strip.getContext('2d')!; if (face.tone !== 'idle') { s.globalAlpha = 0.5; s.filter = `blur(${2 * r}px)`; s.drawImage(plain, 0, 0); s.filter = 'none'; s.globalAlpha = 1; } s.drawImage(plain, 0, 0);
  }
  /** The top of the lamps' first row. */
  #top(): number { return (this.#canvas.height - ROWS * this.#pitch) / 2; }
  #draw(): void {
    const { width, height } = this.#canvas, x = this.#ctx, face = this.#face, r = this.#ratio; if (!this.#glass || !width) return; x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(this.#glass, 0, 0); if (!face || !this.#strip) return;
    x.save(); x.beginPath(); x.rect(this.#left, 0, this.#columns * this.#pitch, height); x.clip(); x.drawImage(this.#strip, Math.floor(this.#left + this.#at * this.#pitch) - 4 * r, 0); x.restore();
    const at = width - (RIM + LAMP_ROOM / 2) * r; x.fillStyle = '#151a16'; round(x, at, height / 2, 3.8 * r); x.fillStyle = face.lamp ? TONES.news : '#262b27';
    if (face.lamp) { x.shadowColor = TONES.news; x.shadowBlur = 6 * r; } round(x, at, height / 2, 3 * r); x.shadowBlur = 0; x.fillStyle = `rgba(255, 255, 255, ${face.lamp ? 0.9 : 0.16})`; round(x, at - 0.9 * r, height / 2 - 0.9 * r, 0.8 * r);
  }
}

const round = (x: CanvasRenderingContext2D, cx: number, cy: number, radius: number): void => { x.beginPath(); x.arc(cx, cy, radius, 0, Math.PI * 2); x.fill(); };
/** One lamp in its cell of `p` pixels. Where that is two by two a circle would be a dim square: one full pixel and three paler ones (`small`) read as a lamp there. */
function lamp(x: CanvasRenderingContext2D, left: number, top: number, p: number, radius: number, small: readonly number[]): void {
  if (p === 2) small.forEach((full, i) => { x.globalAlpha = full; x.fillRect(left + i % 2, top + (i >> 1), 1, 1); }); else round(x, left + p / 2, top + p / 2, radius); x.globalAlpha = 1;
}
const LIT = [1, 0.8, 0.8, 0.45], DARK = [1, 0.5, 0.5, 0.2];
const canvasOf = (w: number, h: number): HTMLCanvasElement => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
/** The glass with every lamp dark: the meter's bezel and smoked window (fps/led.ts), and the lamps just to be seen behind it. */
function glass(w: number, h: number, r: number, left: number, columns: number): HTMLCanvasElement {
  const c = canvasOf(w, h), x = c.getContext('2d')!, box = (inset: number, radius: number): void => { x.beginPath(); x.roundRect(inset, inset, w - 2 * inset, h - 2 * inset, radius); x.fill(); };
  x.fillStyle = '#020302'; box(0, 2 * r); const smoke = x.createLinearGradient(0, r, 0, h - r); smoke.addColorStop(0, GLASS); smoke.addColorStop(0.5, '#0b0e0c'); smoke.addColorStop(1, '#060807'); x.fillStyle = smoke; box(RIM * r, 1.5 * r);
  x.fillStyle = 'rgba(255, 255, 255, .075)'; x.fillRect(2 * r, r, w - 4 * r, r); x.fillStyle = 'rgba(0, 0, 0, .6)'; x.fillRect(2 * r, h - 2 * r, w - 4 * r, r);
  const p = PITCH * r, top = (h - ROWS * p) / 2; x.fillStyle = 'rgba(255, 255, 255, .075)'; for (let i = 0; i < columns; i++) for (let k = 0; k < ROWS; k++) lamp(x, left + i * p, top + k * p, p, 0.55 * r, DARK);
  return c;
}
