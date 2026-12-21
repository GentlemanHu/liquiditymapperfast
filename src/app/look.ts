import { t } from './i18n.ts';
import { applyTheme, applyThemeToElement, paletteOf, resolveThemeId, type Frame, type Palette, type ThemeElementState } from './theme.ts';

/**
 * Appearance personalization: an orthogonal UI design layer paired with any colour theme, plus component-anatomy controls
 * (LED indicator style, focus outline, split settings end-cap icon, tactile surface finish, and the status bar's FPS display).
 */
export type DesignId = 'machined' | 'retro95' | 'classic95' | 'neows' | 'precision' | 'avionics' | 'vellum' | 'baseline';
export type LedStyle = 'auto' | 'jewel' | 'pill' | 'square' | 'signal' | 'badge';
export type FocusStyle = 'auto' | 'ring' | 'dashed' | 'brackets';
export type CapStyle = 'auto' | 'sliders' | 'gear';
export type FinishStyle = 'auto' | 'flat' | 'machined' | 'bevel';
export type FpsStyle = 'stream' | 'scope' | 'segment';
export type BacklightStyle = 'off' | 'amber' | 'green' | 'cyan' | 'theme';

export const DESIGN_IDS: readonly DesignId[] = ['machined', 'retro95', 'classic95', 'neows', 'precision', 'avionics', 'vellum', 'baseline'];
export const LED_STYLES: readonly LedStyle[] = ['auto', 'jewel', 'pill', 'square', 'signal', 'badge'];
export const FOCUS_STYLES: readonly FocusStyle[] = ['auto', 'ring', 'dashed', 'brackets'];
export const CAP_STYLES: readonly CapStyle[] = ['auto', 'sliders', 'gear'];
export const FINISH_STYLES: readonly FinishStyle[] = ['auto', 'flat', 'machined', 'bevel'];
export const FPS_STYLES: readonly FpsStyle[] = ['stream', 'scope', 'segment'];
export const BACKLIGHT_STYLES: readonly BacklightStyle[] = ['off', 'amber', 'green', 'cyan', 'theme'];

export interface LookSettings {
  design: DesignId;
  led: LedStyle;
  focus: FocusStyle;
  cap: CapStyle;
  finish: FinishStyle;
  fps: FpsStyle;
  backlight: BacklightStyle;
}

export const DEFAULT_LOOK: Readonly<LookSettings> = {
  design: 'machined',
  led: 'auto',
  focus: 'auto',
  cap: 'auto',
  finish: 'auto',
  fps: 'stream',
  backlight: 'off',
};

export interface DesignMeta {
  id: DesignId;
  label: () => string;
  note: () => string;
  /** The design's natural component defaults when an anatomy control is set to Auto. */
  defaults: {
    led: Exclude<LedStyle, 'auto'>;
    focus: Exclude<FocusStyle, 'auto'>;
    cap: Exclude<CapStyle, 'auto'>;
    finish: Exclude<FinishStyle, 'auto'>;
  };
}

export const DESIGNS: readonly DesignMeta[] = [
  { id: 'machined', label: () => t('Machined Cockpit'), note: () => t('Calibrated specular rims, pill lamps, milled split keys'), defaults: { led: 'pill', focus: 'ring', cap: 'gear', finish: 'machined' } },
  { id: 'retro95', label: () => t('Retro-Futurist ’95'), note: () => t('Pixel bevels, cobalt title gradients, glowing phosphor squares'), defaults: { led: 'square', focus: 'dashed', cap: 'sliders', finish: 'bevel' } },
  { id: 'classic95', label: () => t('Classic ’95 Pure'), note: () => t('Faithful 1995 desktop bevels, solid title bars, check marks'), defaults: { led: 'square', focus: 'dashed', cap: 'sliders', finish: 'bevel' } },
  { id: 'neows', label: () => t('Neo-Workstation'), note: () => t('Architectural hairlines, recessed instrument bays, calm contrast'), defaults: { led: 'pill', focus: 'ring', cap: 'sliders', finish: 'machined' } },
  { id: 'precision', label: () => t('Precision Workstation'), note: () => t('Compact 2 px corners, solid keycaps, square lamps, zero glow'), defaults: { led: 'square', focus: 'ring', cap: 'gear', finish: 'machined' } },
  { id: 'avionics', label: () => t('Avionics MFD'), note: () => t('Matte soft-keys with a crisp top annunciator bar when latched'), defaults: { led: 'pill', focus: 'ring', cap: 'gear', finish: 'machined' } },
  { id: 'vellum', label: () => t('Vellum Drafting'), note: () => t('Square hairlines, corner dimension ticks, hatched latch, brackets'), defaults: { led: 'square', focus: 'brackets', cap: 'sliders', finish: 'flat' } },
  { id: 'baseline', label: () => t('Current Baseline'), note: () => t('Original pre-overhaul LiquidityMapperFast styling'), defaults: { led: 'jewel', focus: 'ring', cap: 'sliders', finish: 'flat' } },
];

