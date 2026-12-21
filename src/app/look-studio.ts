import { el } from './dom.ts';
import { t } from './i18n.ts';
import { compactBar, isCoarse, isPhone, onLayoutMode } from './device.ts';
import { makeDraggable } from './drag.ts';
import { closeMenus, openMenu, type MenuItem } from './menu.ts';
import { closePanel } from './ui.ts';
import { loadCustomThemes, registerCustomThemes } from './custom-themes.ts';
import { autoTheme, prefersDark, themeChange, type Store } from './store.ts';
import { PALETTES, THEME_ORDER, paletteOf } from './theme.ts';
import {
  CAP_STYLES, DEFAULT_LOOK, DESIGNS, FINISH_STYLES, FOCUS_STYLES, FPS_STYLES, LED_STYLES,
  LookSession, designMeta, resolveLook, type CapStyle, type DesignId, type FinishStyle,
  type FocusStyle, type FpsStyle, type LedStyle, type LookSettings, type LookSnapshot,
} from './look.ts';
import { LED_H, LED_W, drawLed, ledSprites, type LedSprites } from './fps/led.ts';
import { StreamRing, drawStream } from './fps/stream.ts';
import { pixelRatio } from './pixel-ratio.ts';

export interface LookStudioCallbacks {
  /** Apply a transient or staged look + theme preview to the live page (chrome, canvases, glass, FPS meter). */
  onPreview(snapshot: LookSnapshot | null): void;
  /** Open the existing custom theme colour editor panel. */
  onEditCustomTheme(): void;
  /** Open the live in-place desktop top-bar customizer (`BarEditor`) after closing the studio. */
  onCustomizeBar?: () => void;
  /** Called after Apply commits to the store so the toolbar and status bar can refit cleanly. */
  onApplied(): void;
}

const EDIT_THEMES_ACTION = 'edit-themes';

let activeStudio: { close(commit?: boolean): void } | null = null;
export const isLookStudioOpen = (): boolean => activeStudio !== null;
export const closeLookStudio = (): void => activeStudio?.close(false);

