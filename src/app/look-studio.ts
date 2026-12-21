import { el } from './dom.ts';
import { t } from './i18n.ts';
import { compactBar, isCoarse, isPhone, onLayoutMode } from './device.ts';
import { makeDraggable } from './drag.ts';
import { closeMenus, openMenu, type MenuItem } from './menu.ts';
import { closePanel } from './ui.ts';
import { loadCustomThemes, registerCustomThemes } from './custom-themes.ts';
import { autoTheme, prefersDark, themeChange, type Store } from './store.ts';
import { PALETTES, THEME_ORDER, paletteOf, resolveThemeId, themeKey } from './theme.ts';
import {
  CAP_STYLES, DESIGNS, FINISH_STYLES, FOCUS_STYLES, FPS_STYLES, LED_STYLES,
  LookSession, applyLookToElement, designMeta, resolveLook, type CapStyle, type DesignId, type FinishStyle,
  type FocusStyle, type FpsStyle, type LedStyle, type LookElementState, type LookSettings, type LookSnapshot,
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
  display: block;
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
  --bv-bar-bg: initial;
  --bv-led-on: initial;
  --bv-led-run: initial;
  --bv-led-err: initial;
  --bv-led-lock: initial;
  --bv-thumb-grip: initial;
  --bv-shadow: initial;
}
ls-scope.ls-scope {
  display: block;
  height: auto;
  overflow: visible;
  background: transparent;
  color: var(--text);
  margin: 0;
}
ls-scope.ls-scope > .look-studio.ls-specimen-root {
  position: static !important;
  inset: auto !important;
  width: auto !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  border-image: none !important;
  border-radius: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  z-index: auto !important;
  overflow: visible !important;
  animation: none !important;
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

let cachedPreviewSheets: { sig: string; sheets: CSSStyleSheet[] } | null = null;

function previewStyleSheets(doc: Document): CSSStyleSheet[] | null {
  if (typeof CSSStyleSheet === 'undefined') return null;
  const sources: CSSStyleSheet[] = [];
  const parts: string[] = [];
  for (let i = 0; i < doc.styleSheets.length; i++) {
    const sheet = doc.styleSheets[i]!;
    try {
      const len = sheet.cssRules.length;
      sources.push(sheet);
      parts.push(`${sheet.href ?? 'inline'}:${len}`);
    } catch { /* ignore cross-origin stylesheets */ }
  }
  if (sources.length === 0) return null;
  const sig = parts.join('|');
  if (cachedPreviewSheets && cachedPreviewSheets.sig === sig) return cachedPreviewSheets.sheets;
  let css = '';
  for (const sheet of sources) {
    try { css += rewriteCssRules(sheet.cssRules); } catch { /* ignore inaccessible sheet */ }
  }
  if (!css.trim()) return null;
  const appSheet = new CSSStyleSheet();
  appSheet.replaceSync(css);
  const resetSheet = new CSSStyleSheet();
  resetSheet.replaceSync(PREVIEW_SCOPE_RESET_CSS);
  cachedPreviewSheets = { sig, sheets: [appSheet, resetSheet] };
  return cachedPreviewSheets.sheets;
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
  let dropClosedAt = 0;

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

  // ---- Symmetrical 4 x 2 Design Preset Bank (hover to preview, click to stage) ----
  const designPills = new Map<DesignId, HTMLButtonElement>();
  const designStrip = el('div', { class: 'ls-design-strip', role: 'group', ariaLabel: t('Design') });
  designStrip.onpointerleave = () => applySnapshot(session.previewLook(null));
  for (const d of DESIGNS) {
    const b = el('button', { type: 'button', class: 'ls-pill', tip: d.note() },
      el('span', { class: 'ls-pill-label', textContent: d.label() }),
    );
    b.dataset.preset = d.id;
    b.onpointerenter = () => applySnapshot(session.previewLook({ design: d.id }));
    b.onfocus = () => applySnapshot(session.previewLook({ design: d.id }));
    b.onblur = e => { if (!designStrip.contains(e.relatedTarget as Node | null)) applySnapshot(session.previewLook(null)); };
    b.onclick = () => { applySnapshot(session.stageLook({ design: d.id }), true); };
    designPills.set(d.id, b);
    designStrip.append(b);
  }
  const designDesc = el('div', { class: 'ls-design-desc' });
  const specBar = el('div', { class: 'ls-spec-bar' },
    designDesc,
    el('div', { class: 'ls-top-actions' }, customBtn, barCustBtn),
  );

  // ---- Live Interactive Cockpit & Component Anatomy Specimen ----
  const specimenWrap = el('div', { class: 'ls-specimen' });
  const mockToolbar = el('div', { class: 'toolbar cockpit ls-mock-bar' });

  // Deck 1: Market + Timeframe (shows idle, latched .on, chosen underline)
  const tfBtns = ['1m', '5m', '15m', '1h'].map((tf, i) => {
    const b = el('button', { type: 'button', textContent: tf, class: i === 2 ? 'on' : i === 3 ? 'chosen' : '' });
    b.onclick = () => { for (const x of tfBtns) x.classList.remove('on'); b.classList.add('on'); };
    return b;
  });
  const tfSeg = el('div', { class: 'seg' }, ...tfBtns);
  const marketDeck = el('fieldset', { class: 'deck deck-market' },
    el('legend', { textContent: t('Market') }),
    el('div', { class: 'deck-row' },
      el('button', { type: 'button', class: 'coin-btn', textContent: 'BTC' }),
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
  const mockCollapse = el('button', { type: 'button', class: 'bar-collapse', ariaLabel: t('Hide the controls'), tip: t('Hide the controls') });
  const toolsLegend = el('legend', { class: 'tools-legend' },
    el('span', { class: 'lmf-plate', textContent: 'LMF' }),
    el('span', { class: 'tools-legend-rule', ariaHidden: 'true' }),
    mockCollapse,
  );
  const toolsDeck = el('fieldset', { class: 'deck deck-tools' },
    toolsLegend,
    el('div', { class: 'deck-row' },
      el('button', { type: 'button', class: 'guide-btn', textContent: t('Guide') }),
      el('button', { type: 'button', textContent: t('More') }),
    ),
  );
  mockToolbar.append(marketDeck, chartDeck, toolsDeck);

  // Concept #4 Component Micro-Details Grid: Button States + Dropdown Menu + Floating Inspector + Live FPS Meter
  const statesBox = el('div', { class: 'ls-card' },
    el('div', { class: 'ls-card-k', textContent: t('Button states') }),
    el('div', { class: 'ls-states-row' },
      el('button', { type: 'button', textContent: t('Idle') }),
      el('button', { type: 'button', class: 'ls-sim-hover', textContent: t('Hover') }),
      el('button', { type: 'button', class: 'ls-sim-active', textContent: t('Pressed') }),
      el('button', { type: 'button', class: 'on', textContent: t('Latched') }),
      el('button', { type: 'button', class: 'ls-sim-focus', textContent: t('Focused') }),
      el('button', { type: 'button', disabled: true, textContent: t('Disabled') }),
    ),
  );

  const mockMenu = el('div', { class: 'menu ls-inline-menu' },
    el('div', { class: 'menu-heading', textContent: t('Overlays') }),
    el('button', { type: 'button', class: 'menu-item current' },
      swatchNode(['#22e39e', '#58a6ff']), el('span', { class: 'label', textContent: t('Order book depth') }), el('span', { class: 'tick' }),
    ),
    el('button', { type: 'button', class: 'menu-item ls-sim-menu-hi' },
      swatchNode(['#f0b429', '#c48aff']), el('span', { class: 'label', textContent: t('Volume profile') }), el('span', { class: 'tick' }),
    ),
    el('button', { type: 'button', class: 'menu-item plain' },
      el('span', { class: 'label', textContent: t('Key levels') }), el('span', { class: 'tick' }),
    ),
    el('button', { type: 'button', class: 'menu-item plain' },
      el('span', { class: 'label', textContent: t('VWAP') }), el('span', { class: 'tick' }),
    ),
  );

  const mockSwitchInput = el('input', { type: 'checkbox', checked: true });
  const mockSwitch = el('label', { class: 'switch' }, mockSwitchInput, el('i'));
  const mockSlider = el('input', { type: 'range', min: '0', max: '100', value: '68' });
  const mockNum = el('input', { type: 'number', value: '95420', step: '10' });
  const mockInspector = el('div', { class: 'panel ls-inline-panel' },
    el('div', { class: 'panel-head' }, el('h3', { textContent: t('Inspector') }), el('button', { type: 'button', class: 'panel-x', ariaLabel: t('Close') })),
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

  // Isolate the live preview specimen in a Shadow DOM subtree so hovering designs/themes/anatomy never mutates
  // `document.documentElement`, never repaints or flickers the background UI/canvases, and runs at full display FPS.
  const previewHost = el('div', { class: 'ls-preview-host' });
  let scopeEl: HTMLElement = previewHost;
  const shadowSheets = typeof previewHost.attachShadow === 'function' ? previewStyleSheets(document) : null;
  if (shadowSheets) {
    const shadow = previewHost.attachShadow({ mode: 'open' });
    shadow.adoptedStyleSheets = shadowSheets;
    const scope = document.createElement('ls-scope');
    scope.className = 'ls-scope';
    const specimenRoot = el('div', { class: 'look-studio ls-specimen-root' }, specimenWrap);
    scope.append(specimenRoot);
    shadow.append(scope);
    scopeEl = scope;
  } else {
    previewHost.append(specimenWrap);
  }
  const syncScopeLayout = (): void => {
    const docEl = document.documentElement;
    if (docEl.dataset.bar) scopeEl.dataset.bar = docEl.dataset.bar;
    else delete scopeEl.dataset.bar;
    if (docEl.dataset.layout) scopeEl.dataset.layout = docEl.dataset.layout;
    else delete scopeEl.dataset.layout;
  };
  syncScopeLayout();

  // ---- Symmetrical 2 x 3 Component Anatomy Console (each module shows its live resolved spec) ----
  const anatomyGrid = el('div', { class: 'ls-anatomy-grid' });
  const buildSegGroup = <K extends keyof LookSettings, V extends LookSettings[K]>(
    key: K,
    label: string,
    values: readonly V[],
    nameOf: Readonly<Record<V & string, () => string>>,
    dense = false,
  ): { map: Map<V, HTMLButtonElement>; readout: HTMLElement } => {
    const seg = el('div', { class: 'seg ls-seg', role: 'group', ariaLabel: label });
    if (dense) seg.classList.add('ls-seg-dense');
    seg.onpointerleave = () => applySnapshot(session.previewLook(null));
    const map = new Map<V, HTMLButtonElement>();
    for (const v of values) {
      const b = el('button', { type: 'button', textContent: nameOf[v as V & string]() });
      b.onpointerenter = () => applySnapshot(session.previewLook({ [key]: v } as Partial<LookSettings>));
      b.onfocus = () => applySnapshot(session.previewLook({ [key]: v } as Partial<LookSettings>));
      b.onblur = e => { if (!seg.contains(e.relatedTarget as Node | null)) applySnapshot(session.previewLook(null)); };
      b.onclick = () => applySnapshot(session.stageLook({ [key]: v } as Partial<LookSettings>), true);
      map.set(v, b);
      seg.append(b);
    }
    const readout = el('span', { class: 'ls-anat-val' });
    anatomyGrid.append(el('div', { class: 'ls-anat-row' },
      el('div', { class: 'ls-anat-head' }, el('span', { class: 'ls-anat-k', textContent: label }), readout),
      seg,
    ));
    return { map, readout };
  };

  const ledGroup = buildSegGroup('led', t('LED style'), LED_STYLES, LED_LABEL, true);
  const focusGroup = buildSegGroup('focus', t('Focus ring'), FOCUS_STYLES, FOCUS_LABEL);
  const finishGroup = buildSegGroup('finish', t('Button finish'), FINISH_STYLES, FINISH_LABEL);
  const capGroup = buildSegGroup('cap', t('Settings key'), CAP_STYLES, CAP_LABEL);
  const fpsGroup = buildSegGroup('fps', t('FPS meter'), FPS_STYLES, FPS_LABEL);

  // 6th symmetrical module: Waves surface material (Solid | Glass) — hover-previews in Shadow DOM, stages cleanly until Apply.
  const wavesTip = t('Waves: the bars and panels around the chart turn to glass; large orders and large flow changes light it and send waves across the screen');
  const wavesSolidBtn = el('button', { type: 'button', textContent: t('Solid'), tip: wavesTip });
  const wavesGlassBtn = el('button', { type: 'button', textContent: t('Glass'), tip: wavesTip });
  const wavesReadout = el('span', { class: 'ls-anat-val' });
  const wavesSeg = el('div', { class: 'seg ls-seg', role: 'group', ariaLabel: t('Waves') }, wavesSolidBtn, wavesGlassBtn);
  anatomyGrid.append(el('div', { class: 'ls-anat-row' },
    el('div', { class: 'ls-anat-head' }, el('span', { class: 'ls-anat-k', textContent: t('Waves'), tip: wavesTip }), wavesReadout),
    wavesSeg,
  ));

  body.append(topRow, designStrip, specBar, previewHost, anatomyGrid);

  // ---- Sticky Footer (Reset on left, Cancel + Apply on right) ----
  const resetBtn = el('button', { type: 'button', textContent: t('Reset'), tip: t('Restore default appearance') });
  const cancelBtn = el('button', { type: 'button', textContent: t('Cancel') });
  const applyBtn = el('button', { type: 'button', class: 'ls-apply-btn', textContent: t('Apply') });
  const footer = el('div', { class: 'ls-foot' },
    resetBtn,
    el('span', { class: 'ls-foot-hint', textContent: t('Hover menus to preview · Apply keeps changes') }),
    el('div', { class: 'ls-foot-actions' }, cancelBtn, applyBtn),
  );

  const root = el('div', { class: 'panel look-studio glass-over', role: 'dialog', ariaModal: 'true' }, head, body, footer);
  root.setAttribute('aria-label', t('Appearance'));
  document.body.append(backdrop, root);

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
  let lastCtrlFocus: FocusStyle | '' = '';
  let lastCtrlCap: CapStyle | '' = '';
  let lastCtrlFinish: FinishStyle | '' = '';
  let lastCtrlFps: FpsStyle | '' = '';
  let lastCtrlDirty: boolean | null = null;
  let maxSpecimenH = 0;

  const lockSpecimenHeight = (): void => {
    if (compactBar()) {
      if (maxSpecimenH > 0) { maxSpecimenH = 0; previewHost.style.minHeight = ''; }
      return;
    }
    const h = specimenWrap.offsetHeight;
    if (h > maxSpecimenH) {
      maxSpecimenH = h;
      previewHost.style.minHeight = `${h}px`;
    }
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
  };

  const syncWaves = (): void => {
    const glass = activeMaterial() === 'glass';
    wavesSolidBtn.classList.toggle('on', !glass);
    wavesGlassBtn.classList.toggle('on', glass);
    wavesReadout.textContent = glass ? t('Glass') : t('Solid');
    wavesReadout.dataset.custom = glass ? '1' : '0';
    if (glass) scopeEl.dataset.lsGlass = '1';
    else delete scopeEl.dataset.lsGlass;
  };

  const syncControls = (snap: LookSnapshot): void => {
    const p = paletteOf(snap.theme);
    const resolved = resolveLook(p, snap.look);
    if (activeFpsMode !== resolved.fps) {
      activeFpsMode = resolved.fps;
      fpsLastSeg = 0;
    }

    if (lastCtrlDesign !== snap.look.design) {
      lastCtrlDesign = snap.look.design;
      const meta = designMeta(snap.look.design);
      designBtn.textContent = meta.label();
      designDesc.textContent = `${meta.label()} — ${meta.note()}`;
      for (const [id, b] of designPills) b.classList.toggle('on', snap.look.design === id);
    }
    if (lastCtrlTheme !== snap.theme) {
      lastCtrlTheme = snap.theme;
      themeSwatchDots[0].style.background = p.bg;
      themeSwatchDots[1].style.background = p.panel;
      themeSwatchDots[2].style.background = p.bid;
      themeSwatchDots[3].style.background = p.ask;
      themeBtnLabel.textContent = p.label;
      customBtn.textContent = snap.theme.startsWith('custom-') ? t('Edit this theme…') : t('Make your own…');
    }
    syncDirtyUi();
    syncWaves();

    if (lastCtrlLed !== snap.look.led) { lastCtrlLed = snap.look.led; for (const [v, b] of ledGroup.map) b.classList.toggle('on', snap.look.led === v); }
    if (lastCtrlFocus !== snap.look.focus) { lastCtrlFocus = snap.look.focus; for (const [v, b] of focusGroup.map) b.classList.toggle('on', snap.look.focus === v); }
    if (lastCtrlCap !== snap.look.cap) { lastCtrlCap = snap.look.cap; for (const [v, b] of capGroup.map) b.classList.toggle('on', snap.look.cap === v); }
    if (lastCtrlFinish !== snap.look.finish) { lastCtrlFinish = snap.look.finish; for (const [v, b] of finishGroup.map) b.classList.toggle('on', snap.look.finish === v); }
    if (lastCtrlFps !== snap.look.fps) { lastCtrlFps = snap.look.fps; for (const [v, b] of fpsGroup.map) b.classList.toggle('on', snap.look.fps === v); }

    ledGroup.readout.textContent = LED_LABEL[resolved.led]();
    ledGroup.readout.dataset.custom = snap.look.led !== 'auto' ? '1' : '0';
    focusGroup.readout.textContent = FOCUS_LABEL[resolved.focus]();
    focusGroup.readout.dataset.custom = snap.look.focus !== 'auto' ? '1' : '0';
    finishGroup.readout.textContent = FINISH_LABEL[resolved.finish]();
    finishGroup.readout.dataset.custom = snap.look.finish !== 'auto' ? '1' : '0';
    capGroup.readout.textContent = CAP_LABEL[resolved.cap]();
    capGroup.readout.dataset.custom = snap.look.cap !== 'auto' ? '1' : '0';
    fpsGroup.readout.textContent = FPS_LABEL[resolved.fps]();
    fpsGroup.readout.dataset.custom = resolved.fps !== 'stream' ? '1' : '0';
  };

  const flushPreview = (): void => {
    previewRaf = 0;
    if (closed || !pendingSnap) return;
    const snap = pendingSnap;
    const resolvedThemeKey = themeKey(resolveThemeId(snap.theme));
    const key = `${resolvedThemeKey}|${snap.themePicked ? 1 : 0}|${snap.look.design}|${snap.look.led}|${snap.look.focus}|${snap.look.cap}|${snap.look.finish}|${snap.look.fps}`;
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
    if (openDropKind === 'design') { openDrop?.close(); return; }
    openDrop?.close();
    const current = session.staged.look.design;
    const items: MenuItem[] = DESIGNS.map(d => ({ id: d.id, label: d.label(), tip: d.note() }));
    openDropKind = 'design';
    openDrop = openMenu(designBtn, items, current, {
      onPreview: id => applySnapshot(session.previewLook(id ? { design: id as DesignId } : null)),
      onSelect: id => { openDrop = null; openDropKind = null; applySnapshot(session.stageLook({ design: id as DesignId }), true); },
    }, 'left', { keepPanel: true, title: t('Design'), host: root, onClose: () => { openDrop = null; openDropKind = null; dropClosedAt = performance.now(); } });
  };

  themeBtn.onclick = () => {
    if (openDropKind === 'theme') { openDrop?.close(); return; }
    openDrop?.close();
    const ownThemes = loadCustomThemes();
    registerCustomThemes(ownThemes);
    const auto = autoTheme(isPhone() && isCoarse(), prefersDark()), ap = PALETTES[auto]!;
    const items: MenuItem[] = [
      { id: 'auto', label: `${t('Automatic')} · ${ap.label}`, swatch: [ap.bg, ap.panel, ap.text, ap.bid, ap.ask] },
      ...THEME_ORDER.map(id => { const p = PALETTES[id]!; return { id, label: p.label, swatch: [p.bg, p.panel, p.text, p.bid, p.ask] }; }),
      ...ownThemes.map(th => { const p = paletteOf(th.id); return { id: th.id, label: p.label, swatch: [p.bg, p.panel, p.text, p.bid, p.ask] }; }),
    ];
    const staged = session.staged;
    const own = staged.theme.startsWith('custom-') && items.some(x => x.id === staged.theme);
    items.push({ id: EDIT_THEMES_ACTION, label: own ? t('Edit this theme…') : t('Make your own…'), action: true });
    openDropKind = 'theme';
    openDrop = openMenu(themeBtn, items, staged.themePicked ? staged.theme : 'auto', {
      onPreview: id => {
        if (id === null || id === EDIT_THEMES_ACTION) applySnapshot(session.previewTheme(null));
        else applySnapshot(session.previewTheme(id === 'auto' ? auto : id));
      },
      onSelect: id => {
        openDrop = null; openDropKind = null;
        if (id === EDIT_THEMES_ACTION) { close(true); cb.onEditCustomTheme(); return; }
        applySnapshot(session.stageTheme(id === 'auto' ? auto : id, id !== 'auto'), true);
      },
    }, 'left', { keepPanel: true, title: t('Theme'), host: root, onClose: () => { openDrop = null; openDropKind = null; dropClosedAt = performance.now(); } });
  };

  customBtn.onclick = () => { close(true); cb.onEditCustomTheme(); };
  barCustBtn.onclick = () => {
    const commit = isDirty();
    close(commit);
    cb.onCustomizeBar?.();
  };
  wavesSeg.onpointerleave = () => { hoverMaterial = null; syncWaves(); };
  wavesSolidBtn.onpointerenter = wavesSolidBtn.onfocus = () => { hoverMaterial = 'solid'; syncWaves(); };
  wavesGlassBtn.onpointerenter = wavesGlassBtn.onfocus = () => { hoverMaterial = 'glass'; syncWaves(); };
  const clearWavesHover = (e: FocusEvent): void => {
    if (!wavesSeg.contains(e.relatedTarget as Node | null)) { hoverMaterial = null; syncWaves(); }
  };
  wavesSolidBtn.onblur = clearWavesHover;
  wavesGlassBtn.onblur = clearWavesHover;
  wavesSolidBtn.onclick = () => { stagedMaterial = 'solid'; hoverMaterial = null; syncWaves(); syncDirtyUi(); };
  wavesGlassBtn.onclick = () => { stagedMaterial = 'glass'; hoverMaterial = null; syncWaves(); syncDirtyUi(); };

  resetBtn.onclick = () => {
    const auto = autoTheme(isPhone() && isCoarse(), prefersDark());
    stagedMaterial = 'solid';
    hoverMaterial = null;
    applySnapshot(session.reset(auto), true);
  };
  cancelBtn.onclick = () => close(false);
  closeBtn.onclick = () => close(false);
  backdrop.onclick = () => {
    if (openDrop || performance.now() - dropClosedAt < 120) return;
    close(false);
  };
  applyBtn.onclick = () => close(true);

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      if (openDrop) return; // let openMenu close first on first Esc
      e.preventDefault(); e.stopPropagation();
      close(false);
    }
  };

  // Live animated FPS canvas inside the studio preview
  const sizeFpsCanvas = (): void => {
    fpsRatio = Math.max(1, Math.min(4, pixelRatio()));
    fpsCanvas.width = Math.round(LED_W * fpsRatio);
    fpsCanvas.height = Math.round(LED_H * fpsRatio);
    fpsSprites = ledSprites(fpsRatio);
  };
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
    } else if (fpsSprites && (fpsLastSeg === 0 || now - fpsLastSeg >= 250)) {
      fpsLastSeg = now;
      drawLed(fpsCtx, fpsSprites, { text: String(fpsRing.liveFps ?? 60), tone: 'green', lamp: 'green', level: 0.1 });
    }
    fpsRaf = requestAnimationFrame(tickFps);
  };
  fpsRaf = requestAnimationFrame(tickFps);

  const stopMode = onLayoutMode(() => { syncScopeLayout(); maxSpecimenH = 0; previewHost.style.minHeight = ''; place(); lockSpecimenHeight(); });
  const onResize = (): void => place();
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);

  const close = (commit = false): void => {
    if (closed) return;
    closed = true;
    activeStudio = null;
    if (fpsRaf) cancelAnimationFrame(fpsRaf);
    if (previewRaf) { cancelAnimationFrame(previewRaf); previewRaf = 0; }
    openDrop?.close();
    stopMode();
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    root.remove();
    backdrop.remove();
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

  activeStudio = { close };
  applySnapshot(session.active(), true);
  place();
  lockSpecimenHeight();
  if (!compactBar()) applyBtn.focus({ preventScroll: true });
}