export function designMeta(id: DesignId): DesignMeta {
  return DESIGNS.find(d => d.id === id) ?? DESIGNS[0]!;
}

const isOneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** Validate stored or imported appearance settings, falling back field by field to `DEFAULT_LOOK`. */
export function readLook(raw: unknown): LookSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_LOOK };
  const obj = raw as Record<string, unknown>;
  return {
    design: isOneOf(obj.design, DESIGN_IDS) ? obj.design : DEFAULT_LOOK.design,
    led: isOneOf(obj.led, LED_STYLES) ? obj.led : DEFAULT_LOOK.led,
    focus: isOneOf(obj.focus, FOCUS_STYLES) ? obj.focus : DEFAULT_LOOK.focus,
    cap: isOneOf(obj.cap, CAP_STYLES) ? obj.cap : DEFAULT_LOOK.cap,
    finish: isOneOf(obj.finish, FINISH_STYLES) ? obj.finish : DEFAULT_LOOK.finish,
    fps: isOneOf(obj.fps, FPS_STYLES) ? obj.fps : DEFAULT_LOOK.fps,
    backlight: isOneOf(obj.backlight, BACKLIGHT_STYLES) ? obj.backlight : DEFAULT_LOOK.backlight,
  };
}

export function sameLook(a: LookSettings, b: LookSettings): boolean {
  return a.design === b.design && a.led === b.led && a.focus === b.focus && a.cap === b.cap && a.finish === b.finish && a.fps === b.fps && a.backlight === b.backlight;
}

export interface ResolvedLook {
  design: DesignId;
  frame: Frame;
  led: Exclude<LedStyle, 'auto'>;
  focus: Exclude<FocusStyle, 'auto'>;
  cap: Exclude<CapStyle, 'auto'>;
  finish: Exclude<FinishStyle, 'auto'>;
  fps: FpsStyle;
  backlight: BacklightStyle;
}

/** Resolve Auto anatomy choices and effective CSS frame for a `(palette, look)` pair. */
export function resolveLook(palette: Palette, look: LookSettings): ResolvedLook {
  const meta = designMeta(look.design);
  const led = look.led === 'auto' ? meta.defaults.led : look.led;
  const focus = look.focus === 'auto' ? meta.defaults.focus : look.focus;
  const cap = look.cap === 'auto' ? meta.defaults.cap : look.cap;
  const finish = look.finish === 'auto' ? meta.defaults.finish : look.finish;
  let frame: Frame;
  if (look.design === 'baseline' && look.finish === 'auto') frame = palette.frame;
  else if (finish === 'bevel') frame = 'bevel';
  else frame = 'editor';
  const backlight: BacklightStyle = palette.dark ? look.backlight : 'off';
  return { design: look.design, frame, led, focus, cap, finish, fps: look.fps, backlight };
}

export interface LookElementState {
  theme: ThemeElementState;
  resolved: ResolvedLook;
}

function writeLookDataset(target: HTMLElement, resolved: ResolvedLook): void {
  if (target.dataset.design !== resolved.design) target.dataset.design = resolved.design;
  if (target.dataset.led !== resolved.led) target.dataset.led = resolved.led;
  if (target.dataset.focus !== resolved.focus) target.dataset.focus = resolved.focus;
  if (target.dataset.cap !== resolved.cap) target.dataset.cap = resolved.cap;
  if (target.dataset.finish !== resolved.finish) target.dataset.finish = resolved.finish;
  if (target.dataset.fps !== resolved.fps) target.dataset.fps = resolved.fps;
  if (target.dataset.backlight !== resolved.backlight) target.dataset.backlight = resolved.backlight;
}

/**
 * Apply a theme + orthogonal design + component anatomy to a specific target element (e.g. an isolated Design Studio preview
 * root) without mutating `document.documentElement`, `<meta name="theme-color">`, or `localStorage`.
 */
