import { el } from './dom.ts';
import { t } from './i18n.ts';
import { compactBar, isCoarse, isPhone, onLayoutMode } from './device.ts';
import { makeDraggable } from './drag.ts';
import { closeMenus, openMenu, type MenuItem } from './menu.ts';
import { attachTipRoot } from './tip.ts';
import { closePanel } from './ui.ts';
import { loadCustomThemes, registerCustomThemes } from './custom-themes.ts';
import { autoTheme, prefersDark, themeChange, type Store } from './store.ts';
import { PALETTES, THEME_ORDER, isThemeId, paletteOf, resolveThemeId, themeKey } from './theme.ts';
import {
  BACKLIGHT_STYLES, CAP_STYLES, FINISH_STYLES, FOCUS_STYLES, FPS_STYLES, LED_GLOW_STYLES, LED_STYLES, PHILOSOPHIES,
  LookSession, applyLookToElement, designMeta, designsInPhilosophy, philosophyMeta, resolveLook,
  type BacklightStyle, type CapStyle, type DesignId, type DesignPhilosophy, type FinishStyle,
  type FocusStyle, type FpsStyle, type LedGlowStyle, type LedStyle, type LookElementState, type LookSettings, type LookSnapshot,
} from './look.ts';
import { LED_H, LED_W, drawLed, ledSprites, type LedSprites } from './fps/led.ts';
import { StreamRing, drawStream } from './fps/stream.ts';
import { drawScope } from './fps/scope.ts';
import { pixelRatio } from './pixel-ratio.ts';

export interface LookStudioCallbacks {
  /** Optional callback for callers observing transient previews (Design Studio previews locally in its isolated specimen until Apply). */
  onPreview?: (snapshot: LookSnapshot | null) => void;
  /** Open the existing custom theme colour editor panel. */
  onEditCustomTheme(): void;
  /** Open the live in-place desktop top-bar customizer (`BarEditor`) after closing the studio. */
  onCustomizeBar?: () => void;
  /** Called after Apply commits to the store so the toolbar and status bar can refit cleanly. */
  onApplied(): void;
}

const EDIT_THEMES_ACTION = 'edit-themes';
const PREVIEW_SCOPE_RESET_CSS = `
:host {
  position: fixed;
  inset: 0;
  z-index: 94;
  display: block;
  pointer-events: none;
  contain: layout style;
  --bv-raised: initial;
  --bv-pressed: initial;
  --bv-sunken: initial;
  --bv-window: initial;
  --bv-default: initial;
  --bv-etched: initial;
  --bv-field: initial;
  --bv-select: initial;
  --bv-tab: initial;
  --bv-tab-right: initial;
  --bv-dither: initial;
  --bv-dither-dark: initial;
  --bv-dither-pressed: initial;
  --bv-pressed-well: initial;
  --bv-latch: initial;
  --bv-check: initial;
  --bv-check-grey: initial;
  --bv-check-white: initial;
  --bv-down: initial;
  --bv-down-off: initial;
  --bv-grip: initial;
  --bv-gripper: initial;
  --bv-bullet: initial;
  --bv-bullet-white: initial;
  --bv-bar-bg: initial;
  --bv-led-on: initial;
  --bv-led-run: initial;
  --bv-led-err: initial;
  --bv-led-lock: initial;
  --bv-thumb-grip: initial;
  --bv-shadow: initial;
  --bv-list-border: initial;
  --bv-c-raised: initial;
  --bv-c-pressed: initial;
  --bv-c-sunken: initial;
  --bv-c-window: initial;
  --bv-tip: initial;
  --bv-tip-text: initial;
  --bv-tip-muted: initial;
  --bv-tip-border: initial;
  --bv-tip-rule: initial;
  --bv-hc-bg: initial;
  --bv-hc-text: initial;
  --bv-hc-muted: initial;
  --bv-hc-border: initial;
  --bv-hc-rule: initial;
  --md-dp1: initial;
  --md-dp2: initial;
  --md-dp4: initial;
  --md-dp8: initial;
  --md-tint: initial;
  --neu-bg: initial;
  --neu-hi: initial;
  --neu-lo: initial;
  --neu-edge: initial;
  --neu-out: initial;
  --neu-in: initial;
  --neu-float: initial;
  --gl-blur: initial;
  --gl-surface: initial;
  --gl-surface-hi: initial;
  --gl-border: initial;
  --gl-rim: initial;
  --gl-shadow: initial;
}
ls-scope.ls-scope {
  position: fixed;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
  background: transparent;
  color: var(--text);
  margin: 0;
  pointer-events: none;
}
ls-scope.ls-scope > .look-studio-backdrop,
ls-scope.ls-scope > .look-studio {
  pointer-events: auto;
}
`;

/**
 * Rewrite document-root CSS selectors (`:root`, `html`, `body`) to target the isolated Shadow DOM specimen scope
 * (`<ls-scope class="ls-scope">`), preserving exact selector specificity (`:root` -> `.ls-scope` (0,1,0); `html`/`body` -> `ls-scope` (0,0,1))
 * while leaving quoted/unquoted attribute values and hyphenated class names (`.panel-body`, `.ls-body`) untouched.
 */
export function rewritePreviewSelector(selector: string): string {
  return selector.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|:root(?![\w-])|(?<![.#:\w-=])(?:html|body)(?![\w-])/g,
    match => (match[0] === '"' || match[0] === "'" ? match : match === ':root' ? '.ls-scope' : 'ls-scope'),
  );
}

function rewriteCssRules(rules: CSSRuleList): string {
  let out = '';
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]!;
    if (typeof CSSStyleRule !== 'undefined' && rule instanceof CSSStyleRule) {
      const nested = 'cssRules' in rule && (rule as CSSGroupingRule).cssRules?.length
        ? `\n${rewriteCssRules((rule as CSSGroupingRule).cssRules)}`
        : '';
      out += `${rewritePreviewSelector(rule.selectorText)}{${rule.style.cssText}${nested}}\n`;
    } else if (typeof CSSMediaRule !== 'undefined' && rule instanceof CSSMediaRule) {
      out += `@media ${rule.conditionText}{\n${rewriteCssRules(rule.cssRules)}}\n`;
    } else if (typeof CSSSupportsRule !== 'undefined' && rule instanceof CSSSupportsRule) {
      out += `@supports ${rule.conditionText}{\n${rewriteCssRules(rule.cssRules)}}\n`;
    } else if (typeof CSSKeyframesRule !== 'undefined' && rule instanceof CSSKeyframesRule) {
      out += `${rule.cssText}\n`;
    } else if ('cssRules' in rule && (rule as CSSGroupingRule).cssRules) {
      const cssText = rule.cssText;
      const brace = cssText.indexOf('{');
      if (brace >= 0) out += `${cssText.slice(0, brace)}{\n${rewriteCssRules((rule as CSSGroupingRule).cssRules)}}\n`;
      else out += `${cssText}\n`;
    } else {
      out += `${rule.cssText}\n`;
    }
  }
  return out;
}

let cachedPreviewCss: { sig: string; css: string; sheets: CSSStyleSheet[] | null } | null = null;