const LED_LABEL: Readonly<Record<LedStyle, () => string>> = {
  auto: () => t('Auto'),
  jewel: () => t('Jewel'),
  pill: () => t('Pill'),
  square: () => t('Square'),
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
  const session = new LookSession(initial);
  let closed = false;
  let openDrop: { close(): void } | null = null;
  let openDropKind: 'design' | 'theme' | null = null;
  let dropClosedAt = 0;

  const backdrop = el('div', { class: 'look-studio-backdrop' });
  const closeBtn = el('button', { type: 'button', class: 'panel-x', ariaLabel: t('Close'), tip: t('Close (Esc)') });
  const titleBadge = el('span', { class: 'ls-sub', textContent: t('Design Studio') });
  const head = el('div', { class: 'panel-head' }, el('h3', { textContent: t('Appearance') }), titleBadge, closeBtn);
  const body = el('div', { class: 'panel-body ls-body' });

  // ---- Top orthogonal selector row (Design dropdown + Theme dropdown + Custom theme + Waves) ----
  const designBtn = el('button', { type: 'button', class: 'ls-drop-btn', ariaHasPopup: 'listbox' });
  const themeBtn = el('button', { type: 'button', class: 'ls-drop-btn theme-btn', ariaHasPopup: 'listbox' });
  const customBtn = el('button', { type: 'button', class: 'ls-tool-btn', textContent: t('Make your own…'), tip: t('Create or edit a custom colour theme') });
  const barCustBtn = el('button', { type: 'button', class: 'ls-tool-btn ls-bar-btn', textContent: t('Customize top bar…'), tip: t('Drag buttons, rename decks, and create custom blocks directly on the top bar'), hidden: !cb.onCustomizeBar || compactBar() });
  const wavesBtn = el('button', { type: 'button', class: 'led-btn ls-tool-btn', textContent: t('Waves'), tip: t('Waves: the bars and panels around the chart turn to glass; large orders and large flow changes light it and send waves across the screen') });

  const topRow = el('div', { class: 'ls-top-row' },
    el('label', { class: 'ls-field' }, el('span', { class: 'ls-field-k', textContent: t('Design') }), designBtn),
    el('label', { class: 'ls-field' }, el('span', { class: 'ls-field-k', textContent: t('Theme') }), themeBtn),
    el('div', { class: 'ls-top-actions' }, wavesBtn, customBtn, barCustBtn),
  );

  // ---- Design quick-switch strip (hover to preview, click to stage) ----
  const designPills = new Map<DesignId, HTMLButtonElement>();
  const designStrip = el('div', { class: 'ls-design-strip', role: 'group', ariaLabel: t('Design') });
  for (const d of DESIGNS) {
    const b = el('button', { type: 'button', class: 'ls-pill', textContent: d.label(), tip: d.note() });
    b.onpointerenter = () => applySnapshot(session.previewLook({ design: d.id }));
    b.onpointerleave = () => applySnapshot(session.previewLook(null));
    b.onfocus = () => applySnapshot(session.previewLook({ design: d.id }));
    b.onblur = () => applySnapshot(session.previewLook(null));
    b.onclick = () => { applySnapshot(session.stageLook({ design: d.id })); };
    designPills.set(d.id, b);
    designStrip.append(b);
  }
  const designDesc = el('div', { class: 'ls-design-desc' });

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

  // Live animated FPS preview inside the specimen so users immediately see Stream vs 7-Segment!
  const fpsCanvas = el('canvas', { class: 'ls-fps-canvas', width: LED_W, height: LED_H });
  const fpsCtx = fpsCanvas.getContext('2d');
  const fpsRing = new StreamRing();
  let fpsSprites: LedSprites | null = null;
  let fpsRaf = 0, fpsLast = 0, fpsLastSeg = 0, fpsRatio = 1;
  const fpsBox = el('div', { class: 'ls-card ls-fps-card' },
    el('div', { class: 'ls-card-k', textContent: t('Frame rate') }),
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

  // ---- Component Anatomy Controls (directly visible!) ----
  const anatomyGrid = el('div', { class: 'ls-anatomy-grid' });
  const buildSegGroup = <K extends keyof LookSettings, V extends LookSettings[K]>(
    key: K,
    label: string,
    values: readonly V[],
    nameOf: Readonly<Record<V & string, () => string>>,
  ): Map<V, HTMLButtonElement> => {
    const seg = el('div', { class: 'seg ls-seg', role: 'group', ariaLabel: label });
    const map = new Map<V, HTMLButtonElement>();
    for (const v of values) {
      const b = el('button', { type: 'button', textContent: nameOf[v as V & string]() });
      b.onpointerenter = () => applySnapshot(session.previewLook({ [key]: v } as Partial<LookSettings>));
      b.onpointerleave = () => applySnapshot(session.previewLook(null));
      b.onfocus = () => applySnapshot(session.previewLook({ [key]: v } as Partial<LookSettings>));
      b.onblur = () => applySnapshot(session.previewLook(null));
      b.onclick = () => applySnapshot(session.stageLook({ [key]: v } as Partial<LookSettings>));
      map.set(v, b);
      seg.append(b);
    }
    anatomyGrid.append(el('div', { class: 'ls-anat-row' }, el('span', { class: 'ls-anat-k', textContent: label }), seg));
    return map;
  };

  const ledBtns = buildSegGroup('led', t('LED style'), LED_STYLES, LED_LABEL);
  const focusBtns = buildSegGroup('focus', t('Focus ring'), FOCUS_STYLES, FOCUS_LABEL);
  const capBtns = buildSegGroup('cap', t('Settings key'), CAP_STYLES, CAP_LABEL);
  const finishBtns = buildSegGroup('finish', t('Button finish'), FINISH_STYLES, FINISH_LABEL);
  const fpsBtns = buildSegGroup('fps', t('FPS meter'), FPS_STYLES, FPS_LABEL);

  body.append(topRow, designStrip, designDesc, specimenWrap, anatomyGrid);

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

  const syncControls = (snap: LookSnapshot): void => {
    const p = paletteOf(snap.theme);
    const meta = designMeta(snap.look.design);
    const resolved = resolveLook(p, snap.look);
    if (activeFpsMode !== resolved.fps) {
      activeFpsMode = resolved.fps;
      fpsLastSeg = 0;
    }

    designBtn.textContent = meta.label();
    designDesc.textContent = `${meta.label()} — ${meta.note()}`;
    themeBtn.replaceChildren(swatchNode([p.bg, p.panel, p.bid, p.ask]), el('span', { textContent: p.label }));
    customBtn.textContent = snap.theme.startsWith('custom-') ? t('Edit this theme…') : t('Make your own…');
    barCustBtn.hidden = !cb.onCustomizeBar || compactBar();
    barCustBtn.textContent = session.dirty() ? t('Apply & customize top bar…') : t('Customize top bar…');
    wavesBtn.dataset.state = store.state.material === 'glass' ? 'on' : 'off';

    for (const [id, b] of designPills) b.classList.toggle('on', snap.look.design === id);
    for (const [v, b] of ledBtns) b.classList.toggle('on', snap.look.led === v);
    for (const [v, b] of focusBtns) b.classList.toggle('on', snap.look.focus === v);
    for (const [v, b] of capBtns) b.classList.toggle('on', snap.look.cap === v);
    for (const [v, b] of finishBtns) b.classList.toggle('on', snap.look.finish === v);
    for (const [v, b] of fpsBtns) b.classList.toggle('on', snap.look.fps === v);
  };

  const applySnapshot = (snap: LookSnapshot): void => {
    cb.onPreview(snap);
    syncControls(snap);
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
      onSelect: id => { openDrop = null; openDropKind = null; applySnapshot(session.stageLook({ design: id as DesignId })); },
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
        applySnapshot(session.stageTheme(id === 'auto' ? auto : id, id !== 'auto'));
      },
    }, 'left', { keepPanel: true, title: t('Theme'), host: root, onClose: () => { openDrop = null; openDropKind = null; dropClosedAt = performance.now(); } });
  };

  customBtn.onclick = () => { close(true); cb.onEditCustomTheme(); };
  barCustBtn.onclick = () => {
    const commit = session.dirty();
    close(commit);
    cb.onCustomizeBar?.();
  };
  wavesBtn.onclick = () => {
    store.set({ material: store.state.material === 'glass' ? 'solid' : 'glass' });
    wavesBtn.dataset.state = store.state.material === 'glass' ? 'on' : 'off';
  };

  resetBtn.onclick = () => {
    const auto = autoTheme(isPhone() && isCoarse(), prefersDark());
    applySnapshot(session.reset(auto));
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
        if (rate > fpsCeiling * 1.1) fpsCeiling = Math.min(480, Math.round(rate / 12) * 12 || 60);
      }
    }
    fpsLast = now;
    if (activeFpsMode === 'stream') {
      drawStream(fpsCtx, fpsRatio, { ring: fpsRing, hz: fpsCeiling, fpsFallback: 60, lamp: 'green' });
    } else if (fpsSprites && (fpsLastSeg === 0 || now - fpsLastSeg >= 250)) {
      fpsLastSeg = now;
      drawLed(fpsCtx, fpsSprites, { text: String(fpsRing.liveFps ?? 60), tone: 'green', lamp: 'green', level: 0.1 });
    }
    fpsRaf = requestAnimationFrame(tickFps);
  };
  fpsRaf = requestAnimationFrame(tickFps);

  const stopMode = onLayoutMode(() => place());
  const onResize = (): void => place();
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);

  const close = (commit = false): void => {
    if (closed) return;
    closed = true;
    activeStudio = null;
    if (fpsRaf) cancelAnimationFrame(fpsRaf);
    openDrop?.close();
    stopMode();
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    root.remove();
    backdrop.remove();
    if (commit) {
      const finalSnap = session.staged;
      store.set({
        ...themeChange(store.state, finalSnap.theme, finalSnap.themePicked),
        look: finalSnap.look,
      });
      cb.onPreview(null);
      cb.onApplied();
    } else {
      session.cancel();
      cb.onPreview(null);
    }
    if (anchor.isConnected && !compactBar()) anchor.focus({ preventScroll: true });
  };

  activeStudio = { close };
  syncControls(session.active());
  place();
  if (!compactBar()) applyBtn.focus({ preventScroll: true });
}