export function applyLookToElement(
  target: HTMLElement,
  themeName: string,
  look: LookSettings,
  prev?: LookElementState,
): { palette: Palette; resolved: ResolvedLook; state: LookElementState } {
  const palette = paletteOf(resolveThemeId(themeName));
  const resolved = resolveLook(palette, look);
  const themeState = applyThemeToElement(target, themeName, resolved.frame, prev?.theme);
  writeLookDataset(target, resolved);
  return { palette: themeState.palette, resolved, state: { theme: themeState, resolved } };
}

/** Apply both the colour theme and the orthogonal design + component anatomy attributes to `document.documentElement`. */
export function applyLook(themeName: string, look: LookSettings, persist = true): { palette: Palette; resolved: ResolvedLook } {
  const palette = paletteOf(resolveThemeId(themeName));
  const resolved = resolveLook(palette, look);
  applyTheme(themeName, persist, resolved.frame);
  writeLookDataset(document.documentElement, resolved);
  return { palette, resolved };
}

export interface LookSnapshot {
  theme: string;
  themePicked: boolean;
  look: LookSettings;
}

/**
 * Pure draft/hover-preview controller for the in-app Design Studio:
 * - `committed` is what was active when the studio opened (restored cleanly on Cancel/Esc).
 * - `staged` is what the user has clicked/selected inside the studio (persisted only on Apply).
 * - `hover` is a transient pointer/keyboard preview from an open dropdown or option pill (cleared on leave).
 */
export class LookSession {
  readonly committed: LookSnapshot;
  #staged: LookSnapshot;
  #hover: Partial<{ theme: string; look: Partial<LookSettings> }> | null = null;

  constructor(initial: LookSnapshot) {
    const clone = (s: LookSnapshot): LookSnapshot => ({ theme: s.theme, themePicked: s.themePicked, look: { ...s.look } });
    this.committed = clone(initial);
    this.#staged = clone(initial);
  }

  get staged(): LookSnapshot { return { theme: this.#staged.theme, themePicked: this.#staged.themePicked, look: { ...this.#staged.look } }; }

  /** What should currently be rendered on screen: `staged` overlaid with any active hover preview. */
  active(): LookSnapshot {
    if (!this.#hover) return this.staged;
    return {
      theme: this.#hover.theme ?? this.#staged.theme,
      themePicked: this.#hover.theme !== undefined ? true : this.#staged.themePicked,
      look: { ...this.#staged.look, ...(this.#hover.look ?? {}) },
    };
  }

  /** Whether staged differs from the committed snapshot. */
  dirty(): boolean {
    return this.#staged.theme !== this.committed.theme
      || this.#staged.themePicked !== this.committed.themePicked
      || !sameLook(this.#staged.look, this.committed.look);
  }

  previewTheme(theme: string | null): LookSnapshot {
    if (theme === null) {
      if (this.#hover) { delete this.#hover.theme; if (!this.#hover.look) this.#hover = null; }
    } else {
      this.#hover = { ...(this.#hover ?? {}), theme };
    }
    return this.active();
  }

  previewLook(partial: Partial<LookSettings> | null): LookSnapshot {
    if (partial === null) {
      if (this.#hover) { delete this.#hover.look; if (this.#hover.theme === undefined) this.#hover = null; }
    } else {
      this.#hover = { ...(this.#hover ?? {}), look: partial };
    }
    return this.active();
  }

  clearPreview(): LookSnapshot { this.#hover = null; return this.active(); }

  stageTheme(theme: string, picked: boolean): LookSnapshot {
    this.#hover = null;
    this.#staged = { ...this.#staged, theme, themePicked: picked };
    return this.active();
  }

  stageLook(partial: Partial<LookSettings>): LookSnapshot {
    this.#hover = null;
    this.#staged = { ...this.#staged, look: { ...this.#staged.look, ...partial } };
    return this.active();
  }

  reset(defaultTheme: string): LookSnapshot {
    this.#hover = null;
    this.#staged = { theme: defaultTheme, themePicked: false, look: { ...DEFAULT_LOOK } };
    return this.active();
  }

  cancel(): LookSnapshot {
    this.#hover = null;
    return { theme: this.committed.theme, themePicked: this.committed.themePicked, look: { ...this.committed.look } };
  }
}
