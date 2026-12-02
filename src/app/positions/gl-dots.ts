/**
 * The positions' dots drawn by the graphics card (WebGL 2), as the approved mock draws them on a canvas: each dot a translucent disc with a
 * slightly brighter rim (and a halo round a lit one), laid over what is drawn before it ("source over"), the largest first so the small stay
 * on top. Every dot is a quad whose pixels work out how much of them the disc, the rim and the halo cover; a redraw costs placing the dots and
 * handing them over, whatever their number and the screen's ratio (in script it took some 25 ms for a week of +PnL dots at a ratio of 1, and
 * 70 at a ratio of 2, on this PC, 2026-12-02; here 3 to 7 ms).
 *
 * Where WebGL 2 is missing, the context is lost or the picture is larger than the card draws, `draw` returns false and the layer draws in
 * script instead (`splat.ts`).
 */
import type { Placed } from './model.ts';
import { DEPTH_ONE, type DotLook, type Rect, type Rgb } from './splat.ts';

const VERTEX = `#version 300 es
layout(location = 0) in vec2 corner;
layout(location = 1) in vec4 dot;
layout(location = 2) in vec4 look;
uniform vec2 size;
uniform float rimHalf;
uniform float haloHalf;
out vec2 place;
flat out vec4 vDot;
flat out vec4 vLook;
void main() {
  float reach = max(dot.z + rimHalf, look.z > 0.0 ? look.w + haloHalf : 0.0) + 1.0;
  vec2 p = dot.xy + corner * reach;
  place = p; vDot = dot; vLook = look;
  gl_Position = vec4(p.x / size.x * 2.0 - 1.0, 1.0 - p.y / size.y * 2.0, 0.0, 1.0);
}`;
// The disc, the rim and the halo as optical depth by how much of the pixel each covers (the same arithmetic as the script's), a merged dot's
// count times over, then as an alpha laid over what is there, premultiplied.
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 place;
flat in vec4 vDot;
flat in vec4 vLook;
uniform float rimHalf;
uniform float haloHalf;
uniform vec3 buy;
uniform vec3 sell;
out vec4 colour;
void main() {
  float d = distance(place, vDot.xy);
  float q = clamp(vDot.z + 0.5 - d, 0.0, 1.0) * vLook.x + clamp(rimHalf - abs(d - vDot.z), 0.0, 1.0) * vLook.y;
  if (vLook.z > 0.0) q += clamp(haloHalf - abs(d - vLook.w), 0.0, 1.0) * vLook.z;
  float a = 1.0 - exp(-q * abs(vDot.w));
  if (a <= 0.0) discard;
  colour = vec4((vDot.w > 0.0 ? buy : sell) * a, a);
}`;

interface Program {
  program: WebGLProgram; vao: WebGLVertexArrayObject; instances: WebGLBuffer; maxSize: number;
  u: { size: WebGLUniformLocation | null; rimHalf: WebGLUniformLocation | null; haloHalf: WebGLUniformLocation | null; buy: WebGLUniformLocation | null; sell: WebGLUniformLocation | null };
}

function compile(gl: WebGL2RenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return null;
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

export class GlDots {
  readonly canvas: HTMLCanvasElement;
  #gl: WebGL2RenderingContext | null = null;
  #p: Program | null = null;
  /** Given up for good (no WebGL 2, a shader that would not build); a lost context waits to be restored instead. */
  #failed = false;
  #lost = false;
  #data = new Float32Array(0);

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); this.#lost = true; this.#p = null; });
    this.canvas.addEventListener('webglcontextrestored', () => { this.#lost = false; });
  }

  /** Whether it can draw now (the context and its program made, at the first asking). */
  usable(): boolean { return this.#ready() !== null && !this.#gl?.isContextLost(); }

  /** The context and its program, made at the first draw (and again after a lost context comes back); null where they cannot be had. */
  #ready(): Program | null {
    if (this.#p) return this.#p;
    if (this.#failed || this.#lost) return null;
    const gl = this.#gl ??= this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
    if (!gl) { this.#failed = true; return null; }
    const program = compile(gl), vao = gl.createVertexArray(), corners = gl.createBuffer(), instances = gl.createBuffer();
    if (!program || !vao || !corners || !instances) { this.#failed = !gl.isContextLost(); return null; }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);
    const at = (name: string): WebGLUniformLocation | null => gl.getUniformLocation(program, name);
    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    this.#p = { program, vao, instances, maxSize: Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, dims[0]!, dims[1]!),
      u: { size: at('size'), rimHalf: at('rimHalf'), haloHalf: at('haloHalf'), buy: at('buy'), sell: at('sell') } };
    return this.#p;
  }

  /**
   * Draw `d` into the canvas, which becomes the part `at` (device px) of a picture at `ratio` device px per CSS px whose plot's (0, 0) is
   * `origin` CSS px in: in the dots' order, each in `looks` (by side, then size class: `classOf`), its rim `rimWidth` px wide, a halo
   * `haloWidth` px wide 2 CSS px out where its look has one; the sides in `buy` and `sell`. The canvas must be copied before the task ends (its
   * drawing is not kept). False where it cannot draw (the layer draws in script then).
   */
  draw(d: Placed, looks: DotLook[][], classOf: (r: number) => number, buy: Rgb, sell: Rgb, ratio: number, origin: number, at: Rect, rimWidth: number, haloWidth: number): boolean {
    const p = this.#ready(), gl = this.#gl;
    if (!p || !gl || gl.isContextLost() || at.w < 1 || at.h < 1 || at.w > p.maxSize || at.h > p.maxSize) return false;
    if (this.canvas.width !== at.w || this.canvas.height !== at.h) { this.canvas.width = at.w; this.canvas.height = at.h; }
    // The dots: each its place, radius and count (signed by its side), and its look's depths (as optical depth), in device px of the canvas.
    if (this.#data.length < d.n * 8) this.#data = new Float32Array(Math.ceil(Math.max(d.n, 1_024) * 1.5) * 8);
    const data = this.#data;
    for (let k = 0, o = 0; k < d.n; k++, o += 8) {
      const r = d.r[k]!, long = d.side[k]! > 0, look = looks[long ? 0 : 1]![classOf(r)]!, count = d.count[k]!;
      data[o] = (d.x[k]! + origin) * ratio - at.x; data[o + 1] = (d.y[k]! + origin) * ratio - at.y; data[o + 2] = r * ratio; data[o + 3] = long ? count : -count;
      data[o + 4] = look.fill / DEPTH_ONE; data[o + 5] = look.rim / DEPTH_ONE; data[o + 6] = look.halo / DEPTH_ONE; data[o + 7] = (r + 2) * ratio;
    }
    gl.viewport(0, 0, at.w, at.h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (d.n > 0) {
      gl.useProgram(p.program);
      gl.uniform2f(p.u.size, at.w, at.h); gl.uniform1f(p.u.rimHalf, rimWidth / 2 + 0.5); gl.uniform1f(p.u.haloHalf, haloWidth / 2 + 0.5);
      gl.uniform3f(p.u.buy, buy[0] / 255, buy[1] / 255, buy[2] / 255); gl.uniform3f(p.u.sell, sell[0] / 255, sell[1] / 255, sell[2] / 255);
      gl.bindVertexArray(p.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, p.instances);
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, d.n * 8), gl.DYNAMIC_DRAW);
      gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, d.n);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    }
    return !gl.isContextLost();
  }
}
