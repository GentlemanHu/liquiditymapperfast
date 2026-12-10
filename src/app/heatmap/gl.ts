/** Time/price viewport mapped onto the heatmap canvas. */
export interface Bounds { t0: number; t1: number; p0: number; p1: number }

export interface HeatStyle {
  bid: [number, number, number]; bidSoft: [number, number, number];
  ask: [number, number, number]; askSoft: [number, number, number];
  /** USD window mapped onto the colour ramp: log-scaled for 'size', linear for 'sides'. */
  min: number; max: number; opacity: number; mode: 'size' | 'sides';
  /**
   * A dollar in the grid's units (heatmap/coins.ts `rasterFloor`): 1 for a grid in dollars (the default), a dollar's worth of coin for one in
   * coins (app/units.ts), whose window is then in coins too. The floors written for dollars are this, so the two pictures are the same.
   */
  floor?: number;
  /** Position shift for pre-scored grids ('apart' / 'walls'): 0.75 * (contrast - 50) / 50. */
  shift?: number;
  /**
   * A pre-scored grid drawn with straight alpha, each cell its colour at alpha `a` (Walls, whose colours were chosen so): every other picture
   * keeps the shader's colour times `a` at `a`², blended over a cleared canvas that is not premultiplied, which draws a faint cell darker
   * (grey edges on a light theme). Only cells under 0.06 of the ramp have an alpha under 1, so the rest of the picture is the same.
   */
  straight?: boolean;
}

/** What draws the map's heatmap: WebGL2 (`HeatGL`), or a 2D canvas where the browser gives the page no WebGL2 (`HeatCanvas`, canvas.ts). */
export interface HeatRenderer {
  /** Which: the page says so where there is no graphics acceleration (statusbar.ts). */
  readonly kind: 'webgl2' | '2d';
  readonly canvas: HTMLCanvasElement;
  /** Install the 256×1 RGBA8 colour ramp used by the 'size' style. */
  setLut(rgba: Uint8Array): void;
  /** The largest grid side it takes. */
  readonly maxSize: number;
  /** What the last grid covers. */
  readonly coverage: Bounds | null;
  /** A grid of `w` x `h` cells, two floats each (bids, asks), row 0 the lowest price, covering `bounds`, plus optional precomputed ramp scores (`w * h`). The renderer may keep `grid`/`score`: never change them after. */
  upload(grid: Float32Array, w: number, h: number, bounds: Bounds, score?: Float32Array | null): void;
  resize(width: number, height: number, dpr: number): void;
  clear(): void;
  draw(view: Bounds, style: HeatStyle): void;
}