function hashText(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${text.length}:${(h >>> 0).toString(36)}`;
}

function collectPreviewCss(doc: Document): { sig: string; css: string } | null {
  const sources: CSSStyleSheet[] = [];
  const parts: string[] = [];
  for (let i = 0; i < doc.styleSheets.length; i++) {
    const sheet = doc.styleSheets[i]!;
    try {
      const len = sheet.cssRules.length;
      sources.push(sheet);
      if (sheet.href) {
        parts.push(`${sheet.href}:${len}`);
      } else {
        const text = (sheet.ownerNode as { textContent?: string | null } | null)?.textContent ?? '';
        parts.push(`inline:${len}:${hashText(text)}`);
      }
    } catch { /* ignore cross-origin stylesheets */ }
  }
  if (sources.length === 0) return null;
  const sig = parts.join('|');
  if (cachedPreviewCss && cachedPreviewCss.sig === sig) return { sig, css: cachedPreviewCss.css };
  let css = '';
  for (const sheet of sources) {
    try { css += rewriteCssRules(sheet.cssRules); } catch { /* ignore inaccessible sheet */ }
  }
  if (!css.trim()) return null;
  cachedPreviewCss = { sig, css, sheets: null };
  return { sig, css };
}

function previewStyleSheets(doc: Document): { sheets: CSSStyleSheet[] | null; css: string } | null {
  const collected = collectPreviewCss(doc);
  if (!collected) return null;
  if (typeof CSSStyleSheet === 'function' && typeof CSSStyleSheet.prototype.replaceSync === 'function' && 'adoptedStyleSheets' in doc) {
    if (cachedPreviewCss && cachedPreviewCss.sig === collected.sig && cachedPreviewCss.sheets) {
      return { sheets: cachedPreviewCss.sheets, css: collected.css };
    }
    const appSheet = new CSSStyleSheet();
    appSheet.replaceSync(collected.css);
    const resetSheet = new CSSStyleSheet();
    resetSheet.replaceSync(PREVIEW_SCOPE_RESET_CSS);
    const sheets = [appSheet, resetSheet];
    cachedPreviewCss = { sig: collected.sig, css: collected.css, sheets };
    return { sheets, css: collected.css };
  }
  return { sheets: null, css: collected.css };
}

let activeStudio: { close(commit?: boolean): void } | null = null;
export const isLookStudioOpen = (): boolean => activeStudio !== null;
export const closeLookStudio = (): void => activeStudio?.close(false);

const LED_LABEL: Readonly<Record<LedStyle, () => string>> = {
  auto: () => t('Auto'),
  jewel: () => t('Jewel'),
  pill: () => t('Pill'),
  square: () => t('Square'),
  signal: () => t('Signal'),
  badge: () => t('Badge'),
};
const LED_GLOW_LABEL: Readonly<Record<LedGlowStyle, () => string>> = {
  auto: () => t('Auto'),
  on: () => t('On'),
  off: () => t('Off'),
};
const FOCUS_LABEL: Readonly<Record<FocusStyle, () => string>> = {
  auto: () => t('Auto'),
  ring: () => t('Ring'),
  dashed: () => t('Dashed'),
  brackets: () => t('Brackets'),
};
const CAP_LABEL: Readonly<Record<CapStyle, () => string>> = {
  auto: () => t('Auto'),
  sliders: () => t('Sliders'),
  gear: () => t('Gear'),
};
const FINISH_LABEL: Readonly<Record<FinishStyle, () => string>> = {
  auto: () => t('Auto'),
  flat: () => t('Flat'),
  machined: () => t('Machined'),
  bevel: () => t('Bevel'),
};
const FPS_LABEL: Readonly<Record<FpsStyle, () => string>> = {
  stream: () => t('Live stream'),
  scope: () => t('Scope'),
  segment: () => t('7-segment'),
};
const BACKLIGHT_LABEL: Readonly<Record<BacklightStyle, () => string>> = {
  off: () => t('Off'),
  amber: () => t('Amber'),
  green: () => t('Green'),
  cyan: () => t('Cyan'),
  theme: () => t('Theme'),
};

function swatchNode(colors: readonly string[]): HTMLElement {
  return el('span', { class: 'swatch' }, ...colors.map(c => { const dot = el('i'); dot.style.background = c; return dot; }));
}

/**
 * Centered interactive Design Studio modal integrated directly into LiquidityMapperFast.
 * Lets users combine any Design system with any Colour theme (with instant hover-preview on dropdowns and pills),
 * personalize component anatomy details (LED indicators, focus outline, settings end-cap, button finish, FPS meter),
 * experiment on a live cockpit specimen, and commit everything with Apply or revert cleanly with Cancel / Esc.
 */
export function openLookStudio(anchor: HTMLElement, store: Store, cb: LookStudioCallbacks): void {
  if (activeStudio) { activeStudio.close(false); return; }
  closePanel();
  closeMenus();

  const initial: LookSnapshot = {
    theme: store.state.theme,
    themePicked: store.state.themePicked,
    look: { ...store.state.look },
  };
  const initialMaterial = store.state.material;
  let stagedMaterial = initialMaterial;
  let hoverMaterial: typeof initialMaterial | null = null;
  const activeMaterial = (): typeof initialMaterial => hoverMaterial ?? stagedMaterial;
  const session = new LookSession(initial);
  const isDirty = (): boolean => session.dirty() || stagedMaterial !== initialMaterial;
  let closed = false;
  let openDrop: { close(): void } | null = null;
  let openDropKind: 'design' | 'theme' | null = null;
  let suppressBackdropClick = false;

  const backdrop = el('div', { class: 'look-studio-backdrop' });
  const closeBtn = el('button', { type: 'button', class: 'panel-x', ariaLabel: t('Close'), tip: t('Close (Esc)') });
  const dirtyPip = el('span', { class: 'ls-dirty-pip', ariaHidden: 'true' });
  const titleBadge = el('span', { class: 'ls-sub', textContent: t('Design Studio') });
  const head = el('div', { class: 'panel-head' }, el('h3', { textContent: t('Appearance') }), dirtyPip, titleBadge, closeBtn);
  const body = el('div', { class: 'panel-body ls-body' });

  // ---- Top symmetrical 2-column primary selector deck (Design 50% | Theme 50%) ----
  const designBtn = el('button', { type: 'button', class: 'ls-drop-btn', ariaHasPopup: 'listbox' });
  const themeSwatchDots = [el('i'), el('i'), el('i'), el('i')] as const;
  const themeBtnLabel = el('span');
  const themeBtn = el('button', { type: 'button', class: 'ls-drop-btn theme-btn', ariaHasPopup: 'listbox' },
    el('span', { class: 'swatch' }, ...themeSwatchDots),
    themeBtnLabel,
  );
  const customBtn = el('button', { type: 'button', class: 'ls-tool-btn', textContent: t('Make your own…'), tip: t('Create or edit a custom colour theme') });
  const barCustBtn = el('button', { type: 'button', class: 'ls-tool-btn ls-bar-btn', textContent: t('Customize top bar…'), tip: t('Drag buttons, rename decks, and create custom blocks directly on the top bar'), hidden: !cb.onCustomizeBar || compactBar() });

  const topRow = el('div', { class: 'ls-top-row' },
    el('label', { class: 'ls-field' }, el('span', { class: 'ls-field-k', textContent: t('Design') }), designBtn),
    el('label', { class: 'ls-field' }, el('span', { class: 'ls-field-k', textContent: t('Theme') }), themeBtn),
  );

  const designDesc = el('div', { class: 'ls-design-desc' });
  let hoverDesc: string | null = null;
  let lastDesignDesc = '';
  const syncDesignDesc = (): void => {
    const next = hoverDesc ?? lastDesignDesc;
    if (designDesc.textContent !== next) designDesc.textContent = next;
  };
  const clearHoverDesc = (): void => {
    if (hoverDesc !== null) { hoverDesc = null; syncDesignDesc(); }
  };
  // ---- Symmetrical 5-Philosophy Design Bank (Skeuomorphism, Flat Design, Material Design, Neumorphism, Glassmorphism) ----
  const designPills = new Map<DesignId, HTMLButtonElement>();
  const philRows = new Map<DesignPhilosophy, HTMLElement>();
  const designStrip = el('div', { class: 'ls-design-strip ls-phil-bank', role: 'group', ariaLabel: t('Design') });
  designStrip.onpointerleave = () => { clearHoverDesc(); applySnapshot(session.previewLook(null)); };
  for (const phil of PHILOSOPHIES) {
    const items = designsInPhilosophy(phil.id);
    const keys = el('div', { class: 'ls-phil-keys' });
    keys.dataset.count = String(items.length);
    for (const d of items) {
      const b = el('button', { type: 'button', class: 'ls-pill' },
        el('span', { class: 'ls-pill-label', textContent: d.label() }),
      );
      b.dataset.preset = d.id;
      b.onpointerenter = e => { if (e.pointerType === 'touch') return; clearHoverDesc(); applySnapshot(session.previewLook({ design: d.id })); };
      b.onfocus = () => { clearHoverDesc(); applySnapshot(session.previewLook({ design: d.id })); };
      b.onblur = e => { if (!designStrip.contains(e.relatedTarget as Node | null)) applySnapshot(session.previewLook(null)); };
      b.onclick = () => { clearHoverDesc(); applySnapshot(session.stageLook({ design: d.id }), true); };
      designPills.set(d.id, b);
      keys.append(b);
    }
    const philLabel = el('span', { class: 'ls-phil-name', textContent: phil.label() });
    philLabel.onpointerenter = e => { if (e.pointerType === 'touch') return; hoverDesc = `${phil.label()} — ${phil.cue()}`; syncDesignDesc(); };
    philLabel.onpointerleave = () => { clearHoverDesc(); };
    const row = el('div', { class: 'ls-phil-row' },
      philLabel,
      keys,
    );
    row.dataset.philosophy = phil.id;
    philRows.set(phil.id, row);
    designStrip.append(row);
  }
  const specBar = el('div', { class: 'ls-spec-bar' },
    designDesc,
    el('div', { class: 'ls-top-actions' }, customBtn, barCustBtn),
  );

  // ---- Live Interactive Cockpit & Component Anatomy Specimen ----
  const specimenWrap = el('div', { class: 'ls-specimen' });
  const mockToolbar = el('div', { class: 'toolbar cockpit ls-mock-bar' });

  // Deck 1: Market + Timeframe (shows idle, latched .on, chosen underline; `.plain` avoids `.panel .seg` override)
  const tfBtns = ['1m', '5m', '15m', '1h'].map((tf, i) => {
    const b = el('button', { type: 'button', textContent: tf, class: i === 2 ? 'on' : i === 3 ? 'chosen' : '' });
    b.onclick = () => { for (const x of tfBtns) x.classList.remove('on'); b.classList.add('on'); };
    return b;
  });
  const tfSeg = el('div', { class: 'seg plain' }, ...tfBtns);
  const marketDeck = el('fieldset', { class: 'deck deck-market tb-time' },
    el('legend', { textContent: t('Market') }),
    el('div', { class: 'deck-row' },
      el('button', { type: 'button', class: 'coin-btn', textContent: 'BTC', tabIndex: -1 }),
      tfSeg,
    ),
  );

  // Deck 2: Concept #4 Split LED Instrument Buttons (OFF, LIVE, WARN, ERR — interactive!)
  const makeSplitDemo = (label: string, state: 'off' | 'on' | 'locked', note: '' | 'running' | 'error'): HTMLElement => {
    const main = el('button', { type: 'button', class: 'led-btn', textContent: label });
    main.dataset.state = state;
    if (note) main.dataset.note = note;
    main.onclick = () => {
      if (main.dataset.state === 'off') { main.dataset.state = 'on'; delete main.dataset.note; }
      else if (main.dataset.state === 'on' && !main.dataset.note) { main.dataset.note = 'running'; }
      else if (main.dataset.note === 'running') { main.dataset.note = 'error'; }
      else { main.dataset.state = 'off'; delete main.dataset.note; }
    };
    const cfg = el('button', { type: 'button', class: 'split-cfg', ariaLabel: `${t('Settings')}: ${label}`, tip: `${t('Settings')}: ${label}` });
    cfg.onclick = () => { cfg.classList.toggle('open'); };
    return el('span', { class: 'split' }, main, cfg);
  };
  const chartDeck = el('fieldset', { class: 'deck deck-chart' },
    el('legend', { textContent: t('Chart') }),
    el('div', { class: 'deck-row' },
      makeSplitDemo(t('Footprint'), 'off', ''),
      makeSplitDemo(t('Liq levels'), 'on', ''),
      makeSplitDemo(t('Sound'), 'locked', ''),
      makeSplitDemo(t('Scripts'), 'on', 'error'),
    ),
  );

  // Deck 3: LMF Deck with the redesigned zero-overlap fold button in normal flex flow inside <legend>
  const mockCollapse = el('button', { type: 'button', class: 'bar-collapse', ariaLabel: t('Hide the controls'), tip: t('Hide the controls'), tabIndex: -1 });
  const toolsLegend = el('legend', { class: 'tools-legend' },
    el('span', { class: 'lmf-plate', textContent: 'LMF' }),
    el('span', { class: 'tools-legend-rule', ariaHidden: 'true' }),
    mockCollapse,
  );
  const toolsDeck = el('fieldset', { class: 'deck deck-tools' },
    toolsLegend,
    el('div', { class: 'deck-row' },
      el('button', { type: 'button', class: 'guide-btn', textContent: t('Guide'), tabIndex: -1 }),
      el('button', { type: 'button', textContent: t('More'), tabIndex: -1 }),
    ),
  );
  mockToolbar.append(marketDeck, chartDeck, toolsDeck);

  // Concept #4 Component Micro-Details Grid: Button States + Dropdown Menu + Floating Inspector + Live FPS Meter
  const statesBox = el('div', { class: 'ls-card' },
    el('div', { class: 'ls-card-k', textContent: t('Button states') }),
    el('div', { class: 'ls-states-row' },
      el('button', { type: 'button', textContent: t('Idle'), tabIndex: -1 }),
      el('button', { type: 'button', class: 'ls-sim-hover', textContent: t('Hover'), tabIndex: -1 }),
      el('button', { type: 'button', class: 'ls-sim-active', textContent: t('Pressed'), tabIndex: -1 }),
      el('button', { type: 'button', class: 'on', textContent: t('Latched'), tabIndex: -1 }),
      el('button', { type: 'button', class: 'ls-sim-focus', textContent: t('Focused'), tabIndex: -1 }),
      el('button', { type: 'button', disabled: true, textContent: t('Disabled') }),
    ),
  );

  const mockMenu = el('div', { class: 'menu ls-inline-menu' },
    el('div', { class: 'menu-heading', textContent: t('Overlays') }),
    el('button', { type: 'button', class: 'menu-item current', tabIndex: -1 },
      swatchNode(['#22e39e', '#58a6ff']), el('span', { class: 'label', textContent: t('Order book depth') }), el('span', { class: 'tick' }),
    ),
    el('button', { type: 'button', class: 'menu-item ls-sim-menu-hi', tabIndex: -1 },
      swatchNode(['#f0b429', '#c48aff']), el('span', { class: 'label', textContent: t('Volume profile') }), el('span', { class: 'tick' }),
    ),
    el('button', { type: 'button', class: 'menu-item plain', tabIndex: -1 },
      el('span', { class: 'label', textContent: t('Key levels') }), el('span', { class: 'tick' }),
    ),
    el('button', { type: 'button', class: 'menu-item plain', tabIndex: -1 },
      el('span', { class: 'label', textContent: t('VWAP') }), el('span', { class: 'tick' }),
    ),
  );

  const mockSwitchInput = el('input', { type: 'checkbox', checked: true });
  const mockSwitch = el('label', { class: 'switch' }, mockSwitchInput, el('i'));
  const mockSlider = el('input', { type: 'range', min: '0', max: '100', value: '68' });
  const mockNum = el('input', { type: 'number', value: '95420', step: '10' });
  const mockInspector = el('div', { class: 'panel ls-inline-panel' },
    el('div', { class: 'panel-head' }, el('h3', { textContent: t('Inspector') }), el('button', { type: 'button', class: 'panel-x', ariaHidden: 'true', tabIndex: -1 })),
    el('div', { class: 'panel-body ls-inline-panel-body' },
      el('div', { class: 'ls-insp-row' }, el('span', { textContent: t('Live levels') }), mockSwitch),
      el('div', { class: 'ls-insp-row' }, el('span', { textContent: t('Threshold') }), mockNum),
      el('div', { class: 'ls-insp-row' }, el('span', { textContent: t('Intensity') }), mockSlider),
    ),
  );

  // Live animated FPS preview inside the specimen so users immediately see Live stream vs Scope vs 7-Segment!
  const fpsCanvas = el('canvas', { class: 'ls-fps-canvas', width: LED_W, height: LED_H });
  const fpsCtx = fpsCanvas.getContext('2d');
  const fpsRing = new StreamRing();
  let fpsSprites: LedSprites | null = null;
  let fpsRaf = 0, fpsLast = 0, fpsLastSeg = 0, fpsRatio = 1;
  const fpsHzBadge = el('span', { class: 'ls-fps-hz' });
  fpsHzBadge.textContent = `${60} Hz`;
  const fpsBox = el('div', { class: 'ls-card ls-fps-card' },
    el('div', { class: 'ls-card-head' },
      el('span', { class: 'ls-card-k', textContent: t('Frame rate') }),
      fpsHzBadge,
    ),
    el('div', { class: 'ls-fps-preview-row' },
      el('div', { class: 'fps-meter ls-fps-slot' }, fpsCanvas),
      el('span', { class: 'status-item status-conn ls-mock-conn', textContent: t('live') }),
    ),
  );
  (fpsBox.querySelector('.ls-mock-conn') as HTMLElement).dataset.state = 'live';

  const microGrid = el('div', { class: 'ls-micro-grid' },
    el('div', { class: 'ls-micro-left' }, statesBox, fpsBox),
    mockMenu,
    mockInspector,
  );
  specimenWrap.append(mockToolbar, microGrid);

  const specimenStage = el('div', { class: 'ls-specimen-stage' }, specimenWrap);

  // ---- Symmetrical 2 x 3 Component Anatomy Console (each module shows its live resolved spec) ----
  const anatomyGrid = el('div', { class: 'ls-anatomy-grid' });
  const anatomySegs: HTMLElement[] = [];
  const buildSegGroup = <K extends keyof LookSettings, V extends LookSettings[K]>(
    key: K,
    label: string,
    values: readonly V[],
    nameOf: Readonly<Record<V & string, () => string>>,
    dense = false,
    wide = false,
  ): { map: Map<V, HTMLButtonElement>; readout: HTMLElement; seg: HTMLElement } => {
    const seg = el('div', { class: 'seg plain ls-seg', role: 'group', ariaLabel: label });
    if (dense) seg.classList.add('ls-seg-dense');
    seg.onpointerleave = () => applySnapshot(session.previewLook(null));
    const map = new Map<V, HTMLButtonElement>();
    for (const v of values) {
      const b = el('button', { type: 'button', textContent: nameOf[v as V & string]() });
      b.onpointerenter = e => { if (e.pointerType === 'touch') return; applySnapshot(session.previewLook({ [key]: v } as Partial<LookSettings>)); };
      b.onfocus = () => applySnapshot(session.previewLook({ [key]: v } as Partial<LookSettings>));
      b.onblur = e => { if (!seg.contains(e.relatedTarget as Node | null)) applySnapshot(session.previewLook(null)); };
      b.onclick = () => applySnapshot(session.stageLook({ [key]: v } as Partial<LookSettings>), true);
      map.set(v, b);
      seg.append(b);
    }
    const readout = el('span', { class: 'ls-anat-val' });
    anatomySegs.push(seg);
    anatomyGrid.append(el('div', { class: wide ? 'ls-anat-row ls-anat-wide' : 'ls-anat-row' },
      el('div', { class: 'ls-anat-head' }, el('span', { class: 'ls-anat-k', textContent: label }), readout),
      seg,
    ));
    return { map, readout, seg };
  };

  const ledGroup = buildSegGroup('led', t('LED style'), LED_STYLES, LED_LABEL, true);
  ledGroup.seg.classList.add('ls-led-seg');
  for (const [v, b] of ledGroup.map) {
    if (v === 'auto') continue;
    const labelText = b.textContent ?? '';
    const sample = el('span', { class: 'ls-led-ico', ariaHidden: 'true' });
    sample.dataset.ledSample = v;
    b.classList.add('ls-led-opt');
    b.dataset.ledSample = v;
    b.replaceChildren(sample, el('span', { class: 'ls-seg-label', textContent: labelText }));
  }
  const ledGlowGroup = buildSegGroup('ledGlow', t('LED glow'), LED_GLOW_STYLES, LED_GLOW_LABEL);
  const focusGroup = buildSegGroup('focus', t('Focus ring'), FOCUS_STYLES, FOCUS_LABEL);
  const finishGroup = buildSegGroup('finish', t('Button finish'), FINISH_STYLES, FINISH_LABEL);
  const capGroup = buildSegGroup('cap', t('Settings key'), CAP_STYLES, CAP_LABEL);
  const fpsGroup = buildSegGroup('fps', t('FPS meter'), FPS_STYLES, FPS_LABEL);

  // 7th module: Waves surface material (Solid | Glass) — paired symmetrically beside Key backlight on row 4.
  const wavesTip = t('Waves: the bars and panels around the chart turn to glass; large orders and large flow changes light it and send waves across the screen');
  const wavesSolidBtn = el('button', { type: 'button', textContent: t('Solid') });
  const wavesGlassBtn = el('button', { type: 'button', textContent: t('Glass') });
  const wavesReadout = el('span', { class: 'ls-anat-val' });
  const wavesSeg = el('div', { class: 'seg plain ls-seg', role: 'group', ariaLabel: t('Waves') }, wavesSolidBtn, wavesGlassBtn);
  const wavesLabel = el('span', { class: 'ls-anat-k', textContent: t('Waves') });
  wavesLabel.onpointerenter = e => { if (e.pointerType === 'touch') return; hoverDesc = wavesTip; syncDesignDesc(); };
  wavesLabel.onpointerleave = () => { hoverDesc = null; syncDesignDesc(); };
  anatomySegs.push(wavesSeg);
  anatomyGrid.append(el('div', { class: 'ls-anat-row' },
    el('div', { class: 'ls-anat-head' }, wavesLabel, wavesReadout),
    wavesSeg,
  ));
  // 8th symmetrical module: Korry N-type / MIL-DTL-7788 transilluminated keycap legends (dark themes only)
  const backlightGroup = buildSegGroup('backlight', t('Key backlight'), BACKLIGHT_STYLES, BACKLIGHT_LABEL);

  body.append(topRow, designStrip, specBar, specimenStage, anatomyGrid);

  // ---- Sticky Footer (Reset on left, Cancel + Apply on right) ----
  const resetBtn = el('button', { type: 'button', textContent: t('Reset'), tip: t('Restore default appearance') });
  const cancelBtn = el('button', { type: 'button', textContent: t('Cancel') });
  const applyBtn = el('button', { type: 'button', class: 'ls-apply-btn', textContent: t('Apply') });
  const footer = el('div', { class: 'ls-foot' },
    resetBtn,
    el('span', { class: 'ls-foot-hint', textContent: t('Hover menus to preview · Apply keeps changes') }),
    el('div', { class: 'ls-foot-actions' }, cancelBtn, applyBtn),
  );

  const root = el('div', { class: 'panel look-studio glass-over', role: 'dialog', ariaModal: 'true', tabIndex: -1 }, head, body, footer);
  root.setAttribute('aria-label', t('Appearance'));

  // Isolate the entire Design Studio modal (title bar, selectors, preset bank, specimen, anatomy console, open dropdowns, and footer)
  // inside a Shadow DOM subtree so hovering designs/themes/anatomy updates the whole modal live while never mutating
  // `document.documentElement`, never flickering or repainting the background cockpit/WebGL canvases, and staying at full display FPS.
  const studioHost = el('div', { class: 'look-studio-host' });
  let scopeEl: HTMLElement = studioHost;
  let shadowRoot: ShadowRoot | null = null;
  let stopShadowTips: (() => void) | null = null;
  const previewBundle = typeof studioHost.attachShadow === 'function' ? previewStyleSheets(document) : null;
  if (previewBundle) {
    shadowRoot = studioHost.attachShadow({ mode: 'open' });
    if (previewBundle.sheets && 'adoptedStyleSheets' in shadowRoot) {
      shadowRoot.adoptedStyleSheets = previewBundle.sheets;
    } else {
      const styleEl = document.createElement('style');
      styleEl.textContent = `${previewBundle.css}\n${PREVIEW_SCOPE_RESET_CSS}`;
      shadowRoot.append(styleEl);
    }
    stopShadowTips = attachTipRoot(shadowRoot);
    const scope = document.createElement('ls-scope');
    scope.className = 'ls-scope';
    scope.append(backdrop, root);
    shadowRoot.append(scope);
    scopeEl = scope;
  } else {
    studioHost.classList.add('ls-scope');
    studioHost.append(backdrop, root);
  }
  const syncScopeLayout = (): void => {
    const docEl = document.documentElement;
    if (docEl.dataset.bar) scopeEl.dataset.bar = docEl.dataset.bar;
    else delete scopeEl.dataset.bar;
    if (docEl.dataset.layout) scopeEl.dataset.layout = docEl.dataset.layout;
    else delete scopeEl.dataset.layout;
    if (docEl.lang) scopeEl.lang = docEl.lang;
    else scopeEl.removeAttribute('lang');
    if (docEl.dir) scopeEl.dir = docEl.dir;
    else scopeEl.removeAttribute('dir');
  };
  syncScopeLayout();
  document.body.append(studioHost);

  // Center modal on desktop, draggable by header (bottom sheet on phone via CSS).
  const drag = makeDraggable(root, {
    grabs: target => head.contains(target) && !target.closest('button, a, input, select, textarea'),
    enabled: () => !compactBar(),
    size: () => ({ width: root.offsetWidth, need: root.offsetHeight }),
  });

  const place = (): void => {
    mockNum.readOnly = compactBar();
    if (compactBar()) {
      drag.reset();
      root.style.top = ''; root.style.left = ''; root.style.width = ''; root.style.maxHeight = '';
      return;
    }
    const w = Math.min(860, window.innerWidth - 24);
    root.style.width = `${w}px`;
    root.style.maxHeight = `${Math.max(320, window.innerHeight - 28)}px`;
    if (drag.moved()) { drag.clamp(true); return; }
    const h = root.offsetHeight;
    root.style.left = `${Math.max(12, Math.round((window.innerWidth - w) / 2))}px`;
    root.style.top = `${Math.max(12, Math.round((window.innerHeight - h) / 2))}px`;
  };

  let activeFpsMode: FpsStyle = session.active().look.fps;
  let fpsCeiling = 60;
  let previewState: LookElementState | undefined;
  let previewRaf = 0;
  let pendingSnap: LookSnapshot | null = null;
  let lastRenderedKey = '';
  let lastCtrlTheme = '';
  let lastCtrlDesign: DesignId | '' = '';
  let lastCtrlLed: LedStyle | '' = '';
  let lastCtrlLedGlow: LedGlowStyle | '' = '';
  let lastCtrlFocus: FocusStyle | '' = '';
  let lastCtrlCap: CapStyle | '' = '';
  let lastCtrlFinish: FinishStyle | '' = '';
  let lastCtrlFps: FpsStyle | '' = '';
  let lastCtrlBacklight: BacklightStyle | '' = '';
  let lastCtrlDirty: boolean | null = null;
  let maxSpecimenH = 0;

  const unlockGeometry = (): void => {
    maxSpecimenH = 0;
    root.style.height = '';
    specimenStage.style.height = '';
    specimenStage.style.minHeight = '';
    for (const seg of anatomySegs) {
      seg.classList.remove('ls-seg-locked');
      seg.style.gridTemplateColumns = '';
    }
  };

  /**
   * Lock desktop modal dimensions, specimen stage height, and segmented anatomy rail columns once on open (or viewport resize)
   * so hovering across Editor, Bevel, Paper, and Textmode frames never shifts any interactive button under the pointer.
   */
  const lockSpecimenHeight = (): void => {
    if (compactBar()) {
      if (maxSpecimenH > 0) unlockGeometry();
      return;
    }
    if (maxSpecimenH > 0) return;
    // Batch all layout reads before any style writes so we never trigger read->write->read thrashing.
    const h = specimenWrap.offsetHeight;
    if (h <= 0) return;
    const modalH = root.offsetHeight;
    const maxH = parseFloat(root.style.maxHeight) || Math.max(320, window.innerHeight - 28);
    const segWidths = anatomySegs.map(seg =>
      [...seg.children].map(child => (child as HTMLElement).getBoundingClientRect().width),
    );
    const pad = previewState?.resolved.frame === 'bevel' ? 14 : 6;
    const stageH = h + pad;
    const lockedModalH = Math.min(modalH + pad, Math.floor(maxH));

    maxSpecimenH = stageH;
    specimenStage.style.height = `${stageH}px`;
    specimenStage.style.minHeight = `${stageH}px`;
    for (let i = 0; i < anatomySegs.length; i++) {
      const widths = segWidths[i]!;
      if (widths.length > 0 && widths.every(w => w > 0)) {
        anatomySegs[i]!.style.gridTemplateColumns = widths.map(w => `${Math.max(1, Math.round(w * 10))}fr`).join(' ');
        anatomySegs[i]!.classList.add('ls-seg-locked');
      }
    }
    if (lockedModalH > 0) {
      root.style.height = `${lockedModalH}px`;
      if (!drag.moved()) {
        root.style.top = `${Math.max(12, Math.round((window.innerHeight - lockedModalH) / 2))}px`;
      }
    }
  };

  const customThemeActionLabel = (themeId: string, dirty: boolean): string => {
    const base = themeId.startsWith('custom-') ? t('Edit this theme…') : t('Make your own…');
    return dirty ? `${t('Apply')} · ${base}` : base;
  };

  const syncDirtyUi = (): void => {
    const dirty = isDirty();
    const hideBarCust = !cb.onCustomizeBar || compactBar();
    if (barCustBtn.hidden !== hideBarCust) barCustBtn.hidden = hideBarCust;
    if (lastCtrlDirty !== dirty) {
      lastCtrlDirty = dirty;
      dirtyPip.dataset.dirty = dirty ? '1' : '0';
      barCustBtn.textContent = dirty ? t('Apply & customize top bar…') : t('Customize top bar…');
    }
    const customLabel = customThemeActionLabel(session.staged.theme, dirty);
    if (customBtn.textContent !== customLabel) customBtn.textContent = customLabel;
  };

  const syncWaves = (): void => {
    const glass = activeMaterial() === 'glass';
    wavesSolidBtn.classList.toggle('on', !glass);
    wavesGlassBtn.classList.toggle('on', glass);
    wavesSolidBtn.dataset.staged = stagedMaterial === 'solid' ? '1' : '0';
    wavesGlassBtn.dataset.staged = stagedMaterial === 'glass' ? '1' : '0';
    wavesSolidBtn.setAttribute('aria-pressed', stagedMaterial === 'solid' ? 'true' : 'false');
    wavesGlassBtn.setAttribute('aria-pressed', stagedMaterial === 'glass' ? 'true' : 'false');
    wavesReadout.textContent = glass ? t('Glass') : t('Solid');
    wavesReadout.dataset.custom = glass ? '1' : '0';
    if (glass) scopeEl.dataset.lsGlass = '1';
    else delete scopeEl.dataset.lsGlass;
  };

  const syncControls = (snap: LookSnapshot): void => {
    const staged = session.staged;
    const p = paletteOf(snap.theme);
    const resolved = resolveLook(p, snap.look);
    if (activeFpsMode !== resolved.fps) {
      activeFpsMode = resolved.fps;
      fpsLastSeg = 0;
    }

    if (lastCtrlDesign !== snap.look.design) {
      lastCtrlDesign = snap.look.design;
      const meta = designMeta(snap.look.design);
      const phil = philosophyMeta(meta.philosophy);
      designBtn.textContent = `${phil.label()} · ${meta.label()}`;
      lastDesignDesc = `${phil.label()} · ${meta.label()} — ${meta.note()}`;
      syncDesignDesc();
      for (const [id, b] of designPills) b.classList.toggle('on', snap.look.design === id);
      for (const [pid, r] of philRows) r.dataset.active = meta.philosophy === pid ? '1' : '0';
    }
    for (const [id, b] of designPills) {
      const isStaged = staged.look.design === id;
      b.dataset.staged = isStaged ? '1' : '0';
      b.setAttribute('aria-pressed', isStaged ? 'true' : 'false');
    }
    if (lastCtrlTheme !== snap.theme) {
      lastCtrlTheme = snap.theme;
      themeSwatchDots[0].style.background = p.bg;
      themeSwatchDots[1].style.background = p.panel;
      themeSwatchDots[2].style.background = p.bid;
      themeSwatchDots[3].style.background = p.ask;
      themeBtnLabel.textContent = p.label;
    }
    syncDirtyUi();
    syncWaves();

    if (lastCtrlLed !== snap.look.led) { lastCtrlLed = snap.look.led; for (const [v, b] of ledGroup.map) b.classList.toggle('on', snap.look.led === v); }
    if (lastCtrlLedGlow !== snap.look.ledGlow) { lastCtrlLedGlow = snap.look.ledGlow; for (const [v, b] of ledGlowGroup.map) b.classList.toggle('on', snap.look.ledGlow === v); }
    if (lastCtrlFocus !== snap.look.focus) { lastCtrlFocus = snap.look.focus; for (const [v, b] of focusGroup.map) b.classList.toggle('on', snap.look.focus === v); }
    if (lastCtrlCap !== snap.look.cap) { lastCtrlCap = snap.look.cap; for (const [v, b] of capGroup.map) b.classList.toggle('on', snap.look.cap === v); }
    if (lastCtrlFinish !== snap.look.finish) { lastCtrlFinish = snap.look.finish; for (const [v, b] of finishGroup.map) b.classList.toggle('on', snap.look.finish === v); }
    if (lastCtrlFps !== snap.look.fps) { lastCtrlFps = snap.look.fps; for (const [v, b] of fpsGroup.map) b.classList.toggle('on', snap.look.fps === v); }
    if (lastCtrlBacklight !== snap.look.backlight) { lastCtrlBacklight = snap.look.backlight; for (const [v, b] of backlightGroup.map) b.classList.toggle('on', snap.look.backlight === v); }
    for (const [v, b] of ledGroup.map) { const s = staged.look.led === v; b.dataset.staged = s ? '1' : '0'; b.setAttribute('aria-pressed', s ? 'true' : 'false'); }
    for (const [v, b] of ledGlowGroup.map) { const s = staged.look.ledGlow === v; b.dataset.staged = s ? '1' : '0'; b.setAttribute('aria-pressed', s ? 'true' : 'false'); }
    for (const [v, b] of focusGroup.map) { const s = staged.look.focus === v; b.dataset.staged = s ? '1' : '0'; b.setAttribute('aria-pressed', s ? 'true' : 'false'); }
    for (const [v, b] of capGroup.map) { const s = staged.look.cap === v; b.dataset.staged = s ? '1' : '0'; b.setAttribute('aria-pressed', s ? 'true' : 'false'); }
    for (const [v, b] of finishGroup.map) { const s = staged.look.finish === v; b.dataset.staged = s ? '1' : '0'; b.setAttribute('aria-pressed', s ? 'true' : 'false'); }
    for (const [v, b] of fpsGroup.map) { const s = staged.look.fps === v; b.dataset.staged = s ? '1' : '0'; b.setAttribute('aria-pressed', s ? 'true' : 'false'); }
    for (const [v, b] of backlightGroup.map) { const s = staged.look.backlight === v; b.dataset.staged = s ? '1' : '0'; b.setAttribute('aria-pressed', s ? 'true' : 'false'); }

    ledGroup.readout.textContent = LED_LABEL[resolved.led]();
    ledGroup.readout.dataset.custom = snap.look.led !== 'auto' ? '1' : '0';
    ledGlowGroup.readout.textContent = LED_GLOW_LABEL[resolved.ledGlow]();
    ledGlowGroup.readout.dataset.custom = snap.look.ledGlow !== 'auto' ? '1' : '0';
    focusGroup.readout.textContent = FOCUS_LABEL[resolved.focus]();
    focusGroup.readout.dataset.custom = snap.look.focus !== 'auto' ? '1' : '0';
    finishGroup.readout.textContent = FINISH_LABEL[resolved.finish]();
    finishGroup.readout.dataset.custom = snap.look.finish !== 'auto' ? '1' : '0';
    capGroup.readout.textContent = CAP_LABEL[resolved.cap]();
    capGroup.readout.dataset.custom = snap.look.cap !== 'auto' ? '1' : '0';
    fpsGroup.readout.textContent = FPS_LABEL[resolved.fps]();
    fpsGroup.readout.dataset.custom = resolved.fps !== 'stream' ? '1' : '0';
    backlightGroup.readout.textContent = !p.dark
      ? (snap.look.backlight !== 'off'
        ? `${BACKLIGHT_LABEL.off()} (${BACKLIGHT_LABEL[snap.look.backlight]()}) · ${t('Dark themes only')}`
        : `${BACKLIGHT_LABEL.off()} · ${t('Dark themes only')}`)
      : BACKLIGHT_LABEL[resolved.backlight]();
    backlightGroup.readout.dataset.custom = resolved.backlight !== 'off' ? '1' : '0';
  };

  const flushPreview = (): void => {
    previewRaf = 0;
    if (closed || !pendingSnap) return;
    const snap = pendingSnap;
    const resolvedThemeKey = themeKey(resolveThemeId(snap.theme));
    const key = `${resolvedThemeKey}|${snap.themePicked ? 1 : 0}|${snap.look.design}|${snap.look.led}|${snap.look.ledGlow}|${snap.look.focus}|${snap.look.cap}|${snap.look.finish}|${snap.look.fps}|${snap.look.backlight}`;
    let layoutChanged = false;
    if (key !== lastRenderedKey) {
      lastRenderedKey = key;
      const prevResolved = previewState?.resolved;
      const applied = applyLookToElement(scopeEl, snap.theme, snap.look, previewState);
      previewState = applied.state;
      layoutChanged = !prevResolved
        || prevResolved.frame !== applied.resolved.frame
        || prevResolved.design !== applied.resolved.design
        || prevResolved.led !== applied.resolved.led;
    }
    syncControls(snap);
    // Measure specimen height only when frame/design/LED geometry can change (never on pure colour-theme hovers)
    // and strictly AFTER all DOM writes so we never cause write->read->write layout thrashing.
    if (layoutChanged || maxSpecimenH === 0) lockSpecimenHeight();
  };

  const applySnapshot = (snap: LookSnapshot, immediate = false): void => {
    pendingSnap = snap;
    if (immediate) {
      if (previewRaf) { cancelAnimationFrame(previewRaf); previewRaf = 0; }
      flushPreview();
      return;
    }
    if (!previewRaf) previewRaf = requestAnimationFrame(flushPreview);
  };

  // ---- Hover-previewing Dropdowns (reusing openMenu mounted inside modal!) ----
  designBtn.onclick = () => {
    clearHoverDesc();
    if (openDropKind === 'design') { openDrop?.close(); return; }
    openDrop?.close();
    const current = session.staged.look.design;
    const items: MenuItem[] = [];
    for (const phil of PHILOSOPHIES) {
      items.push({ id: `phil-${phil.id}`, label: phil.label(), heading: true });
      for (const d of designsInPhilosophy(phil.id)) {
        items.push({ id: d.id, label: d.label() });
      }
    }
    openDropKind = 'design';
    openDrop = openMenu(designBtn, items, current, {
      onPreview: id => { clearHoverDesc(); applySnapshot(session.previewLook(id ? { design: id as DesignId } : null)); },
      onSelect: id => { clearHoverDesc(); openDrop = null; openDropKind = null; applySnapshot(session.stageLook({ design: id as DesignId }), true); },
    }, 'left', { keepPanel: true, title: t('Design'), host: root, onClose: () => { openDrop = null; openDropKind = null; } });
  };

  themeBtn.onclick = () => {
    if (openDropKind === 'theme') { openDrop?.close(); return; }
    openDrop?.close();
    const ownThemes = loadCustomThemes();
    // Avoid bumping global customRevision unless an unregistered custom theme was added in another tab.
    if (ownThemes.some(th => !isThemeId(th.id))) registerCustomThemes(ownThemes);
    const auto = autoTheme(isPhone() && isCoarse(), prefersDark()), ap = PALETTES[auto]!;
    const items: MenuItem[] = [
      { id: 'auto', label: `${t('Automatic')} · ${ap.label}`, swatch: [ap.bg, ap.panel, ap.text, ap.bid, ap.ask] },
      ...THEME_ORDER.map(id => { const p = PALETTES[id]!; return { id, label: p.label, swatch: [p.bg, p.panel, p.text, p.bid, p.ask] }; }),
      ...ownThemes.map(th => { const p = paletteOf(th.id); return { id: th.id, label: p.label, swatch: [p.bg, p.panel, p.text, p.bid, p.ask] }; }),
    ];
    const staged = session.staged;
    const own = staged.theme.startsWith('custom-') && items.some(x => x.id === staged.theme);
    items.push({ id: EDIT_THEMES_ACTION, label: customThemeActionLabel(own ? staged.theme : '', isDirty()), action: true });
    openDropKind = 'theme';
    openDrop = openMenu(themeBtn, items, staged.themePicked ? staged.theme : 'auto', {
      onPreview: id => {
        if (id === null || id === EDIT_THEMES_ACTION) applySnapshot(session.previewTheme(null));
        else applySnapshot(session.previewTheme(id === 'auto' ? auto : id));
      },
      onSelect: id => {
        openDrop = null; openDropKind = null;
        if (id === EDIT_THEMES_ACTION) { close(isDirty()); cb.onEditCustomTheme(); return; }
        applySnapshot(session.stageTheme(id === 'auto' ? auto : id, id !== 'auto'), true);
      },
    }, 'left', { keepPanel: true, title: t('Theme'), host: root, onClose: () => { openDrop = null; openDropKind = null; } });
  };

  customBtn.onclick = () => { close(isDirty()); cb.onEditCustomTheme(); };
  barCustBtn.onclick = () => {
    const commit = isDirty();
    close(commit);
    cb.onCustomizeBar?.();
  };
  wavesSeg.onpointerleave = () => { hoverMaterial = null; hoverDesc = null; syncDesignDesc(); syncWaves(); };
  wavesSolidBtn.onpointerenter = e => { if (e.pointerType === 'touch') return; hoverMaterial = 'solid'; hoverDesc = wavesTip; syncDesignDesc(); syncWaves(); };
  wavesGlassBtn.onpointerenter = e => { if (e.pointerType === 'touch') return; hoverMaterial = 'glass'; hoverDesc = wavesTip; syncDesignDesc(); syncWaves(); };
  wavesSolidBtn.onfocus = () => { hoverMaterial = 'solid'; hoverDesc = wavesTip; syncDesignDesc(); syncWaves(); };
  wavesGlassBtn.onfocus = () => { hoverMaterial = 'glass'; hoverDesc = wavesTip; syncDesignDesc(); syncWaves(); };
  const clearWavesHover = (e: FocusEvent): void => {
    if (!wavesSeg.contains(e.relatedTarget as Node | null)) { hoverMaterial = null; hoverDesc = null; syncDesignDesc(); syncWaves(); }
  };
  wavesSolidBtn.onblur = clearWavesHover;
  wavesGlassBtn.onblur = clearWavesHover;
  wavesSolidBtn.onclick = () => { stagedMaterial = 'solid'; hoverMaterial = null; syncWaves(); syncDirtyUi(); };
  wavesGlassBtn.onclick = () => { stagedMaterial = 'glass'; hoverMaterial = null; syncWaves(); syncDirtyUi(); };

  resetBtn.onclick = () => {
    clearHoverDesc();
    const auto = autoTheme(isPhone() && isCoarse(), prefersDark());
    stagedMaterial = 'solid';
    hoverMaterial = null;
    applySnapshot(session.reset(auto), true);
  };
  cancelBtn.onclick = () => close(false);
  closeBtn.onclick = () => close(false);
  backdrop.onclick = () => {
    if (suppressBackdropClick) { suppressBackdropClick = false; return; }
    if (openDrop) return;
    close(false);
  };
  applyBtn.onclick = () => close(true);

  const onBodyScroll = (): void => { if (!compactBar()) openDrop?.close(); };
  body.addEventListener('scroll', onBodyScroll, { passive: true });

  // Capture backdrop pointerdown BEFORE openMenu's document listener runs so a long press on the backdrop while a dropdown is open
  // closes only the dropdown and never silently discards the staged draft on release.
  const onDocPointerDown = (e: PointerEvent): void => {
    suppressBackdropClick = openDrop !== null && (typeof e.composedPath === 'function' ? e.composedPath().includes(backdrop) : e.target === backdrop);
  };

  const activeEl = (): Element | null => (shadowRoot ? shadowRoot.activeElement : document.activeElement);
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      if (openDrop) return; // let openMenu close first on first Esc
      e.preventDefault(); e.stopPropagation();
      close(false);
      return;
    }
    if (e.key === 'Tab' && !openDrop) {
      const focusables = [...root.querySelectorAll<HTMLElement>('button, input, [tabindex]')]
        .filter(node => !node.hidden && !(node as HTMLButtonElement | HTMLInputElement).disabled && node.tabIndex >= 0 && node.offsetParent !== null);
      if (focusables.length === 0) return;
      const cur = activeEl();
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (e.shiftKey) {
        if (!cur || cur === root || cur === first || !root.contains(cur)) { e.preventDefault(); last.focus({ preventScroll: true }); }
      } else if (!cur || cur === root || cur === last || !root.contains(cur)) {
        e.preventDefault(); first.focus({ preventScroll: true });
      }
    }
  };

  const stopMode = onLayoutMode(() => { openDrop?.close(); syncScopeLayout(); syncDirtyUi(); unlockGeometry(); place(); lockSpecimenHeight(); });
  const onResize = (): void => { unlockGeometry(); place(); lockSpecimenHeight(); };

  const close = (commit = false): void => {
    if (closed) return;
    closed = true;
    activeStudio = null;
    if (fpsRaf) cancelAnimationFrame(fpsRaf);
    if (previewRaf) { cancelAnimationFrame(previewRaf); previewRaf = 0; }
    openDrop?.close();
    drag.reset();
    stopShadowTips?.();
    stopMode();
    body.removeEventListener('scroll', onBodyScroll);
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    studioHost.remove();
    if (commit) {
      if (isDirty()) {
        const finalSnap = session.staged;
        store.set({
          ...themeChange(store.state, finalSnap.theme, finalSnap.themePicked),
          look: finalSnap.look,
          material: stagedMaterial,
        });
        cb.onApplied();
      }
    } else {
      session.cancel();
    }
    if (anchor.isConnected && !compactBar()) anchor.focus({ preventScroll: true });
  };

  // Register lifecycle and dismissal handlers before starting optional canvas rendering so canvas failures can never strand an undismissable modal.
  activeStudio = { close };
  document.addEventListener('pointerdown', onDocPointerDown, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);

  // Live animated FPS canvas inside the studio preview (7-segment sprites allocated lazily only when Segment mode is previewed)
  const ensureLedSprites = (): LedSprites | null => {
    if (fpsSprites) return fpsSprites;
    try { fpsSprites = ledSprites(fpsRatio); } catch { fpsSprites = null; }
    return fpsSprites;
  };
  const sizeFpsCanvas = (): void => {
    fpsRatio = Math.max(1, Math.min(4, pixelRatio()));
    fpsCanvas.width = Math.round(LED_W * fpsRatio);
    fpsCanvas.height = Math.round(LED_H * fpsRatio);
    fpsSprites = null;
  };
  if (fpsCtx) {
    sizeFpsCanvas();
    const tickFps = (now: number): void => {
      if (closed || !fpsCtx) return;
      if (fpsLast > 0) {
        const dt = now - fpsLast;
        if (dt > 0.5 && dt < 250) {
          fpsRing.push(dt);
          const rate = 1000 / dt;
          if (rate > fpsCeiling * 1.1) {
            fpsCeiling = Math.min(480, Math.round(rate / 12) * 12 || 60);
            fpsHzBadge.textContent = `${fpsCeiling} Hz`;
          }
        }
      }
      fpsLast = now;
      if (activeFpsMode === 'stream') {
        drawStream(fpsCtx, fpsRatio, { ring: fpsRing, hz: fpsCeiling, fpsFallback: 60, lamp: 'green' });
      } else if (activeFpsMode === 'scope') {
        drawScope(fpsCtx, fpsRatio, { ring: fpsRing, hz: fpsCeiling, fpsFallback: 60, lamp: 'green' });
      } else if (fpsLastSeg === 0 || now - fpsLastSeg >= 250) {
        const sprites = ensureLedSprites();
        if (sprites) {
          fpsLastSeg = now;
          drawLed(fpsCtx, sprites, { text: String(fpsRing.liveFps ?? 60), tone: 'green', lamp: 'green', level: 0.1 });
        }
      }
      fpsRaf = requestAnimationFrame(tickFps);
    };
    fpsRaf = requestAnimationFrame(tickFps);
  }

  place();
  applySnapshot(session.active(), true);
  if (compactBar()) root.focus({ preventScroll: true });
  else applyBtn.focus({ preventScroll: true });
}
