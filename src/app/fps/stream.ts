/**
 * High-rate live-stream oscilloscope renderer for the desktop status bar's frame-rate meter (`106 x 20` CSS px).
 * Shares the same `FrameWindow` and screen-rate estimate (`fps/model.ts`) as the classic 7-segment LED renderer (`fps/led.ts`),
 * updating on every animation frame with a preallocated ring buffer (zero per-frame allocations) and preserving the GPU lamp.
 */
import { LED_H, LED_W, type LedTone } from './led.ts';
import { toneOf, type Tone } from './model.ts';

export const STREAM_BARS = 26;
const BAR_X0 = 3, BAR_STEP = 2, BAR_W = 1.4, BAR_BOTTOM = 16.5, BAR_MAX_H = 12.5;
const GPU_X = 58.5, GPU_Y = 5.5, GPU_R = 1.8;
const TEXT_X = 102.5, TEXT_Y = 13.5;

const COLOR: Record<LedTone, string> = { green: '#22e39e', amber: '#f0b429', red: '#ff5c6c', idle: '#6e7c76' };

/** Preallocated ring buffer of instantaneous per-frame rates so every rAF tick allocates zero objects. */
export class StreamRing {
  readonly #rates = new Float32Array(STREAM_BARS);
  #head = 0;
  #count = 0;
  #ema = 0;

  clear(): void { this.#rates.fill(0); this.#head = 0; this.#count = 0; this.#ema = 0; }

  push(intervalMs: number): void {
    if (!(intervalMs > 0.5) || !Number.isFinite(intervalMs)) return;
    const instant = Math.min(999, 1000 / intervalMs);
    this.#rates[this.#head] = instant;
    this.#head = (this.#head + 1) % STREAM_BARS;
    if (this.#count < STREAM_BARS) this.#count++;
    // Fast 35% exponential smoothing gives crisp, rapidly reacting per-frame digits without single-frame timestamp noise spikes.
    this.#ema = this.#ema > 0 ? this.#ema * 0.65 + instant * 0.35 : instant;
  }

  get count(): number { return this.#count; }
  /** Current rapidly-updating rolling FPS estimate (null before first frame). */
  get liveFps(): number | null { return this.#count > 0 ? Math.min(999, Math.round(this.#ema)) : null; }

  /** Read sample `i` from oldest (`0`) to newest (`STREAM_BARS - 1`). Unfilled slots return 0. */
  at(i: number): number {
    if (i < 0 || i >= STREAM_BARS) return 0;
    const offset = STREAM_BARS - this.#count;
    if (i < offset) return 0;
    const oldest = (this.#head - this.#count + STREAM_BARS) % STREAM_BARS;
    return this.#rates[(oldest + (i - offset)) % STREAM_BARS] ?? 0;
  }
}

export interface StreamFace {
  ring: StreamRing;
  hz: number;
  fpsFallback: number | null;
  lamp: LedTone;
}

/** Paint one high-rate frame of the live-stream FPS oscilloscope onto `ctx` at pixel ratio `ratio`. */
export function drawStream(ctx: CanvasRenderingContext2D, ratio: number, face: StreamFace): void {
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  // Crisp hardware bezel + obsidian CRT well.
  ctx.fillStyle = '#06080c';
  ctx.fillRect(0, 0, LED_W, LED_H);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(1, 0.5, LED_W - 2, 0.8);
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.fillRect(1, LED_H - 1.2, LED_W - 2, 1);

  // Subtle horizontal reference gridline at target refresh rate.
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(BAR_X0, 4, STREAM_BARS * BAR_STEP, 0.6);
  ctx.fillRect(BAR_X0, 10, STREAM_BARS * BAR_STEP, 0.6);

  const ceiling = Math.max(30, face.hz);
  for (let i = 0; i < STREAM_BARS; i++) {
    const v = face.ring.at(i);
    const x = BAR_X0 + i * BAR_STEP;
    if (v <= 0) {
      ctx.fillStyle = 'rgba(130, 180, 160, 0.08)';
      ctx.fillRect(x, BAR_BOTTOM - 2, BAR_W, 2);
      continue;
    }
    const norm = Math.max(0.12, Math.min(1, v / ceiling));
    const h = Math.max(2, norm * BAR_MAX_H);
    const tone: Tone = toneOf(v, ceiling);
    ctx.fillStyle = COLOR[tone];
    ctx.fillRect(x, BAR_BOTTOM - h, BAR_W, h);
  }

  // GPU hardware lamp indicator (green WebGL2, amber fallback, red no WebGL2).
  ctx.fillStyle = COLOR[face.lamp];
  ctx.beginPath();
  ctx.arc(GPU_X, GPU_Y, GPU_R, 0, Math.PI * 2);
  ctx.fill();

  // Rapidly updating live FPS readout.
  const shown = face.ring.liveFps ?? face.fpsFallback;
  const digitTone: LedTone = shown !== null ? toneOf(shown, ceiling) : 'idle';
  ctx.fillStyle = COLOR[digitTone];
  ctx.font = '700 9.5px ui-monospace, "Cascadia Mono", Consolas, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(`${shown !== null ? shown : '---'} FPS`, TEXT_X, TEXT_Y);
  ctx.textAlign = 'start';
}