const VERT = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  uv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
const FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 uv; out vec4 color;
uniform sampler2D grid;
uniform sampler2D lut;
uniform sampler2D scoreTex;
uniform vec4 view;   // t0, t1, p0, p1 of the screen
uniform vec4 tex;    // t0, t1, p0, p1 covered by the texture
uniform vec4 range;  // min, max, opacity, mode (0 = size ramp, 1 = two hues, 2 = pre-scored ramp)
uniform float dollar;  // a dollar in the grid's units: 1, or a dollar's worth of coin (the floors below were written for dollars)
uniform float shift;   // contrast shift added to pre-scored ramp positions
uniform vec3 bidC, bidS, askC, askS;
void main() {
  float t = mix(view.x, view.y, uv.x);
  float p = mix(view.z, view.w, uv.y);
  vec2 q = vec2((t - tex.x) / (tex.y - tex.x), (p - tex.z) / (tex.w - tex.z));
  if (q.x < 0.0 || q.x >= 1.0 || q.y < 0.0 || q.y >= 1.0) discard;
  ivec2 size = textureSize(grid, 0);
  ivec2 cell = ivec2(q * vec2(size));
  if (range.w > 1.5) {
    float sc = texelFetch(scoreTex, cell, 0).r;
    if (sc <= -1e8) discard;
    float s = sc + shift;
    if (s <= 0.0) discard;
    color = vec4(texture(lut, vec2(clamp(s, 0.0, 1.0), 0.5)).rgb, smoothstep(0.0, 0.06, s) * range.z);
    return;
  }
  vec2 v = texelFetch(grid, cell, 0).rg;
  float total = v.r + v.g;
  if (total <= 0.0) discard;
  if (range.w < 0.5) {
    // One ramp for size, log-scaled; cells below the window stay background so the ramp's zero colour never shows as a box.
    float lo = log(max(range.x, dollar)), hi = log(max(range.y, range.x * 1.0001 + dollar));
    float s = (log(total) - lo) / max(hi - lo, 1e-6);
    if (s <= 0.0) discard;
    color = vec4(texture(lut, vec2(clamp(s, 0.0, 1.0), 0.5)).rgb, smoothstep(0.0, 0.06, s) * range.z);
    return;
  }
  bool isAsk = v.g > v.r;
  float a = clamp((max(v.r, v.g) - range.x) / max(range.y - range.x, 1e-6 * dollar), 0.0, 1.0);
  if (a <= 0.0) discard;
  vec3 c = mix(isAsk ? askS : bidS, isAsk ? askC : bidC, a);
  color = vec4(c, pow(a, 0.75) * range.z);
}`;

/** Draws a bid/ask USD grid texture as a colour-mapped heatmap. */
export class HeatGL implements HeatRenderer {
  readonly kind = 'webgl2' as const;
  readonly gl: WebGL2RenderingContext;
  #program: WebGLProgram;
  #texture: WebGLTexture;
  #scoreTex: WebGLTexture;
  #lut: WebGLTexture;
  #loc: Record<string, WebGLUniformLocation | null> = {};
  #bounds: Bounds | null = null;
  #size: [number, number] = [0, 0];
  #hasScore = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, alpha: true, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 is required for the heatmap');
    this.gl = gl;
    // A context that cannot draw the heatmap (a lost one, a shader the driver refuses) is let go at once: the page draws it without WebGL.
    try {
      const compile = (type: number, source: string) => {
        const shader = gl.createShader(type)!; gl.shaderSource(shader, source); gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader compile failed');
        return shader;
      };
      const program = gl.createProgram()!;
      gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT)); gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'program link failed');
      this.#program = program;
      for (const name of ['grid', 'lut', 'scoreTex', 'view', 'tex', 'range', 'dollar', 'shift', 'bidC', 'bidS', 'askC', 'askS']) this.#loc[name] = gl.getUniformLocation(program, name);
      this.#texture = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, this.#texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.#scoreTex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, this.#scoreTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 1, 1, 0, gl.RED, gl.FLOAT, new Float32Array([-1e9]));
      this.#lut = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, this.#lut);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      if (gl.isContextLost()) throw new Error('WebGL2 context lost');
    } catch (error) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      throw error;
    }
  }

  /** Install the 256×1 RGBA8 colour ramp used by the 'size' style. */
  setLut(rgba: Uint8Array): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.#lut);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  }

  get maxSize(): number { return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number; }
  get coverage(): Bounds | null { return this.#bounds; }

  upload(grid: Float32Array, w: number, h: number, bounds: Bounds, score: Float32Array | null = null): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.#texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, w, h, 0, gl.RG, gl.FLOAT, grid);
    if (score && score.length === w * h) {
      gl.bindTexture(gl.TEXTURE_2D, this.#scoreTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, w, h, 0, gl.RED, gl.FLOAT, score);
      this.#hasScore = true;
    } else {
      this.#hasScore = false;
    }
    this.#bounds = bounds; this.#size = [w, h];
  }

  resize(width: number, height: number, dpr: number): void {
    const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  clear(): void {
    const { gl } = this;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  }

  draw(view: Bounds, style: HeatStyle): void {
    const { gl } = this;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.#bounds || this.#size[0] === 0) return;
    gl.useProgram(this.#program);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.#scoreTex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.#lut);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.#texture);
    const b = this.#bounds, l = this.#loc;
    gl.uniform1i(l.grid!, 0); gl.uniform1i(l.lut!, 1); gl.uniform1i(l.scoreTex!, 2);
    // Absolute epoch-ms exceed float32 precision (~2 min at 1.8e12); send everything relative to the view origin.
    gl.uniform4f(l.view!, 0, view.t1 - view.t0, 0, view.p1 - view.p0);
    gl.uniform4f(l.tex!, b.t0 - view.t0, b.t1 - view.t0, b.p0 - view.p0, b.p1 - view.p0);
    const mode = style.mode === 'size' ? (this.#hasScore ? 2 : 0) : 1;
    gl.uniform4f(l.range!, style.min, style.max, style.opacity, mode);
    if (mode === 2 && style.straight) gl.blendFunc(gl.ONE, gl.ZERO); else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(l.dollar!, style.floor ?? 1);
    gl.uniform1f(l.shift!, style.shift ?? 0);
    gl.uniform3fv(l.bidC!, style.bid); gl.uniform3fv(l.bidS!, style.bidSoft);
    gl.uniform3fv(l.askC!, style.ask); gl.uniform3fv(l.askS!, style.askSoft);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
