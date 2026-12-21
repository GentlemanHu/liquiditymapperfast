import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PALETTES, THEME_ORDER, bevelMaps, chromeFor, contrastRatio, mixHex, themeKey, themeVars } from '../src/app/theme.ts';
import {
  BACKLIGHT_STYLES, CAP_STYLES, DEFAULT_LOOK, DESIGNS, DESIGN_IDS, FINISH_STYLES, FOCUS_STYLES, FPS_STYLES, LED_GLOW_STYLES, LED_STYLES,
  PHILOSOPHIES, PHILOSOPHY_IDS, LookSession, designsInPhilosophy, philosophyMeta, readLook, resolveLook, sameLook,
} from '../src/app/look.ts';
import { closeLookStudio, isLookStudioOpen, openLookStudio, rewritePreviewSelector } from '../src/app/look-studio.ts';
import { CUSTOM_THEMES_KEY, newTheme, registerCustomThemes } from '../src/app/custom-themes.ts';
import { Store, initialState } from '../src/app/store.ts';
import { FakeElement, FakeEvent, FakePage } from './fake-dom.mts';
import { STREAM_BARS, StreamRing, drawStream } from '../src/app/fps/stream.ts';
import { drawScope } from '../src/app/fps/scope.ts';
import { menuBoxWidth } from '../src/app/menu.ts';

test('readLook validates every field and defaults to Machined Cockpit with live-stream FPS', () => {
  assert.deepEqual(DEFAULT_LOOK, { design: 'machined', led: 'auto', ledGlow: 'auto', focus: 'auto', cap: 'auto', finish: 'auto', fps: 'stream', backlight: 'off' });
  assert.deepEqual(readLook(undefined), DEFAULT_LOOK);
  assert.deepEqual(readLook(null), DEFAULT_LOOK);
  assert.deepEqual(readLook([]), DEFAULT_LOOK);
  assert.deepEqual(readLook({ design: 'bogus', led: 'neon', ledGlow: 'bright', focus: 42, cap: null, finish: 'gloss', fps: 'fast', backlight: 'uv' }), DEFAULT_LOOK);
  const custom = readLook({ design: 'avionics', led: 'badge', ledGlow: 'on', focus: 'brackets', cap: 'gear', finish: 'flat', fps: 'segment', backlight: 'amber' });
  assert.deepEqual(custom, { design: 'avionics', led: 'badge', ledGlow: 'on', focus: 'brackets', cap: 'gear', finish: 'flat', fps: 'segment', backlight: 'amber' });
  assert.equal(sameLook(custom, { ...custom }), true);
  assert.equal(sameLook(custom, DEFAULT_LOOK), false);
});

test('all 14 designs across the 5 canonical philosophies pair orthogonally with any palette while Baseline preserves legacy per-palette frames', () => {
  assert.deepEqual(PHILOSOPHY_IDS, ['skeuomorphism', 'flat', 'material', 'neumorphism', 'glassmorphism']);
  assert.deepEqual(PHILOSOPHIES.map(p => p.id), [...PHILOSOPHY_IDS]);
  assert.equal(DESIGN_IDS.length, 14);
  assert.deepEqual(DESIGNS.map(d => d.id), [...DESIGN_IDS]);
  for (const phil of PHILOSOPHY_IDS) {
    const members = designsInPhilosophy(phil);
    assert.ok(members.length >= 2 && members.length <= 4, `${phil} has 2–4 non-bloated representatives (${members.length})`);
    assert.ok(philosophyMeta(phil).label().length > 0);
  }
  for (const id of DESIGN_IDS) {
    for (const themeId of ['daylight', 'dark', 'classic', 'classicdark', 'amber', 'nightfall', 'vellum'] as const) {
      const p = PALETTES[themeId]!;
      const resolved = resolveLook(p, { ...DEFAULT_LOOK, design: id });
      assert.ok((PHILOSOPHY_IDS as readonly string[]).includes(resolved.philosophy));
      assert.equal(resolved.finishCustom, false);
      assert.ok((LED_STYLES as readonly string[]).includes(resolved.led) && String(resolved.led) !== 'auto');
      assert.ok((LED_GLOW_STYLES as readonly string[]).includes(resolved.ledGlow) && String(resolved.ledGlow) !== 'auto');
      assert.ok((FOCUS_STYLES as readonly string[]).includes(resolved.focus) && String(resolved.focus) !== 'auto');
      assert.ok((CAP_STYLES as readonly string[]).includes(resolved.cap) && String(resolved.cap) !== 'auto');
      assert.ok((FINISH_STYLES as readonly string[]).includes(resolved.finish) && String(resolved.finish) !== 'auto');
      assert.ok((FPS_STYLES as readonly string[]).includes(resolved.fps));
      if (id === 'baseline') assert.equal(resolved.frame, p.frame, `baseline preserves ${themeId} frame`);
      else if (id === 'retro95' || id === 'classic95') assert.equal(resolved.frame, 'bevel', `${id} engages bevel on ${themeId}`);
      else assert.equal(resolved.frame, 'editor', `${id} uses orthogonal editor shell on ${themeId}`);
    }
  }
  // Explicit bevel finish engages bevel frame on modern designs too; explicit flat/machined sets finishCustom=true and overrides bevel on Retro/Classic '95 and Baseline.
  assert.equal(resolveLook(PALETTES.nightfall!, { ...DEFAULT_LOOK, design: 'avionics', finish: 'bevel' }).frame, 'bevel');
  assert.equal(resolveLook(PALETTES.dark!, { ...DEFAULT_LOOK, design: 'material', finish: 'flat' }).finishCustom, true);
  assert.equal(resolveLook(PALETTES.dark!, { ...DEFAULT_LOOK, design: 'neumorph', finish: 'machined' }).finishCustom, true);
  assert.equal(resolveLook(PALETTES.dark!, { ...DEFAULT_LOOK, design: 'frosted', finish: 'bevel' }).frame, 'bevel');
  assert.equal(resolveLook(PALETTES.classicdark!, { ...DEFAULT_LOOK, design: 'retro95', finish: 'flat' }).frame, 'editor');
  assert.equal(resolveLook(PALETTES.classic!, { ...DEFAULT_LOOK, design: 'classic95', finish: 'machined' }).frame, 'editor');
  assert.equal(resolveLook(PALETTES.classic!, { ...DEFAULT_LOOK, design: 'baseline', finish: 'flat' }).frame, 'editor');
  assert.equal(resolveLook(PALETTES.dark!, { ...DEFAULT_LOOK, design: 'baseline', finish: 'bevel' }).frame, 'bevel');
});

test('LookSession hover preview never mutates staged or committed state, and Cancel restores byte-for-byte', () => {
  const initial = { theme: 'daylight', themePicked: false, look: { ...DEFAULT_LOOK } };
  const s = new LookSession(initial);
  assert.equal(s.dirty(), false);

  // Hovering a theme previews immediately without staging.
  const hoveredTheme = s.previewTheme('amber');
  assert.equal(hoveredTheme.theme, 'amber');
  assert.equal(s.staged.theme, 'daylight');
  assert.equal(s.dirty(), false);

  // Leaving the menu restores staged cleanly.
  assert.equal(s.previewTheme(null).theme, 'daylight');

  // Hovering a design and anatomy option previews without staging.
  const hoveredDesign = s.previewLook({ design: 'vellum', led: 'badge' });
  assert.equal(hoveredDesign.look.design, 'vellum');
  assert.equal(hoveredDesign.look.led, 'badge');
  assert.equal(s.staged.look.design, 'machined');
  assert.equal(s.dirty(), false);
  assert.equal(s.previewLook(null).look.design, 'machined');

  // Staging changes marks dirty, and Cancel restores committed snapshot byte-for-byte.
  s.stageTheme('nightfall', true);
  s.stageLook({ design: 'avionics', focus: 'brackets', fps: 'segment' });
  assert.equal(s.dirty(), true);
  assert.deepEqual(s.staged, {
    theme: 'nightfall',
    themePicked: true,
    look: { design: 'avionics', led: 'auto', ledGlow: 'auto', focus: 'brackets', cap: 'auto', finish: 'auto', fps: 'segment', backlight: 'off' },
  });
  assert.deepEqual(s.cancel(), initial);
});

test('bevelMaps generates valid 9-slice SVG data URIs for every non-classic palette', () => {
  for (const id of ['amber', 'nightfall', 'vellum', 'daylight', 'midnight'] as const) {
    const maps = bevelMaps(PALETTES[id]!);
    for (const k of ['bv-raised', 'bv-pressed', 'bv-sunken', 'bv-window', 'bv-etched', 'bv-field', 'bv-dither', 'bv-check', 'bv-led-on', 'bv-led-run', 'bv-led-err', 'bv-led-lock']) {
      assert.match(maps[k]!, /^url\("data:image\/svg\+xml,/, `${id}: ${k}`);
    }
    assert.match(maps['bv-bar-bg']!, /^linear-gradient\(90deg,/, `${id}: bv-bar-bg`);
  }
});

test('Amber Phosphor, Nightfall, and Vellum satisfy contrast & surface-separation targets', () => {
  const amber = PALETTES.amber!, ac = chromeFor(amber);
  assert.equal(ac.face, '#22180a', 'Amber uses full-strength warm tactile face');
  assert.ok(contrastRatio(ac.face, amber.panel) >= 1.12, `Amber face separates from panel (${contrastRatio(ac.face, amber.panel).toFixed(2)})`);
  assert.ok(contrastRatio(amber.text, ac.face) >= 8.5, 'Amber text crisp on button face');
  assert.ok(contrastRatio(amber.muted, ac.face) >= 4.5, 'Amber muted crisp on button face');
  assert.ok(contrastRatio(ac.edge, amber.panel) >= 4.0, 'Amber edge crisp on panel');

  const nf = PALETTES.nightfall!, nfc = chromeFor(nf);
  assert.equal(nfc.face, '#1c222b');
  assert.ok(contrastRatio(nf.text, nfc.face) >= 12);

  const vel = PALETTES.vellum!, vc = chromeFor(vel);
  assert.equal(vc.face, '#eeece4');
  assert.equal(vel.colourSafe, true);
  assert.ok(contrastRatio(vel.text, vc.face) >= 13);

  // Exhaustive audit across all 26 built-in themes: text on face, editor/precision/bevel latched faces, and light-theme WARN/LIVE/ERR badges.
  for (const tid of THEME_ORDER) {
    const p = PALETTES[tid]!;
    const c = chromeFor(p);
    assert.ok(contrastRatio(p.text, c.face) >= 4.5, `${tid}: text on face`);
    assert.ok(contrastRatio(p.text, mixHex(c.face, p.ui, 0.20)) >= 4.5, `${tid}: text on tinted latched button`);
    if (!p.dark) {
      assert.ok(contrastRatio(p.text, mixHex(c.face, '#ffffff', 0.5)) >= 4.5, `${tid}: text on light bevel dither button.on`);
      assert.ok(contrastRatio('#ffffff', c.caution) >= 4.5, `${tid}: white WARN badge text on light caution`);
      assert.ok(contrastRatio('#ffffff', p.ask) >= 4.0, `${tid}: white ERR badge text on light ask`);
      assert.ok(contrastRatio('#ffffff', p.bid) >= 3.2, `${tid}: white LIVE badge text on light bid`);
    } else {
      assert.ok(contrastRatio(p.text, mixHex(c.well, c.face, 0.28)) >= 4.5, `${tid}: text on dark bevel pressed well`);
    }
  }
});

test('StreamRing tracks high-refresh frame intervals without a 60 FPS cap and wraps cleanly', () => {
  const ring = new StreamRing();
  assert.equal(ring.liveFps, null);
  assert.equal(ring.at(0), 0);

  // Feed 40 frames of 144 Hz (6.944 ms) — exceeds ring length (26) to exercise wrap-around.
  for (let i = 0; i < STREAM_BARS + 14; i++) ring.push(1000 / 144);
  assert.equal(ring.count, STREAM_BARS);
  assert.ok(ring.liveFps! >= 143 && ring.liveFps! <= 145, `144 Hz reads ${ring.liveFps}`);
  assert.ok(ring.at(STREAM_BARS - 1) > 140);

  // One slow hitch frame shows at newest slot, and invalid intervals are ignored.
  ring.push(50);
  ring.push(0);
  ring.push(Number.NaN);
  assert.ok(Math.abs(ring.at(STREAM_BARS - 1) - 20) < 0.1);

  ring.clear();
  assert.equal(ring.count, 0);
  assert.equal(ring.liveFps, null);
});

test('chrome.css and styles.css enforce non-overlapping fold key, all 8 designs, anatomy hooks, and bar-editor exclusions', () => {
  const chrome = fs.readFileSync('src/app/chrome.css', 'utf8');
  const styles = fs.readFileSync('src/app/styles.css', 'utf8');
  // Fold key sits in normal flex flow inside .tools-legend (no negative top overlap).
  assert.ok(styles.includes('.toolbar.cockpit .deck-tools .tools-legend > .bar-collapse'), 'styles places fold key inside .tools-legend');
  assert.ok(!chrome.includes('top: -13px'), 'bevel no longer uses overlapping negative-top fold key');
  // All designs, anatomy hooks, and Design Studio Glass guard are present.
  for (const token of ['data-design="baseline"', 'data-design="classic95"', 'data-design="retro95"', 'data-design="neows"', 'data-design="precision"', 'data-design="avionics"', 'data-design="vellum"', 'data-led="pill"', 'data-led="square"', 'data-led="badge"', 'data-focus="dashed"', 'data-focus="brackets"', 'data-cap="gear"', 'data-finish="flat"', 'data-finish="machined"', '.look-studio', '.bar-grip']) {
    assert.ok(chrome.includes(token), `chrome.css defines ${token}`);
  }
  assert.doesNotMatch(chrome, /:where\([^)]*::(?:before|after)/, 'no pseudo-elements inside :where()');
  // Light Retro-Futurist '95 & Classic '95 latched buttons must keep high-contrast var(--text) (never white-on-light dither).
  assert.ok(chrome.includes(':root[data-frame="bevel"]:where([data-design="retro95"][data-theme="light"])'), 'light retro95 latched rule present in chrome.css');
  // Anatomy overrides must beat Bevel specificity (LED pill/badge/jewel, gear end-cap, focus ring/dashed/brackets, Classic 95 dark checkmarks).
  assert.ok(chrome.includes(':root[data-led="badge"]:not([data-bar="compact"]) .statusbar .status-controls .led-btn'), 'badge LED beats bevel statusbar padding specificity');
  assert.ok(chrome.includes(':root[data-led="pill"]:not([data-bar="compact"]) .toolbar.cockpit .led-btn'), 'pill LED beats bevel toolbar padding specificity');
  assert.ok(chrome.includes(':root[data-frame="bevel"][data-cap="gear"]:not([data-bar="compact"]) .split > .split-cfg::before'), 'gear cap beats bevel sliders specificity');
  assert.ok(chrome.includes(':root[data-focus="ring"] :is(button, select, summary):focus-visible'), 'ring focus overrides bevel dotted focus');
  assert.ok(chrome.includes(':root[data-frame="bevel"]:where([data-design="classic95"]) .led-btn[data-state="on"]::before'), 'classic95 dark checkmarks beat dark bevel phosphor square');
  assert.ok(chrome.includes(':root[data-led="badge"][data-theme="light"]:not([data-bar="compact"]) .led-btn[data-state="on"][data-note="running"]::before'), 'light WARN badge uses white text');
  assert.ok(!chrome.includes('background: var(--caution); color: #121418;'), 'no low-contrast dark text on light WARN badge');
  // LookStudio dropdowns must not use `.list` (which hides ticks and collapses swatch rows in Bevel).
  const lookStudio = fs.readFileSync('src/app/look-studio.ts', 'utf8');
  assert.ok(!lookStudio.includes('list: true'), 'LookStudio dropdowns avoid .menu.list 1-col bevel breakage');
  // LookStudio polish invariants: high-contrast subtitle in Bevel/Textmode, unified dropdown arrow, single-row desktop menu labels, single-row Button states, compact inline Overlays swatches.
  assert.ok(chrome.includes(':where([data-frame="bevel"]) .look-studio .ls-sub'), 'bevel Design Studio subtitle uses title-bar contrast');
  assert.ok(chrome.includes(':where([data-frame="textmode"]) .look-studio .ls-sub'), 'textmode Design Studio subtitle uses inverse title-bar contrast');
  assert.ok(chrome.includes(':root[data-frame="bevel"] :is(.coin-btn, .theme-btn, .language-btn, .ls-drop-btn)::after'), 'Design and Theme dropdowns share Bevel pixel arrow');
  assert.ok(chrome.includes('.ls-drop-btn { display: inline-flex; align-items: center;'), 'Design dropdown button uses flex centering');
  assert.ok(chrome.includes('html:not([data-bar="compact"]) .look-studio .menu:not(.ls-inline-menu) .menu-item .label { white-space: nowrap;'), 'desktop Design Studio dropdown rows stay single-line');
  assert.ok(chrome.includes('.ls-inline-menu .swatch i { width: 7px; height: 11px; }'), 'inline Overlays specimen menu uses compact 7x11 swatches');
  assert.ok(chrome.includes(':where([data-frame="bevel"]) :is(.look-studio, .look-studio .menu, .look-studio .ls-card, .look-studio .ls-inline-panel) { background: var(--face); }'), 'bevel Design Studio surfaces use authentic --face instead of white --panel');
  assert.ok(chrome.includes('html[data-bar="compact"] .look-studio {\n  z-index: 95;'), 'compact/phone Design Studio sits above its z-94 backdrop');
  assert.ok(chrome.includes('html[data-bar="compact"] .look-studio .menu:not(.ls-inline-menu) { z-index: 120; }'), 'compact/phone Design Studio dropdown menu sits above its z-115 scrim');
  assert.ok(chrome.includes(':where([data-frame="textmode"]) .ls-sim-menu-hi { background: var(--text) !important; color: var(--bg) !important; box-shadow: none; }'), 'textmode simulated hovered menu row uses inverse video');
  assert.ok(lookStudio.includes('Math.min(860, window.innerWidth - 24)'), 'LookStudio desktop modal width matches 860px cap');
  const studio = fs.readFileSync('docs/proposals/design-overhaul/studio.html', 'utf8');
  assert.ok(!studio.includes(':root[data-theme="light"] .cockpit-root button.on'), 'studio light inverse button.on is scoped strictly to current baseline');
  assert.ok(studio.includes(':where([data-theme="light"][data-design="current"]) .cockpit-root button.on'), 'studio scopes light inverse slab to current baseline only');
  assert.ok(studio.includes('.cockpit-root .deck-tools > legend.tools-legend > .bar-collapse'), 'studio fold key beats .cockpit-root button height/padding');
  assert.ok(studio.includes('tipSuppressedFor'), 'studio dismisses and guards hover tooltips on button click');
});

test('menuBoxWidth expands desktop scrolling menus by classic scrollbar width without double-counting or viewport overflow', () => {
  // Blink subtracts 16 px Bevel scrollbar from clientWidth while offsetWidth stays at naturalW (301 px): expands to 317 px so labels never clip.
  assert.equal(menuBoxWidth(301, 301, 16, 1264), 317);
  // Browser already expanded offsetWidth to 317 px for the 16 px scrollbar: never double-counts to 333 px.
  assert.equal(menuBoxWidth(301, 317, 16, 1264), 317);
  // Non-scrolling menu or overlay scrollbars (sb = 0): keeps exact natural width.
  assert.equal(menuBoxWidth(240, 240, 0, 1264), 240);
  // Subpixel natural width rounds up before adding scrollbar width.
  assert.equal(menuBoxWidth(301.2, 301, 10, 1264), 312);
  // Clamps safely to viewport cap on narrow windows.
  assert.equal(menuBoxWidth(380, 380, 16, 360), 360);
});

test('compact/phone Design Studio pins inline specimen menu and panel to static flow above mobile.css and Bevel compact specificity', () => {
  const chrome = fs.readFileSync('src/app/chrome.css', 'utf8');
  const mobile = fs.readFileSync('src/app/mobile.css', 'utf8');

  // Confirm the mobile bottom-sheet rules we are guarding against still exist in mobile.css and Bevel compact.
  assert.ok(mobile.includes('html[data-bar="compact"] .panel, html[data-bar="compact"] .menu'), 'mobile.css bottom-sheet rule present');
  assert.ok(chrome.includes(':root[data-frame="bevel"][data-bar="compact"] :is(.panel, .menu)'), 'bevel compact bottom-sheet rule present');

  const blockOf = (css: string, selector: string): string => {
    const idx = css.indexOf(selector);
    assert.ok(idx >= 0, `expected selector in chrome.css: ${selector}`);
    const open = css.indexOf('{', idx);
    const close = css.indexOf('}', open);
    assert.ok(open > idx && close > open, `expected CSS block for ${selector}`);
    return css.slice(open + 1, close);
  };

  // Inline specimen menu must not inherit dropdown z-index: 120 on desktop or phone.
  assert.ok(!chrome.includes('.look-studio .menu { z-index: 120;'), 'desktop .look-studio .menu z-index is gated with :not(.ls-inline-menu)');
  assert.ok(chrome.includes('.look-studio .menu:not(.ls-inline-menu) { z-index: 120; }'), 'desktop dropdown menu keeps z-index: 120');

  // Generic compact override beats mobile.css html[data-bar="compact"] .menu / .panel ((0,3,1) > (0,2,1)).
  const compactInline = blockOf(chrome, 'html[data-bar="compact"] .look-studio :is(.ls-inline-menu, .ls-inline-panel)');
  for (const decl of ['position: static', 'inset: auto', 'width: auto', 'max-height: none', 'z-index: auto', 'animation: none']) {
    assert.ok(compactInline.includes(decl), `compact inline specimen sets ${decl}`);
  }
  assert.ok(!compactInline.includes('safe-area-inset-bottom'), 'compact inline specimen drops bottom-sheet safe-area padding');

  // Compact inline menu rows and inline inspector header drop oversized phone sheet metrics.
  const compactInlineItem = blockOf(chrome, 'html[data-bar="compact"] .look-studio .ls-inline-menu .menu-item');
  assert.ok(compactInlineItem.includes('min-height: 0'), 'compact inline menu items drop 50px/40px phone min-height');
  const compactInlineHead = blockOf(chrome, 'html[data-bar="compact"] .look-studio .ls-inline-panel > .panel-head');
  assert.ok(compactInlineHead.includes('min-height: 24px'), 'compact inline panel header stays compact');

  // Bevel compact override beats :root[data-frame="bevel"][data-bar="compact"] :is(.panel, .menu) ((0,5,0) > (0,4,0)).
  const bevelCompactInline = blockOf(chrome, ':root[data-frame="bevel"][data-bar="compact"] .look-studio :is(.ls-inline-menu, .ls-inline-panel)');
  for (const decl of ['position: static', 'inset: auto', 'width: auto', 'max-height: none', 'z-index: auto', 'padding: 2px', 'animation: none']) {
    assert.ok(bevelCompactInline.includes(decl), `bevel compact inline specimen sets ${decl}`);
  }
  assert.ok(!bevelCompactInline.includes('safe-area-inset-bottom'), 'bevel compact inline specimen drops bottom-sheet safe-area padding');

  const bevelCompactItem = blockOf(chrome, ':root[data-frame="bevel"][data-bar="compact"] .look-studio .ls-inline-menu .menu-item');
  assert.ok(bevelCompactItem.includes('min-height: 0'), 'bevel compact inline menu items drop 46px min-height');
  const bevelCompactHead = blockOf(chrome, ':root[data-frame="bevel"][data-bar="compact"] .look-studio .ls-inline-panel > .panel-head');
  assert.ok(bevelCompactHead.includes('height: 20px'), 'bevel compact inline panel header drops 34px phone sheet height');
  const bevelCompactCloseIcon = blockOf(chrome, ':root[data-frame="bevel"][data-bar="compact"] .look-studio .ls-inline-panel > .panel-head > .panel-x::before');
  assert.ok(bevelCompactCloseIcon.includes('width: 8px; height: 7px'), 'bevel compact inline close glyph beats (0,6,1) sheet close rule');
});

test('Design Studio compact footer alignment, anatomy LED preview, Waves glass isolation, and safe-area deduplication', () => {
  const chrome = fs.readFileSync('src/app/chrome.css', 'utf8');
  const glass = fs.readFileSync('src/app/glass/ui-glass.ts', 'utf8');
  const studioTs = fs.readFileSync('src/app/look-studio.ts', 'utf8');

  // Footer actions stay anchored right when .ls-foot-hint is hidden on compact, and compact footer buttons beat mobile.css (0,3,2).
  assert.ok(chrome.includes('.ls-foot-actions { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; }'), 'footer actions anchor right without relying on .ls-foot-hint');
  assert.ok(chrome.includes('html[data-bar="compact"] .look-studio .ls-foot button { height: auto; min-height: 36px; }'), 'compact footer button rule matches/beats mobile.css .panel :is(button, select, input[type=number]) (0,3,2)');

  // Safe-area-inset-bottom is not doubled between .look-studio and .ls-foot in Editor or Bevel compact.
  assert.ok(chrome.includes('border-bottom: 0; padding-bottom: 0;'), 'compact .look-studio drops panel safe-area-inset-bottom padding');
  assert.ok(chrome.includes(':root[data-frame="bevel"][data-bar="compact"] .look-studio { padding: 2px; }'), 'bevel compact .look-studio drops duplicate bottom safe-area padding');

  // Anatomy segmented buttons beat styles.css .panel .seg button ((0,2,1)) and wrap cleanly on compact phones without horizontal overflow.
  assert.ok(chrome.includes('.look-studio .ls-seg button { height: 22px; padding: 0 7px; font-size: 11px; }'), 'desktop anatomy seg buttons beat .panel .seg button');
  assert.ok(chrome.includes('html[data-bar="compact"] .look-studio .ls-anat-row { flex-wrap: wrap;'), 'compact anatomy rows wrap cleanly on narrow phones');
  assert.ok(chrome.includes('html[data-bar="compact"] .look-studio .ls-seg button { height: auto; min-height: 28px;'), 'compact anatomy seg buttons beat mobile.css 40px min-height');
  assert.ok(chrome.includes('html[data-bar="compact"] .look-studio button.ls-pill { height: auto; min-height: 28px;'), 'compact design pills beat mobile.css 40px min-height');

  // Component Anatomy LED styles apply inside .look-studio even on compact/phone viewports (not gated out by :not([data-bar="compact"])).
  for (const led of ['jewel', 'pill', 'badge'] as const) {
    assert.ok(chrome.includes(`:root[data-led="${led}"] .look-studio .ls-mock-bar .led-btn`), `${led} LED padding applies inside compact Design Studio specimen`);
    assert.ok(chrome.includes(`:root[data-led="${led}"] .look-studio .led-btn::before`), `${led} LED indicator renders inside compact Design Studio`);
  }
  assert.ok(chrome.includes(':root[data-led="square"]:not([data-frame="bevel"]) .look-studio .led-btn::before'), 'square LED indicator renders inside compact Design Studio');
  assert.ok(chrome.includes('.ls-tool-btn.led-btn { padding-left: 20px; }'), 'Waves LED button keeps left clearance under square/auto LED styles');

  // Classic 95 Pure compact keeps solid --bar titlebar; Bevel compact inline menu keeps weight 400.
  assert.ok(chrome.includes(':root[data-frame="bevel"][data-design="classic95"][data-bar="compact"] :is(.panel-head, .sheet-head)'), 'Classic 95 Pure compact titlebar uses solid --bar');
  assert.ok(chrome.includes(':root[data-frame="bevel"][data-bar="compact"] .look-studio .ls-inline-menu .menu-item.current .label { font-weight: 400; }'), 'Bevel compact inline menu current label keeps non-bold weight');

  // Waves (Glass) leaves .ls-mock-bar opaque and ui-glass.ts excludes .look-studio subtree from WebGL glass rects.
  assert.ok(chrome.includes('html[data-material="glass"] :is(.toolbar:not(.ls-mock-bar), .statusbar, .dock)'), 'Glass transparency skips .ls-mock-bar inside Design Studio');
  assert.ok(chrome.includes('html[data-material="glass"] .toolbar:not(.ls-mock-bar) .deck'), 'Glass deck transparency skips .ls-mock-bar decks');
  assert.ok(glass.includes("if (node.closest('.look-studio')) continue;"), 'ui-glass.ts #measure skips .look-studio and its specimen subtree');

  // Decorative miniature number input inside compact Inspector specimen avoids iOS Safari focus auto-zoom.
  assert.ok(studioTs.includes('mockNum.readOnly = compactBar();'), 'compact Design Studio sets mockNum readOnly to avoid iOS zoom');
});

test('rewritePreviewSelector maps :root/html/body to isolated Shadow DOM scope while preserving specificity and strings', () => {
  assert.equal(rewritePreviewSelector(':root[data-frame="bevel"]'), '.ls-scope[data-frame="bevel"]');
  assert.equal(rewritePreviewSelector(':root:not([data-frame="bevel"]) .led-btn'), '.ls-scope:not([data-frame="bevel"]) .led-btn');
  assert.equal(rewritePreviewSelector(':where(:root:not([data-frame="bevel"])) button.open'), ':where(.ls-scope:not([data-frame="bevel"])) button.open');
  assert.equal(rewritePreviewSelector('html[data-bar="compact"] .look-studio'), 'ls-scope[data-bar="compact"] .look-studio');
  assert.equal(rewritePreviewSelector('html, body'), 'ls-scope, ls-scope');
  // Must not corrupt hyphenated class names, attribute names, or quoted/unquoted attribute values.
  assert.equal(rewritePreviewSelector('.panel-body .ls-body .ls-inline-panel-body'), '.panel-body .ls-body .ls-inline-panel-body');
  assert.equal(rewritePreviewSelector('[data-tip="html body :root"] .html-box'), '[data-tip="html body :root"] .html-box');
  assert.equal(rewritePreviewSelector('[data-part=body] [data-kind=html]'), '[data-part=body] [data-kind=html]');
  assert.equal(rewritePreviewSelector(':where([data-frame="bevel"]) button'), ':where([data-frame="bevel"]) button');
});

test('theme derivations (chromeFor, themeVars, bevelMaps) are memoized per Palette without cross-palette leakage', () => {
  const dark = PALETTES.dark!, amber = PALETTES.amber!;
  assert.equal(chromeFor(dark), chromeFor(dark), 'chromeFor memoizes default-strength result per palette');
  assert.equal(themeVars(dark), themeVars(dark), 'themeVars memoizes per palette');
  assert.equal(bevelMaps(amber), bevelMaps(amber), 'bevelMaps memoizes per palette');
  assert.notEqual(themeVars(dark), themeVars(amber), 'distinct palettes cache independently');
  const clone = { ...dark, bg: '#111114' };
  assert.notEqual(themeVars(clone), themeVars(dark), 'fresh custom palette instance computes fresh vars');
  assert.equal(themeVars(clone).bg, '#111114');
});

test('Design Studio isolates hover previews from the background UI, coalesces to rAF, and includes vertical pill LED & studio design polish', () => {
  const studioTs = fs.readFileSync('src/app/look-studio.ts', 'utf8');
  const menuTs = fs.readFileSync('src/app/menu.ts', 'utf8');
  const chrome = fs.readFileSync('src/app/chrome.css', 'utf8');

  // Background isolation & performance invariants:
  assert.ok(!studioTs.includes('cb.onPreview('), 'Design Studio never calls cb.onPreview to mutate the background UI before Apply');
  assert.ok(studioTs.includes('attachShadow({ mode: \'open\' })'), 'specimen mounts inside an isolated Shadow DOM host');
  assert.ok(studioTs.includes('applyLookToElement(scopeEl,'), 'preview applies strictly to isolated scopeEl');
  assert.ok(studioTs.includes('requestAnimationFrame(flushPreview)'), 'hover previews coalesce to at most one update per animation frame');
  assert.ok(studioTs.includes('designStrip.onpointerleave ='), 'Design pills clear preview at strip container level to avoid gap flicker');
  assert.ok(studioTs.includes('seg.onpointerleave ='), 'Anatomy buttons clear preview at group container level to avoid gap flicker');
  assert.ok(menuTs.includes('if (id === lastPreview) return;'), 'openMenu deduplicates pointerenter + focus double-preview calls');

  // Vertical pill LED saves horizontal width (4x10px vertical bar, 14px left padding) and Neo-Workstation uses it by default.
  assert.equal(resolveLook(PALETTES.dark!, { ...DEFAULT_LOOK, design: 'neows' }).led, 'pill');
  assert.ok(chrome.includes('padding-left: 14px;'), 'vertical pill LED uses compact 14px left padding');
  assert.ok(chrome.includes('width: 4px; height: 10px; margin-top: -5px;'), 'pill LED is rendered vertically (4x10px)');

  // Restored studio.html visual design details for Machined, Retro '95, Neo-Workstation, and Precision Workstation.
  assert.ok(chrome.includes(':where([data-design="neows"]:not([data-frame="bevel"])) :is(.panel, .menu, dialog.venues, .tour-card) {\n  border-top: 2px solid var(--caution);'), 'Neo-Workstation includes 2px caution top accent on panels/menus');
  assert.ok(chrome.includes(':where([data-design="neows"]:not([data-frame="bevel"])) button.on'), 'Neo-Workstation includes bottom-accent tactical latched button');
  assert.ok(chrome.includes(':where([data-design="precision"]:not([data-frame="bevel"])) :is(button:where(:not('), 'Precision Workstation restores distinct --title keycap surface');
  assert.ok(chrome.includes(':where([data-design="retro95"][data-frame="bevel"]) :is(.panel, .lv-pop, dialog.venues, .tour-card, .menu) {\n  box-shadow: 3px 3px 0 rgba(0, 0, 0, .42);'), 'Retro-Futurist 95 includes hard offset window shadow');

  // Exhaustive contrast audit for Neo-Workstation & Precision Workstation latched surfaces, toolbar legend, and dark LMF plate across all 26 themes.
  for (const tid of THEME_ORDER) {
    const p = PALETTES[tid]!;
    const c = chromeFor(p);
    assert.ok(contrastRatio(p.text, mixHex(c.face, c.caution, 0.16)) >= 4.5, `${tid}: Neo-Workstation text on caution-tinted latch`);
    assert.ok(contrastRatio(p.text, mixHex(c.well, p.ui, 0.16)) >= 4.5, `${tid}: Precision text on well-tinted latch`);
    assert.ok(Math.min(contrastRatio(c.caution, p.panel), contrastRatio(c.caution, c.face), contrastRatio(c.caution, mixHex(p.bg, c.face, 0.52))) >= 4.5, `${tid}: Neo-Workstation caution legend contrast`);
    if (p.dark) assert.ok(contrastRatio('#111317', c.caution) >= 4.5, `${tid}: Neo-Workstation dark LMF plate contrast`);
  }

  // Review regression guards: Shadow DOM --bv-* inheritance reset, Bevel .ls-specimen button.on matching, hover exclusion specificity,
  // zero-glow ordering after data-led, layout-thrash avoidance in flushPreview/openMenu, and Shadow DOM tip click-swallow.
  const tipTs = fs.readFileSync('src/app/tip.ts', 'utf8');
  for (const bvReset of ['--bv-dither-pressed: initial;', '--bv-pressed-well: initial;', '--bv-latch: initial;']) {
    assert.ok(studioTs.includes(bvReset), `Shadow DOM :host severs inherited ${bvReset}`);
  }
  assert.ok(chrome.includes(':root[data-frame="bevel"] .ls-specimen button.on'), 'Bevel button.on matches .ls-specimen inside Shadow DOM');
  assert.ok(chrome.includes(':root[data-frame="bevel"]:where([data-theme="dark"]) .ls-specimen button.on'), 'Dark bevel button.on matches .ls-specimen inside Shadow DOM');
  assert.ok(chrome.includes(':root[data-frame="bevel"]:where([data-design="retro95"][data-theme="dark"]) :is(.toolbar, .statusbar, .pane-head, .panel, .sheet, .replay-bar, .ls-specimen) button.on'), 'Retro 95 dark button.on matches .ls-specimen inside Shadow DOM');
  assert.ok(chrome.includes(':root[data-frame="bevel"]:where([data-design="classic95"]) :is(.toolbar, .statusbar, .pane-head, .panel, .sheet, .replay-bar, .ls-specimen) button.on'), 'Classic 95 button.on matches .ls-specimen inside Shadow DOM');
  assert.ok(chrome.includes(':where([data-design="retro95"][data-frame="bevel"]) button:where(:not('), 'Retro 95 hover keeps exclusions inside :where() so .coin-row/.guide-hit hover wins');
  assert.ok(chrome.includes(':where([data-design="precision"]:not([data-frame="bevel"])) :is(button:where(:not(.on, .menu-item, .dock-tab, .help, .grip, .edge-tab, .coin-row,'), 'Precision button/hover rules exclude non-key and accent buttons');
  const pillIdx = chrome.indexOf(':root[data-led="pill"]:not([data-bar="compact"]) .led-btn[data-state="on"]::before');
  const zeroGlowIdx = chrome.indexOf(':root[data-led-glow="off"]:not([data-bar="compact"]) .led-btn[data-state="on"]:not(.flash)::before');
  const flashIdx = chrome.indexOf(':root[data-led]:not([data-bar="compact"]) .led-btn.sound-btn.flash::before');
  assert.ok(pillIdx > 0 && zeroGlowIdx > pillIdx && flashIdx > zeroGlowIdx, 'LED glow-off gate sits after data-led pill/jewel/square and before sound-flash');
  assert.ok(studioTs.includes('if (layoutChanged || maxSpecimenH === 0) lockSpecimenHeight();'), 'flushPreview avoids forced synchronous layout on pure colour-theme hovers');
  assert.ok(menuTs.includes('const rowHeights = rows.map(row => `${row.offsetHeight}px`);'), 'openMenu batches row height reads before style writes');
  assert.ok(tipTs.includes('if (s && Date.now() < s.until && raw instanceof Node && s.node.contains(raw))'), 'tip swallow uses composedPath origin for Shadow DOM elements');
});

test('analog Signal LED, CRT Scope FPS renderer, and symmetrical Design Studio layout invariants hold', () => {
  // New orthogonal anatomy choices validate and resolve cleanly without altering DEFAULT_LOOK.
  assert.ok(LED_STYLES.includes('signal'));
  assert.ok(FPS_STYLES.includes('scope'));
  const analog = readLook({ design: 'retro95', led: 'signal', focus: 'dashed', cap: 'sliders', finish: 'bevel', fps: 'scope' });
  assert.deepEqual(analog, { design: 'retro95', led: 'signal', ledGlow: 'auto', focus: 'dashed', cap: 'sliders', finish: 'bevel', fps: 'scope', backlight: 'off' });
  const resolved = resolveLook(PALETTES.classicdark!, analog);
  assert.equal(resolved.led, 'signal');
  assert.equal(resolved.fps, 'scope');
  assert.equal(resolved.frame, 'bevel');

  // Exercise drawScope and drawStream on empty, steady, and hitched rings using a recording 2D context stub.
  const makeCtx = () => {
    const ops: string[] = [];
    const arcs: { x: number; y: number; r: number }[] = [];
    const grad = { addColorStop: () => {} };
    const ctx = {
      fillStyle: '', strokeStyle: '', font: '', textAlign: 'start', textBaseline: 'alphabetic',
      globalAlpha: 1, lineWidth: 1, lineJoin: 'miter', lineCap: 'butt',
      setTransform: () => { ops.push('setTransform'); },
      createLinearGradient: () => { ops.push('grad'); return grad; },
      fillRect: () => { ops.push('fillRect'); },
      beginPath: () => { ops.push('beginPath'); },
      moveTo: () => { ops.push('moveTo'); },
      lineTo: () => { ops.push('lineTo'); },
      closePath: () => { ops.push('closePath'); },
      fill: () => { ops.push('fill'); },
      stroke: () => { ops.push('stroke'); },
      arc: (x: number, y: number, r: number) => { ops.push('arc'); arcs.push({ x, y, r }); },
      fillText: (text: string) => { ops.push(`text:${text}`); },
      save: () => { ops.push('save'); },
      restore: () => { ops.push('restore'); },
    } as unknown as CanvasRenderingContext2D;
    return { ctx, ops, arcs };
  };

  const ring = new StreamRing();
  const emptyScope = makeCtx();
  drawScope(emptyScope.ctx, 2, { ring, hz: 60, fpsFallback: null, lamp: 'amber' });
  assert.ok(emptyScope.ops.includes('text:--- FPS'), 'empty scope renders idle readout');
  assert.ok(!emptyScope.ops.includes('stroke'), 'empty scope skips waveform stroke until samples arrive');

  for (let i = 0; i < STREAM_BARS; i++) ring.push(1000 / 120);
  ring.push(40); // hitch sample
  const activeScope = makeCtx();
  drawScope(activeScope.ctx, 2, { ring, hz: 120, fpsFallback: 120, lamp: 'green' });
  assert.ok(activeScope.ops.filter(o => o === 'stroke').length === 2, 'active scope paints dual-pass bloom + core trace');
  assert.ok(activeScope.ops.filter(o => o === 'grad').length >= 3, 'active scope paints well, beam persistence decay, and under-trace fill gradients');
  assert.ok(activeScope.ops.some(o => o.startsWith('text:') && o.endsWith(' FPS') && !o.includes('---')), 'active scope prints live FPS');

  // High-overshoot samples (150% of nominal Hz) must stay cleanly inside top bezel without clipping leading beam dot.
  const hotRing = new StreamRing();
  for (let i = 0; i < STREAM_BARS; i++) hotRing.push(1000 / 90);
  const hotScope = makeCtx();
  drawScope(hotScope.ctx, 2, { ring: hotRing, hz: 60, fpsFallback: 60, lamp: 'green' });
  const leadDot = hotScope.arcs[0]!;
  assert.ok(leadDot.y - leadDot.r >= 1.2, `scope leading beam dot stays clear of top bezel (y=${leadDot.y}, r=${leadDot.r})`);

  const activeStream = makeCtx();
  drawStream(activeStream.ctx, 2, { ring, hz: 120, fpsFallback: 120, lamp: 'red' });
  assert.ok(activeStream.ops.filter(o => o === 'fillRect').length > STREAM_BARS * 2, 'active stream paints bars + hot phosphor peak caps');

  // Verify symmetrical Design Studio layout, next-level LEDs, Waves staging isolation, and cockpit micro-details in chrome.css and look-studio.ts.
  const chrome = fs.readFileSync('src/app/chrome.css', 'utf8');
  const studioTs = fs.readFileSync('src/app/look-studio.ts', 'utf8');
  assert.ok(chrome.includes('data-led="signal"'), 'chrome.css defines analog 3-bar Signal LED');
  assert.ok(chrome.includes(':root[data-led="signal"] .look-studio .ls-mock-bar .led-btn'), 'Signal LED works inside compact Design Studio');
  assert.ok(chrome.includes('1px 6px / 2px 3px no-repeat') && chrome.includes('5px 4px / 2px 5px no-repeat') && chrome.includes('9px 1px / 2px 8px no-repeat'), 'Signal LED uses crisp integer pixel geometry inside 12x10 recessed well');
  assert.ok(chrome.includes('radial-gradient(circle at 32% 28%'), 'Jewel LED uses domed 3D optical specular gradient');
  assert.ok(!chrome.includes('calc(50% - 1px) 0 / min(calc(100% - 8px), 22px) 2px'), 'Retro-Futurist 95 drops stubby floating 22px latched dash');
  assert.ok(chrome.includes('0 0 / calc(100% - 2px) 2px no-repeat'), 'Bevel latched top rail stops cleanly inside right 2px bevel');
  assert.ok(chrome.includes('grid-template-columns: repeat(4, minmax(0, 1fr))'), 'Design Preset Bank uses symmetrical 4x2 equal-width grid');
  assert.ok(chrome.includes('grid-template-columns: repeat(3, minmax(0, 1fr))'), 'Button states specimen uses symmetrical 3x2 keycap matrix');
  assert.ok(chrome.includes('align-items: stretch;'), 'Specimen micro-grid stretches all three columns to equal height');
  assert.ok(chrome.includes('.ls-inline-menu .menu-item { flex: 1 1 auto; align-content: center; }'), 'Inline Overlays menu distributes rows evenly across stretched column height');
  assert.ok(chrome.includes('.look-studio .ls-seg.ls-seg-dense > button { padding: 0 4px; font-size: 10.5px; }'), 'Dense 6-button LED rail tightens padding for verbose locales');
  assert.ok(chrome.includes('.ls-anat-val[data-custom="1"]'), 'Anatomy modules display live resolved spec readouts');
  assert.ok(chrome.includes(':where(.ls-scope[data-ls-glass="1"]) .ls-specimen'), 'Waves Glass previews inside isolated Shadow DOM specimen without clobbering philosophies');
  assert.ok(chrome.includes('html[data-bar="compact"] .look-studio .ls-seg button { height: auto; min-height: 28px; margin-left: 0; border-radius: var(--radius);'), 'Compact wrapped anatomy segments drop -1px overhang');
  assert.ok(studioTs.includes('drawScope(fpsCtx,'), 'Design Studio live FPS specimen renders Scope mode');
  assert.ok(studioTs.includes("b.dataset.preset = d.id;"), 'Design Preset Bank tags each key with its signature preset emblem');
  assert.ok(!studioTs.includes("store.set({ material:"), 'Waves never mutates live store before Apply');
  assert.ok(studioTs.includes('material: stagedMaterial,'), 'Waves commits atomically with theme and look on Apply');
  assert.ok(studioTs.includes("stagedMaterial = 'solid';"), 'Reset restores Waves material to solid');
});

test('full-modal Design Studio Shadow DOM isolation, locked desktop geometry, and Shadow DOM menu/modal guards hold', () => {
  const studioTs = fs.readFileSync('src/app/look-studio.ts', 'utf8');
  const menuTs = fs.readFileSync('src/app/menu.ts', 'utf8');
  const chrome = fs.readFileSync('src/app/chrome.css', 'utf8');
  const sheetTs = fs.readFileSync('src/app/sheet.ts', 'utf8');
  const mainTs = fs.readFileSync('src/app/main.ts', 'utf8');

  // Full modal (backdrop + .look-studio + open dropdowns) lives inside the isolated Shadow DOM host.
  assert.ok(studioTs.includes("const studioHost = el('div', { class: 'look-studio-host' });"), 'Design Studio mounts a single Shadow DOM host');
  assert.ok(studioTs.includes('scope.append(backdrop, root);'), 'entire modal and backdrop sit inside isolated <ls-scope>');
  assert.ok(studioTs.includes('--bv-c-raised: initial;') && studioTs.includes('--bv-down: initial;'), ':host severs all inherited Bevel tokens');
  assert.ok(studioTs.includes('rule instanceof CSSKeyframesRule'), 'rewriteCssRules preserves @keyframes rules verbatim');

  // Desktop geometry locks modal height, specimen stage height, and segmented anatomy rail columns once on open (zero hover chatter).
  assert.ok(studioTs.includes('if (maxSpecimenH > 0) return;'), 'desktop geometry locks once on open instead of shifting during hovers');
  assert.ok(studioTs.includes("anatomySegs[i]!.classList.add('ls-seg-locked');"), 'anatomy segmented rails lock column proportions across font/frame switches');
  assert.ok(studioTs.includes('root.style.height = `${lockedModalH}px`;'), 'desktop modal height locks to prevent vertical cursor slip');
  assert.ok(chrome.includes(':root[data-frame="bevel"]:not([data-bar="compact"]) .look-studio .ls-body { padding: 16px 9px 10px; scrollbar-width: thin; }'), 'Bevel desktop body padding + scrollbar compensates 18px titlebar + 4px outer frame to exact 38px/13px origin');
  assert.ok(chrome.includes(':root[data-frame="textmode"]:not([data-bar="compact"]) .look-studio .ls-body { padding: 8px 10px 10px; }'), 'Textmode desktop body padding compensates 3px double border to exact 38px/13px origin');
  assert.ok(chrome.includes(':root:is([data-design="neows"], [data-design="avionics"]):not([data-frame="bevel"]):not([data-bar="compact"]) .look-studio .ls-body { padding-top: 9px; }'), 'Neo-Workstation and Avionics MFD desktop body padding compensate 2px top border');
  assert.ok(chrome.includes(':where(:is([data-design="neows"], [data-design="avionics"]):not([data-frame="bevel"]):not([data-bar="compact"])) .look-studio .menu:not(.ls-inline-menu) { padding-top: 1px; }'), 'Neo-Workstation and Avionics open dropdown padding compensate 2px top border');
  assert.ok(chrome.includes(':where([data-frame="textmode"]:not([data-bar="compact"])) .look-studio .menu:not(.ls-inline-menu) { padding: 0; }'), 'Textmode open dropdown padding compensates 3px double border to exact 3px inset');
  assert.ok(chrome.includes('html:not([data-bar="compact"]) .look-studio .ls-seg.ls-seg-locked { display: grid; align-items: stretch; }'), 'locked anatomy rails use CSS Grid for zero-drift button geometry');
  assert.ok(chrome.includes('html:not([data-bar="compact"]) .look-studio .ls-seg.ls-seg-locked > button { width: 100%; margin-left: 0; }'), 'locked anatomy buttons keep identical 100% hit rectangles across all frames');
  assert.ok(chrome.includes(':where(.ls-scope[data-ls-glass="1"]) .look-studio'), 'Waves Glass previews across the full isolated modal without clobbering philosophies');
  assert.ok(!chrome.includes('backdrop-filter: blur(10px)'), 'Waves Glass modal never uses backdrop-filter (preserves fixed dropdown containing block and 60+ FPS WebGL)');
  // Bevel & Textmode Studio container overrides sit AFTER base .ls-specimen/.ls-anatomy-grid/.ls-foot so they win cleanly in the cascade.
  const baseFootIdx = chrome.indexOf('.ls-foot {');
  const bevelSpecIdx = chrome.indexOf(':where([data-frame="bevel"]) .look-studio .ls-specimen {');
  assert.ok(baseFootIdx > 0 && bevelSpecIdx > baseFootIdx, 'Bevel/Textmode Studio container rules follow base declarations in cascade order');

  // Shadow DOM menu event/focus handling, tooltip root forwarding, staged vs preview marker, and light DOM modal guards.
  assert.ok(menuTs.includes('event.composedPath().includes(node)'), 'openMenu pointerdown guard uses composedPath across Shadow DOM');
  assert.ok(menuTs.includes('r instanceof ShadowRoot'), 'openMenu resolves activeElement inside ShadowRoot');
  assert.ok(studioTs.includes('attachTipRoot(shadowRoot)'), 'Design Studio forwards Shadow DOM tooltip events via attachTipRoot');
  assert.ok(studioTs.includes("if (e.key === 'Tab' && !openDrop)"), 'Design Studio traps Tab focus inside the open modal');
  assert.ok(studioTs.includes('drag.reset();'), 'Design Studio teardown cleans up active drag listeners');
  assert.ok(studioTs.includes("class: 'seg plain'") && studioTs.includes("class: 'deck deck-market tb-time'"), 'mock toolbar uses production .tb-time underline and .plain latch isolation');
  assert.ok(sheetTs.includes('.look-studio-host'), 'phone Settings sheet yields Escape to open Shadow DOM Design Studio');
  assert.ok(mainTs.includes('.look-studio-host'), 'global keyboard shortcuts yield while Design Studio modal is open');
});

test('Korry N-type transilluminated Key Backlight resolves on dark themes only and meets WCAG >= 4.5:1 across all 17 dark palettes', () => {
  assert.deepEqual(BACKLIGHT_STYLES, ['off', 'amber', 'green', 'cyan', 'theme']);
  // Light themes resolve to 'off' while preserving the stored look.backlight preference.
  for (const tid of THEME_ORDER) {
    const p = PALETTES[tid]!;
    const resolved = resolveLook(p, { ...DEFAULT_LOOK, backlight: 'amber' });
    assert.equal(resolved.backlight, p.dark ? 'amber' : 'off', `${tid}: dark-only backlight gating`);
  }
  // Contrast audit across every built-in dark theme for energized and idle-dimmed backlight legends on matte face & latched faces.
  const darkIds = THEME_ORDER.filter(id => PALETTES[id]!.dark);
  assert.equal(darkIds.length, 17);
  for (const tid of darkIds) {
    const p = PALETTES[tid]!;
    const c = chromeFor(p);
    const matteFace = mixHex(c.face, '#000000', 0.06);
    const latchedFace = mixHex(c.face, p.ui, 0.20);
    const cores: Record<string, string> = {
      amber: '#ffe4ae',
      green: '#b6ffd4',
      cyan: '#bff6ff',
      theme: mixHex(p.ui, '#ffffff', 0.68),
    };
    for (const [mode, core] of Object.entries(cores)) {
      const idle = mixHex(core, c.face, 0.10);
      assert.ok(contrastRatio(core, c.face) >= 4.5, `${tid}/${mode}: energized core on face (${contrastRatio(core, c.face).toFixed(2)})`);
      assert.ok(contrastRatio(core, matteFace) >= 4.5, `${tid}/${mode}: energized core on matte face`);
      assert.ok(contrastRatio(core, latchedFace) >= 4.5, `${tid}/${mode}: energized core on latched face`);
      assert.ok(contrastRatio(idle, matteFace) >= 4.5, `${tid}/${mode}: idle dimmed core on matte face (${contrastRatio(idle, matteFace).toFixed(2)})`);
    }
    if (p.frame === 'textmode') {
      assert.ok(contrastRatio(p.bg, p.text) >= 7.0, `${tid}: inverse-video textmode button.on keeps bg-on-text contrast`);
    }
  }
  const chrome = fs.readFileSync('src/app/chrome.css', 'utf8');
  const studioTs = fs.readFileSync('src/app/look-studio.ts', 'utf8');
  const tipTs = fs.readFileSync('src/app/tip.ts', 'utf8');
  const tourTs = fs.readFileSync('src/app/tour/tour.ts', 'utf8');
  const menuTs = fs.readFileSync('src/app/menu.ts', 'utf8');
  assert.ok(chrome.includes(':root[data-theme="dark"][data-backlight="amber"]'), 'chrome.css defines dark-only amber key backlight');
  assert.ok(chrome.includes('--bl-core: #ffe4ae;') && chrome.includes('--bl-core: #b6ffd4;') && chrome.includes('--bl-core: #bff6ff;'), 'backlight uses Astra-calibrated Korry chromatic cores');
  assert.ok(chrome.includes('.toolbar .deck button:where(:not(:disabled, .help, .split-cfg,'), 'backlight scopes toolbar keys to .deck so .notice buttons are never hijacked');
  assert.ok(chrome.includes('.toolbar .tb-bar :is(.market, .tb-time .seg button, .plus-btn[data-light="on"])'), 'backlight illuminates compact/mobile toolbar keys after Apply');
  assert.ok(chrome.includes('.statusbar .status-controls button:where(:not(:disabled, .offbar-btn[data-state="caution"], .led-btn[data-state="locked"], .led-btn[data-note="error"]))'), 'backlight illuminates status bar instrument keys while excluding caution/locked/error');
  assert.ok(chrome.includes('):is(.on, :active, .ls-sim-active):not(:disabled) {\n  color: var(--bg);\n  text-shadow: none;\n}'), 'textmode inverse-video protection covers both .on and :active/.ls-sim-active above backlight specificity');
  assert.ok(!chrome.includes(':is(button:disabled, .led-btn[data-state="locked"], .led-btn[data-note="error"]) { text-shadow: none; }'), 'backlight preserves dark Bevel disabled button emboss and excludes locked/error directly');
  assert.ok(chrome.includes(':root[data-theme="dark"][data-backlight]:not([data-backlight="off"]) .led-btn::before { text-shadow: none; }'), 'backlight resets text-shadow on 7px badge pills');
  assert.ok(chrome.includes('.ls-anat-wide { grid-column: 1 / -1; }'), 'Key backlight spans full symmetrical width of anatomy console');
  assert.ok(chrome.includes('.ls-anat-val { display: block; flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;'), 'anatomy value readout truncates safely on 390px mobile locales');
  assert.ok(chrome.includes(':root[data-frame="bevel"]:not([data-bar="compact"]) .look-studio .menu:not(.ls-inline-menu) { scrollbar-width: thin; }'), 'open Theme dropdown normalizes Bevel scrollbar width inside locked desktop box');
  assert.ok(chrome.includes(':root:not([data-frame="bevel"]):not([data-bar="compact"]) .look-studio .ls-seg.ls-seg-locked > button + button.on'), 'locked anatomy segments restore 4th-side border on latched buttons without shifting hitboxes');
  assert.ok(studioTs.includes('${snap.look.backlight}'), 'flushPreview cache key includes look.backlight');
  assert.ok(studioTs.includes("class: 'seg plain ls-seg'"), 'anatomy and Waves rails carry .plain so .panel .seg button.on never paints solid --ui under backlit legends');
  assert.ok(tipTs.includes('current.getRootNode() === root) hide()'), 'attachTipRoot detach hides any active tooltip targeting the removed ShadowRoot');
  assert.ok(tourTs.includes('closeLookStudio()'), 'guided tour closes open Design Studio before starting');
  assert.ok(menuTs.includes('else if (!desktopLocked) lockDesktopGeometry();'), 'openMenu restores desktop geometry lock when transitioning back from compact mode');
});

test('Design Studio runtime behavior: null canvas safe teardown, lazy LED sprites, zero customRevision bump, and deterministic backdrop dismissal', () => {
  const pg = new FakePage();
  const teardown = pg.install();
  const scheduled = new Map<number, FrameRequestCallback>();
  let nextRaf = 0;
  let canvasCount = 0;
  let allowCanvasCtx = false;
  const fns = new EventTarget();
  const th = newTheme('daylight', [], s => `${s} demo`, 10, () => 0.4)!;
  registerCustomThemes([th]);
  const initialRevKey = themeKey(th.id);
  const origWindow = globalThis.window;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const origGcs = globalThis.getComputedStyle;
  const origPerf = globalThis.performance;
  const origCreate = document.createElement;
  const proto = FakeElement.prototype as unknown as Record<string, unknown>;
  const origGetRootNode = proto.getRootNode;
  const origGetContext = proto.getContext;

  try {
    const drawing = new Proxy({}, { get: () => () => drawing });
    Object.assign(window, {
      addEventListener: fns.addEventListener.bind(fns),
      removeEventListener: fns.removeEventListener.bind(fns),
      localStorage: { getItem: (k: string) => (k === CUSTOM_THEMES_KEY ? JSON.stringify([th]) : null), setItem: () => {} },
    });
    Object.assign(globalThis, {
      requestAnimationFrame: (fn: FrameRequestCallback) => { scheduled.set(++nextRaf, fn); return nextRaf; },
      cancelAnimationFrame: (id: number) => { scheduled.delete(id); },
      getComputedStyle: () => ({ getPropertyValue: () => '', borderLeftWidth: '1', borderRightWidth: '1' }),
      performance: { now: () => 1000 },
    });
    proto.getRootNode = () => document;
    proto.getContext = () => (allowCanvasCtx ? drawing : null);
    proto.offsetHeight = 22;
    proto.offsetWidth = 80;
    proto.clientWidth = 78;
    document.createElement = ((tag: string) => {
      const n = new FakeElement(tag.toUpperCase());
      if (tag === 'canvas') canvasCount++;
      Object.assign(n.style, { removeProperty: (p: string) => { delete n.style[p]; } });
      return n;
    }) as unknown as typeof document.createElement;

    const anchor = document.createElement('button');
    document.body.append(anchor);
    const state = initialState();
    state.theme = th.id;
    state.themePicked = true;
    state.look = { ...DEFAULT_LOOK };
    const store = new Store(state);
    const calls: string[] = [];
    const open = () => openLookStudio(anchor, store, {
      onApplied: () => calls.push('apply'),
      onEditCustomTheme: () => calls.push('edit'),
      onCustomizeBar: () => calls.push('bar'),
    });

    // 1. Null 2D canvas context never strands an undismissable modal.
    allowCanvasCtx = false;
    open();
    assert.equal(isLookStudioOpen(), true, 'studio opens cleanly even when 2D canvas context is null');
    assert.ok(pg.body.querySelector('.look-studio-host') !== null);
    pg.key('Escape');
    assert.equal(isLookStudioOpen(), false, 'Escape dismisses studio cleanly after null canvas context');
    assert.equal(pg.body.querySelector('.look-studio-host'), null);

    // 2. Opening in default stream mode allocates only 1 canvas (lazy 7-segment sprites), never bumps customRevision on Theme open,
    //    and explicitly labels custom theme editor when dirty.
    allowCanvasCtx = true;
    canvasCount = 0;
    open();
    assert.equal(canvasCount, 1, 'default stream mode allocates 1 FPS canvas, not 57 eager LED sprite canvases');
    const btns = () => pg.body.querySelectorAll('button');
    const themeBtn = btns().find(b => b.classList.contains('theme-btn'))!;
    themeBtn.click();
    assert.equal(themeKey(th.id), initialRevKey, 'opening Theme dropdown does not bump global customRevision');

    // 3. Long-press on backdrop while dropdown is open closes ONLY the dropdown and preserves the staged draft.
    const backdrop = pg.body.querySelector('.look-studio-backdrop')!;
    const pd = new FakeEvent('pointerdown', { bubbles: true });
    (pd as unknown as { composedPath(): unknown[] }).composedPath = () => [backdrop];
    for (const fn of [...(pg.listeners.get('pointerdown') ?? [])]) fn(pd);
    backdrop.click();
    assert.equal(isLookStudioOpen(), true, 'backdrop click after pointerdown with open dropdown keeps studio open');

    // 5 canonical philosophy rows + 14 preset pills + grouped Design dropdown headings all render cleanly.
    const philRows = pg.body.querySelectorAll('.ls-phil-row');
    assert.equal(philRows.length, 5, 'Design Studio renders 5 canonical philosophy rows');
    assert.deepEqual(philRows.map(r => r.dataset.philosophy), [...PHILOSOPHY_IDS]);
    const presetPills = pg.body.querySelectorAll('.ls-pill');
    assert.equal(presetPills.length, 14, 'Design Studio renders all 14 design representatives');
    const frostedBtn = btns().find(b => b.dataset.preset === 'frosted')!;
    frostedBtn.click();
    assert.equal(frostedBtn.getAttribute('aria-pressed'), 'true', 'clicking Frosted Glass stages it');
    assert.equal(philRows.find(r => r.dataset.philosophy === 'glassmorphism')?.dataset.active, '1', 'active philosophy row highlights Glassmorphism');
    const designDropBtn = btns().find(b => b.classList.contains('ls-drop-btn') && !b.classList.contains('theme-btn'))!;
    designDropBtn.click();
    const dropMenu = pg.body.querySelectorAll('.menu').find(m => !m.classList.contains('ls-inline-menu')) ?? null;
    assert.ok(dropMenu !== null, 'Design dropdown opens inside studio');
    const dropHeadings = dropMenu!.querySelectorAll('.menu-heading');
    const dropItems = dropMenu!.querySelectorAll('.menu-item');
    assert.equal(dropHeadings.length, 5, 'Design dropdown has 5 canonical philosophy headings');
    assert.equal(dropItems.length, 14, 'Design dropdown lists all 14 design representatives');
    // Hover-preview controls in Design Studio carry no floating data-tip pop-ups (descriptions route cleanly through inline .ls-design-desc).
    for (const pill of presetPills) assert.equal(pill.dataset.tip, undefined, `preset pill ${pill.dataset.preset} carries no floating tip`);
    for (const pName of pg.body.querySelectorAll('.ls-phil-name')) assert.equal(pName.dataset.tip, undefined, 'philosophy label carries no floating tip');
    for (const h of dropHeadings) assert.equal(h.dataset.tip, undefined, 'Design dropdown heading carries no floating tip');
    for (const item of dropItems) assert.equal(item.dataset.tip, undefined, 'Design dropdown row carries no floating tip');
    pg.key('Escape'); // closes Design dropdown first while keeping studio open
    assert.equal(isLookStudioOpen(), true, 'first Escape closes Design dropdown without closing studio');
    assert.equal(pg.body.querySelectorAll('.menu').find(m => !m.classList.contains('ls-inline-menu')), undefined, 'Design dropdown dismissed cleanly on Escape');

    // Stage a design change -> customBtn labels explicit Apply prefix before committing, and aria-pressed reflects staged choice.
    const avionicsBtn = btns().find(b => b.dataset.preset === 'avionics')!;
    const machinedBtn = btns().find(b => b.dataset.preset === 'machined')!;
    machinedBtn.click();
    assert.equal(machinedBtn.getAttribute('aria-pressed'), 'true', 'machined preset has aria-pressed=true');
    assert.equal(avionicsBtn.getAttribute('aria-pressed'), 'false', 'unstaged preset has aria-pressed=false');
    avionicsBtn.click();
    assert.equal(avionicsBtn.getAttribute('aria-pressed'), 'true', 'clicked preset updates aria-pressed=true');
    assert.equal(machinedBtn.getAttribute('aria-pressed'), 'false', 'previous preset updates aria-pressed=false');
    const customBtn = btns().find(b => b.classList.contains('ls-tool-btn') && !b.classList.contains('ls-bar-btn'))!;
    assert.ok(customBtn.textContent.includes('Apply'), `dirty customBtn warns about commit: ${customBtn.textContent}`);

    // Every anatomy rail (including LED glow, Waves and Key backlight) carries .plain so panel .seg button.on accent fill never clashes with backlight,
    // and no anatomy option button carries a floating data-tip over neighboring rows.
    const segs = pg.body.querySelectorAll('.ls-seg');
    assert.equal(segs.length, 8, '8 symmetrical anatomy rails rendered (LED, LED glow, Focus, Finish, Cap, FPS, Waves, Key backlight)');
    for (const seg of segs) {
      assert.ok(seg.classList.contains('plain'), 'every anatomy rail carries .plain');
      for (const b of seg.querySelectorAll('button')) assert.equal(b.dataset.tip, undefined, 'anatomy option button carries no floating tip');
    }

    // Hovering a philosophy label routes its description cleanly into inline .ls-design-desc and restores on leave,
    // and moving directly to the already-active preset pill or opening the Design dropdown also clears hoverDesc immediately.
    const descEl = pg.body.querySelector('.ls-design-desc')!;
    const prevDesc = descEl.textContent;
    const firstPhil = pg.body.querySelector('.ls-phil-name') as unknown as { onpointerenter?: (e: { pointerType: string }) => void; onpointerleave?: () => void };
    firstPhil.onpointerenter?.({ pointerType: 'mouse' });
    assert.ok(descEl.textContent.includes('Skeuomorphism —'), 'hovering philosophy label updates inline .ls-design-desc');
    firstPhil.onpointerleave?.();
    assert.equal(descEl.textContent, prevDesc, 'leaving philosophy label restores active design description');
    firstPhil.onpointerenter?.({ pointerType: 'mouse' });
    assert.ok(descEl.textContent.includes('Skeuomorphism —'));
    const activePill = presetPills.find(p => p.classList.contains('on')) as unknown as { onpointerenter?: (e: { pointerType: string }) => void };
    activePill.onpointerenter?.({ pointerType: 'mouse' });
    assert.equal(descEl.textContent, prevDesc, 'moving onto already-active preset pill immediately restores active design description');
    const wavesBtns = segs[6]!.querySelectorAll('button');
    (wavesBtns[1] as unknown as { onpointerenter?: (e: { pointerType: string }) => void }).onpointerenter?.({ pointerType: 'mouse' });
    assert.ok(descEl.textContent.includes('Waves:'), 'hovering Waves option routes explanation into inline .ls-design-desc');
    designDropBtn.click();
    assert.equal(descEl.textContent, prevDesc, 'opening Design dropdown clears stale Waves hoverDesc immediately');
    pg.key('Escape');

    // LED STYLE rail renders miniature aria-hidden LED specimens inside the 5 concrete options while keeping Auto clean and preserving textContent.
    const ledSeg = pg.body.querySelector('.ls-led-seg')!;
    assert.ok(ledSeg !== null, 'LED style segmented rail carries .ls-led-seg');
    const ledBtns = ledSeg.querySelectorAll('button');
    assert.equal(ledBtns.length, 6, 'LED style rail has 6 options (Auto + 5 LED styles)');
    assert.equal(ledBtns[0]!.querySelector('.ls-led-ico'), null, 'Auto button stays clean without a duplicate LED icon');
    assert.equal(ledBtns[0]!.textContent, 'Auto');
    for (const [idx, kind, label] of [[1, 'jewel', 'Jewel'], [2, 'pill', 'Pill'], [3, 'square', 'Square'], [4, 'signal', 'Signal'], [5, 'badge', 'Badge']] as const) {
      const btn = ledBtns[idx]!;
      assert.ok(btn.classList.contains('ls-led-opt'), `${kind} button carries .ls-led-opt`);
      assert.equal(btn.dataset.ledSample, kind, `${kind} button tagged with data-led-sample`);
      assert.equal(btn.textContent, label, `${kind} button preserves clean label textContent`);
      const ico = btn.querySelector('.ls-led-ico');
      assert.ok(ico !== null && ico.dataset.ledSample === kind, `${kind} button renders miniature .ls-led-ico specimen`);
      assert.equal(ico!.getAttribute('aria-hidden'), 'true', `${kind} LED icon is decorative aria-hidden`);
    }

    // Shift+Tab from the dialog root itself (compact initial focus) wraps cleanly to the last focusable button (Apply).
    const dialogRoot = pg.body.querySelector('.look-studio')!;
    const origOffsetParent = proto.offsetParent;
    proto.offsetParent = pg.body;
    try {
      dialogRoot.focus();
      pg.key('Tab', true);
      const applyBtn = btns().find(b => b.classList.contains('ls-apply-btn'))!;
      assert.equal(document.activeElement, applyBtn, 'Shift+Tab from dialog root wraps to Apply instead of escaping');
    } finally {
      if (origOffsetParent === undefined) delete proto.offsetParent; else proto.offsetParent = origOffsetParent;
    }

    // Cancel discards staged changes without mutating live store.
    closeLookStudio();
    assert.equal(store.state.look.design, 'machined', 'Cancel leaves live store untouched');
    assert.deepEqual(calls, []);
  } finally {
    closeLookStudio();
    document.createElement = origCreate;
    if (origGetRootNode === undefined) delete proto.getRootNode; else proto.getRootNode = origGetRootNode;
    if (origGetContext === undefined) delete proto.getContext; else proto.getContext = origGetContext;
    delete proto.offsetHeight; delete proto.offsetWidth; delete proto.clientWidth;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    globalThis.getComputedStyle = origGcs;
    globalThis.performance = origPerf;
    globalThis.window = origWindow;
    teardown();
  }
});

test('5 canonical design philosophies (Material, Neumorphism, Glassmorphism, Skeuomorphism, Flat) pass 26-theme WCAG contrast and 1-2+ layer deep CSS coverage', () => {
  const chrome = fs.readFileSync('src/app/chrome.css', 'utf8');
  const studioTs = fs.readFileSync('src/app/look-studio.ts', 'utf8');

  // Exhaustive contrast audit across all 26 built-in themes for Material, Neumorphism, and Glassmorphism resting & latched surfaces.
  for (const tid of THEME_ORDER) {
    const p = PALETTES[tid]!;
    const c = chromeFor(p);
    // Material Paper & Surface tonal container latched face: mix(panel, ui, 0.18)
    assert.ok(contrastRatio(p.text, mixHex(p.panel, p.ui, 0.18)) >= 4.5, `${tid}: Material text on tonal latched surface`);
    // Neumorphism matte substrate & concave latched surface: light mix(line, face, 0.64), dark mix(panel, face, 0.78)
    const neuBg = p.dark ? mixHex(p.panel, c.face, 0.78) : mixHex(p.line, c.face, 0.64);
    assert.ok(contrastRatio(p.text, neuBg) >= 4.5, `${tid}: Neumorphism text on matte substrate (${contrastRatio(p.text, neuBg).toFixed(2)})`);
    assert.ok(contrastRatio(p.text, mixHex(neuBg, p.ui, 0.14)) >= 4.5, `${tid}: Neumorphism text on concave latched key`);
    // Glassmorphism worst-case composite over page bg (72% panel + 28% bg) & latched overlay (24% ui)
    const glBase = mixHex(p.bg, p.panel, 0.72);
    assert.ok(contrastRatio(p.text, glBase) >= 4.5, `${tid}: Glassmorphism text on frosted composite surface`);
    assert.ok(contrastRatio(p.text, mixHex(glBase, p.ui, 0.24)) >= 4.5, `${tid}: Glassmorphism text on frosted latched key`);
  }

  // All 3 newly introduced philosophies & their 6 representatives are wired in chrome.css with deep 1-2+ layer coverage.
  for (const token of [
    'data-philosophy="material"', 'data-design="matcard"',
    'data-philosophy="neumorphism"', 'data-design="neupress"',
    'data-philosophy="glassmorphism"', 'data-design="acrylic"',
    'data-finish="flat"][data-finish-custom="1"]',
    'data-finish="machined"][data-finish-custom="1"]',
    '.ls-phil-row', '.ls-phil-keys',
    '.ls-pill[data-preset="material"]::before', '.ls-pill[data-preset="matcard"]::before',
    '.ls-pill[data-preset="neumorph"]::before', '.ls-pill[data-preset="neupress"]::before',
    '.ls-pill[data-preset="frosted"]::before', '.ls-pill[data-preset="acrylic"]::before',
    ':root[data-philosophy="glassmorphism"]:not([data-frame="bevel"]) .look-studio::before',
  ]) {
    assert.ok(chrome.includes(token), `chrome.css defines ${token}`);
  }

  // Deep-layer UI surfaces styled across all 5 philosophies (panels, popovers, dialogs, switches, range sliders, inputs, bar-editor, map tools).
  for (const deepSelector of ['.lv-pop', 'dialog.coins', 'dialog.guide', '.bar-editor', '.replay-bar', '.draw-rail', 'input[type="range"]::-webkit-slider-thumb', 'input[type="range"]::-moz-range-thumb', '.lv-sw']) {
    const count = chrome.split(deepSelector).length - 1;
    assert.ok(count >= 4, `deep selector ${deepSelector} is styled across philosophies (${count} occurrences)`);
  }

  // Glassmorphism never puts backdrop-filter directly on .look-studio (uses ::before so openMenu fixed dropdowns stay anchored to viewport).
  const glassStudioIdx = chrome.indexOf(':where([data-philosophy="glassmorphism"]:not([data-frame="bevel"])) .look-studio {');
  const glassStudioEnd = chrome.indexOf('}', glassStudioIdx);
  assert.ok(glassStudioIdx > 0 && !chrome.slice(glassStudioIdx, glassStudioEnd).includes('backdrop-filter'), 'Glassmorphism keeps backdrop-filter off .look-studio itself');

  // Design Studio renders the 5-row Philosophy Matrix and grouped Design dropdown headings (without redundant floating tips).
  assert.ok(studioTs.includes('for (const phil of PHILOSOPHIES)'), 'Design Studio renders all 5 canonical philosophy rows');
  assert.ok(studioTs.includes("items.push({ id: `phil-${phil.id}`, label: phil.label(), heading: true });"), 'Design dropdown groups presets under the 5 canonical philosophy headings without floating tips');
  assert.ok(studioTs.includes('--md-dp1: initial;') && studioTs.includes('--neu-bg: initial;') && studioTs.includes('--gl-blur: initial;'), 'Shadow DOM :host severs inherited Material/Neumorphism/Glassmorphism tokens');
});

test('deep-layer CSS cascade invariants: Glassmorphism tooltip contrast, Waves harmony, close/replay/compact specificity, late CSS overrides, Bevel .lv-sw/.lv-box, and zero-jitter dropdowns', () => {
  const chrome = fs.readFileSync('src/app/chrome.css', 'utf8');

  // 1. Glassmorphism frosted .tip / .toast / .shot-toast / .map-said must explicitly set color: var(--text) (never inherit invisible 1:1 var(--bg) or #f2f4f7).
  const glFloatIdx = chrome.indexOf(':where([data-philosophy="glassmorphism"]:not([data-frame="bevel"])) :is(.panel:not(.look-studio), .lv-pop, .menu,');
  const glFloatEnd = chrome.indexOf('}', glFloatIdx);
  assert.ok(glFloatIdx > 0, 'Glassmorphism floating surface rule present');
  const glFloatBlock = chrome.slice(glFloatIdx, glFloatEnd);
  assert.ok(glFloatBlock.includes('.tip') && glFloatBlock.includes('.toast') && glFloatBlock.includes('.shot-toast') && glFloatBlock.includes('.map-said'), 'Glassmorphism styles .tip, .toast, .shot-toast, and .map-said');
  assert.ok(glFloatBlock.includes('color: var(--text);'), 'Glassmorphism floating rule sets explicit high-contrast color: var(--text)');

  // 2. Waves (data-material="glass" & .ls-scope[data-ls-glass="1"]) harmonizes with Glassmorphism & Neumorphism without clobbering .look-studio or stacking double blur.
  assert.ok(chrome.includes('html[data-material="glass"][data-philosophy="glassmorphism"]:not([data-frame="bevel"]) :is(.panel:not(.look-studio), .menu):not(.glass-over)'), 'Waves + Glassmorphism avoids stacking backdrop-filter over transparent WebGL glass panels');
  assert.ok(chrome.includes('html[data-material="glass"][data-philosophy="glassmorphism"]:not([data-frame="bevel"]) .look-studio'), 'Waves + Glassmorphism keeps .look-studio transparent over ::before frost');
  assert.ok(chrome.includes('.ls-scope[data-ls-glass="1"][data-philosophy="glassmorphism"]:not([data-frame="bevel"]) .look-studio'), 'Design Studio Waves Glass preview keeps Glassmorphism ::before frost visible');
  assert.ok(chrome.includes('html[data-material="glass"][data-philosophy="neumorphism"]:not([data-frame="bevel"]) :is(.look-studio, .look-studio .menu, .look-studio .ls-inline-panel)'), 'Waves + Neumorphism preserves --neu-bg inside Design Studio');

  // 3. Close buttons match base (0,3,0) specificity via .panel .srow .x across Material Paper, Neumorphism, Glassmorphism, and Precision.
  assert.ok(chrome.includes(':where([data-design="material"]:not([data-frame="bevel"])) :is(.panel-x, .guide-x, .notice-close, .panel .srow .x, .sheet-x, button.help)'), 'Material Paper round close keys beat base (0,3,0)');
  assert.ok(chrome.includes(':where([data-philosophy="neumorphism"]:not([data-frame="bevel"])) :is(.panel-x, .guide-x, .notice-close, .panel .srow .x, .sheet-x, .pane-more,'), 'Neumorphism close & pane keys beat base (0,3,0)');
  assert.ok(chrome.includes(':where([data-philosophy="glassmorphism"]:not([data-frame="bevel"])) :is(.panel-x, .guide-x, .notice-close, .panel .srow .x, .sheet-x, .pane-more,'), 'Glassmorphism close & pane keys beat base (0,3,0)');

  // 4. Replay bar rules use full .pane.heat .replay-bar (0,3,0) specificity across all philosophies (matching styles.css:1907).
  assert.ok((chrome.split('.pane.heat .replay-bar').length - 1) >= 8, 'all philosophies match .pane.heat .replay-bar (0,3,0) specificity');

  // 5. Compact bottom-sheet rules attach html[data-bar="compact"] to the root (never nested inside :where([data-philosophy=...])!) and exclude .look-studio & .ls-inline-panel.
  assert.ok(!chrome.includes(':is(.sheet, .lv-sheet, html[data-bar="compact"]'), 'no invalid descendant html[data-bar="compact"] inside root :where()');
  for (const phil of ['material', 'neumorphism', 'glassmorphism']) {
    assert.ok(chrome.includes(`html[data-bar="compact"]:where([data-philosophy="${phil}"]:not([data-frame="bevel"])) :is(.panel:not(.look-studio, .ls-inline-panel), .menu:not(.ls-inline-menu))`), `${phil} compact bottom sheets beat mobile.css (0,2,1)`);
  }

  // 6. Bevel styles .lv-sw and .lv-box inside Liq levels popovers/panels as Win95 sunken checkboxes, and late CSS surfaces (.pos-inspector, .data-panel, .lb-steps th.lb-st) are covered.
  assert.ok(chrome.includes(':root[data-frame="bevel"] .lv-sw {') && chrome.includes(':root[data-frame="bevel"] .lv-box {'), 'Bevel turns Liq levels .lv-sw and .lv-box into Win95 sunken checkboxes');
  assert.ok((chrome.split('.pos-inspector').length - 1) >= 8, '.pos-inspector styled across all 5 philosophies above late-imported positions.css');
  assert.ok(chrome.includes(':root[data-philosophy="neumorphism"]:not([data-frame="bevel"]) .lb-steps th.lb-st'), 'Neumorphism overrides opaque --panel sticky header in late-imported liq-band.css');
  assert.ok(chrome.includes(':root[data-philosophy="glassmorphism"]:not([data-frame="bevel"]) .lb-steps th.lb-st'), 'Glassmorphism overrides opaque --panel sticky header in late-imported liq-band.css');
  assert.ok(chrome.includes('.keylevel-grid:not(.anchor-grid) label') && !chrome.includes('.anchor-grid label) > input[type="checkbox"]'), 'custom philosophy checkboxes preserve per-line accentColor on .anchor-grid');

  // 7. Amber Phosphor keycap refinement is scoped away from Material/Neumorphism/Glassmorphism/Flat; Design Studio dropdowns pin 2px padding & 132px philosophy column.
  assert.ok(chrome.includes(':where([data-theme-id="amber"]:is([data-design="machined"], [data-design="neows"], [data-design="baseline"]):not([data-frame="bevel"]))'), 'Amber Phosphor machined bevel does not clobber Material/Neumorphism/Glassmorphism/Flat');
  assert.ok(chrome.includes(':where(html:not([data-bar="compact"])) .look-studio .menu:not(.ls-inline-menu) { padding: 2px; }'), 'desktop Design Studio open dropdowns pin 2px padding for zero-drift philosophy hover');
  assert.ok(chrome.includes('grid-template-columns: 132px minmax(0, 1fr);'), 'Philosophy Matrix label column accommodates verbose locales without ellipsis');
});

test('Sounds & Waves LED flicker, compact select alignment, statusbar clearance, light Glass .tip, Neumorphism input focus, and Bevel .lv-pop padding invariants', () => {
  const chrome = fs.readFileSync('src/app/chrome.css', 'utf8');
  const styles = fs.readFileSync('src/app/styles.css', 'utf8');
  const mobile = fs.readFileSync('src/app/mobile.css', 'utf8');
  const uiTs = fs.readFileSync('src/app/ui.ts', 'utf8');
  const mainTs = fs.readFileSync('src/app/main.ts', 'utf8');
  const toolbarTs = fs.readFileSync('src/app/toolbar.ts', 'utf8');

  // 1. Bevel .sound-btn.flash and .glass-btn.flash NEVER swap the green phosphor LED into a white checkmark on navy; both flicker brighter instead,
  //    beat classic95 compact `.led-btn[data-state="on"]::before` (0,4,1) with (0,5,1), hold end-frame via `forwards`, and re-trigger via companion keyframes.
  const bevelFlashIdx = chrome.indexOf(':root[data-frame="bevel"] .sound-btn.flash::before');
  const bevelFlashEnd = chrome.indexOf('}', bevelFlashIdx);
  assert.ok(bevelFlashIdx > 0, 'Bevel flash rule present');
  const bevelFlashBlock = chrome.slice(bevelFlashIdx, bevelFlashEnd);
  assert.ok(bevelFlashBlock.includes(':root[data-frame="bevel"] .led-btn.sound-btn.flash::before'), 'Bevel flash includes (0,5,1) selector to beat classic95 compact box-shadow: none');
  assert.ok(bevelFlashBlock.includes(':root[data-frame="bevel"] .glass-btn.flash::before') && bevelFlashBlock.includes(':root[data-frame="bevel"] .led-btn.glass-btn.flash::before'), 'Bevel flash covers Waves LED (.glass-btn.flash)');
  assert.ok(!bevelFlashBlock.includes('bv-check-white') && !bevelFlashBlock.includes('var(--bar)'), 'Bevel flash never swaps LED into white checkmark on navy');
  assert.ok(bevelFlashBlock.includes('led-flicker 340ms ease-out forwards'), 'Bevel flash animates LED brightness flicker with forwards fill');

  const squareFlashIdx = chrome.indexOf(':root[data-frame="bevel"][data-led="square"]:not([data-bar="compact"]) .led-btn.sound-btn.flash::before');
  const squareFlashEnd = chrome.indexOf('}', squareFlashIdx);
  assert.ok(squareFlashIdx > 0, 'Bevel square LED anatomy flash rule present');
  const squareFlashBlock = chrome.slice(squareFlashIdx, squareFlashEnd);
  assert.ok(squareFlashBlock.includes('.led-btn.glass-btn.flash::before'), 'Bevel square LED anatomy flash covers Waves LED');
  assert.ok(!squareFlashBlock.includes('bv-check-white') && !squareFlashBlock.includes('var(--bar)'), 'Bevel square LED anatomy flash never swaps LED into white checkmark');
  assert.ok(squareFlashBlock.includes('led-flicker 340ms ease-out forwards'), 'Bevel square LED anatomy flash holds end-frame cleanly');
  assert.ok(styles.includes('@keyframes led-flicker') && styles.includes('@keyframes led-flicker-alt') && styles.includes('.glass-btn.flash::before'), 'styles.css defines paired led-flicker/led-flicker-alt keyframes and .glass-btn.flash');
  assert.ok(styles.includes(':root[data-theme="light"] { --flash-bright: 0.28; --flash-sat: 0.34; }'), 'light themes calibrate LED flash brightness to avoid pastel washout');
  assert.ok(chrome.includes('animation-name: led-flicker-alt;'), 'chrome.css supports zero-reflow companion keyframe restart');
  assert.ok(mobile.includes('.waves-btn[data-state="on"].flash .waves-ico') && mobile.includes('.waves-btn[data-state="on"].flash[data-flash="b"] .waves-ico'), 'mobile compact Waves button flickers and re-triggers cleanly on live waves');
  assert.ok(mainTs.includes('glass.onWave = strength => toolbar.flashWaves(strength);'), 'main.ts wires UiGlass.onWave to Toolbar.flashWaves');
  assert.ok(toolbarTs.includes('flashWaves(strength = 1): void') && toolbarTs.includes('dataset.flash ='), 'Toolbar exposes flashWaves and toggles data-flash phase for back-to-back alerts/waves');

  // 2. Compact/mobile <select>, .size-menu, and Bevel <select> suppress native dropdown arrows cleanly, anchor stacked .pin-field chevron to explicit row 2, and preserve 40px touch height.
  assert.ok(mobile.includes('html[data-bar="compact"]:not([data-frame="bevel"]) .panel .field > select { -webkit-appearance: none; -moz-appearance: none; appearance: none; background-image: none; padding-right: 44px; }'), 'compact panel select strips native arrow cleanly');
  assert.ok(mobile.includes('html[data-bar="compact"]:not([data-frame="bevel"]) .panel .field > select::picker-icon { display: none; }'), 'compact panel select suppresses Chromium ::picker-icon');
  assert.ok(mobile.includes('html[data-bar="compact"]:not([data-frame="bevel"]) .panel .size-ctl .size-menu::picker-icon { display: none; }'), 'compact size-menu suppresses Chromium ::picker-icon');
  assert.ok(styles.includes(':root:not([data-frame="bevel"]) .size-ctl .size-menu::picker-icon { display: none; }'), 'desktop size-menu suppresses Chromium ::picker-icon');
  assert.ok(chrome.includes(':where([data-frame="bevel"]) select::picker-icon { display: none; }'), 'Bevel select suppresses Chromium ::picker-icon');
  assert.ok(mobile.includes('html[data-bar="compact"]:not([data-frame="bevel"]) .panel .field.pin-field:has(> select) { grid-template-rows: auto auto; }'), 'stacked .pin-field declares explicit grid rows for chevron containing block');
  assert.ok(mobile.includes('html[data-bar="compact"]:not([data-frame="bevel"]) .panel .field.pin-field:has(> select)::after { grid-area: 2 / 1 / 3 / 2; right: 13px; }'), 'stacked .pin-field select chevron aligns inside row 2');
  assert.ok(mobile.includes('html[data-bar="compact"]:not([data-frame="bevel"]) .panel .field:not(.pin-field):has(> select) { grid-template-rows: auto; }'), 'side-by-side .field declares explicit grid row for chevron containing block');
  assert.ok(mobile.includes('html[data-bar="compact"]:not([data-frame="bevel"]) .panel .field:not(.pin-field):has(> select)::after { grid-area: 1 / 2 / 2 / 3; right: 13px; }'), 'side-by-side .field select chevron aligns inside column 2');
  assert.ok(styles.includes(':root:not([data-frame="bevel"]):not([data-bar="compact"]) .panel :is(select, input[type="text"], input[type="number"], .size-value) { height: 26px; min-height: 26px; }'), 'desktop 26px panel select height does not crush compact mobile 40px touch selects');

  // 3. Floating .panel clamps above visible .statusbar via floatingView.
  assert.ok(uiTs.includes("document.querySelector<HTMLElement>('.statusbar:not(.status-measure)')") && uiTs.includes('floatingView(win,'), 'ui.ts clamps floating panels cleanly above visible desktop .statusbar');

  // 4. Light Glassmorphism .tip opacity (must use :root[...] (0,5,0) to beat :is(..., .panel .srow.dragging) (0,3,0)!), Neumorphism soft rounded input focus, and Bevel .lv-pop breathing room.
  const glassTipIdx = chrome.indexOf(':root[data-philosophy="glassmorphism"][data-theme="light"]:not([data-frame="bevel"]) .tip');
  const glassBaseIdx = chrome.indexOf(':where([data-philosophy="glassmorphism"]:not([data-frame="bevel"])) :is(.panel:not(.look-studio),');
  assert.ok(glassTipIdx > glassBaseIdx && glassBaseIdx > 0, 'light Glassmorphism .tip uses :root[...] specificity (0,5,0) after base glass rule (0,3,0)');
  assert.ok(chrome.slice(glassTipIdx, chrome.indexOf('}', glassTipIdx)).includes('var(--panel) 89%, transparent'), 'light Glassmorphism .tip raises backdrop opacity to ~89%');
  const neuFocusIdx = chrome.indexOf(':root[data-philosophy="neumorphism"]:not([data-frame="bevel"]) :is(input[type="number"], input[type="text"], input[type="search"]');
  assert.ok(neuFocusIdx > 0 && chrome.slice(neuFocusIdx, chrome.indexOf('}', neuFocusIdx)).includes('outline: none;'), 'Neumorphism softens focused search/text/number/time inputs with rounded shadow ring');
  assert.ok(chrome.includes(':where([data-frame="bevel"]) .lv-pop-body { padding: 10px 12px 16px; }') && chrome.includes(':where([data-frame="bevel"]) .lv-views { gap: 6px; }'), 'Bevel .lv-pop adds bottom padding and compare-group button spacing');
});

test('inline LED STYLE specimens, distinct Flat vs Machined finishes, and Astra Cockpit Theory illumination upgrades satisfy WCAG >= 4.5:1 across all 26 palettes', () => {
  const chrome = fs.readFileSync('src/app/chrome.css', 'utf8');
  const studioTs = fs.readFileSync('src/app/look-studio.ts', 'utf8');

  // 1. Inline LED STYLE specimens in chrome.css & look-studio.ts (and Precision/Avionics zero-glow rule matches (0,3,0) specificity).
  for (const kind of ['jewel', 'pill', 'square', 'signal', 'badge'] as const) {
    assert.ok(chrome.includes(`.look-studio .ls-led-ico[data-led-sample="${kind}"]`), `chrome.css defines inline ${kind} LED specimen`);
  }
  const jewelIcoIdx = chrome.indexOf('.look-studio .ls-led-ico[data-led-sample="jewel"]');
  const squareIcoIdx = chrome.indexOf('.look-studio .ls-led-ico[data-led-sample="square"]');
  const flatNoGlowIdx = chrome.indexOf(':root[data-led-glow="off"] .look-studio .ls-led-ico[data-led-sample]');
  assert.ok(flatNoGlowIdx > squareIcoIdx && squareIcoIdx > jewelIcoIdx && jewelIcoIdx > 0, 'LED glow-off specimen rule sits after jewel/pill/square/signal/badge');
  assert.ok(chrome.slice(squareIcoIdx, chrome.indexOf('}', squareIcoIdx)).includes('0 0 3px'), 'inline square LED specimen includes matching phosphor glow when enabled');
  assert.ok(chrome.includes(':root[data-led="square"]:not([data-frame="bevel"]):not([data-bar="compact"]) .led-btn[data-state="on"]::before') && chrome.includes('0 0 4px color-mix(in srgb, var(--bid) 38%, transparent)'), 'non-bevel square LED has phosphor outer glow matching other LED styles');
  assert.ok(chrome.includes(':root[data-frame="bevel"][data-led="square"][data-led-glow="on"]'), 'bevel square LED supports explicit LED glow On');
  assert.equal(resolveLook(PALETTES.dark!, { ...DEFAULT_LOOK, design: 'vellum' }).ledGlow, 'off', 'Vellum Drafting defaults LED glow to off');
  assert.equal(resolveLook(PALETTES.dark!, { ...DEFAULT_LOOK, design: 'vellum', ledGlow: 'on' }).ledGlow, 'on', 'explicit ledGlow=on enables LED glow on Flat designs');
  assert.equal(resolveLook(PALETTES.dark!, { ...DEFAULT_LOOK, design: 'retro95', ledGlow: 'off' }).ledGlow, 'off', 'explicit ledGlow=off extinguishes LED glow on Retro 95');
  assert.ok(chrome.includes(':root[data-frame="bevel"] :is(.sound-btn, .notify-btn, .led-btn)[data-state="locked"]::before'), 'Bevel locked LED rule matches .led-btn specimen');
  assert.ok(chrome.includes(':where([data-design="acrylic"]:not([data-frame="bevel"])) :is(.panel, .sheet) .switch i'), 'Smoked Acrylic switch/slider geometry mirrored in chrome.css for Design Studio specimen');
  assert.ok(chrome.includes(':root[data-design="neupress"]') && chrome.slice(chrome.indexOf(':root[data-design="neupress"]'), chrome.indexOf('}', chrome.indexOf(':root[data-design="neupress"]'))).includes('--neu-float:'), 'Tactile Ceramic defines tight chamfered --neu-float');
  assert.ok(chrome.includes(':root[data-focus="ring"] :is(input, a):focus-visible'), 'data-focus styles extend to inputs and links');
  assert.ok(chrome.includes('.toolbar .deck select:where(:not(:disabled))'), 'data-backlight illuminates inline toolbar select controls');
  assert.ok(studioTs.includes('${snap.look.ledGlow}'), 'flushPreview cache key includes look.ledGlow');
  assert.ok(chrome.includes(':root[data-theme="light"] .look-studio .ls-led-ico[data-led-sample="badge"]'), 'inline Badge specimen calibrates light-theme contrast');
  assert.ok(chrome.includes(':where([data-frame="textmode"]) .look-studio .ls-seg > button.on .ls-led-ico'), 'inline LED specimens stay legible on Textmode inverse latched keys');
  assert.ok(chrome.includes(':root[data-theme="dark"][data-backlight]:not([data-backlight="off"]) .look-studio .ls-led-ico'), 'inline LED specimens suppress backlight text-shadow bleed');
  assert.ok(studioTs.includes("ledGroup.seg.classList.add('ls-led-seg');"), 'look-studio tags LED segmented rail');

  // 2. Button finish: Flat vs Machined are unmistakably distinct with disciplined (0,4,0) specificity so :active (0,4,1),
  //    Focus Brackets (0,4,1)/(0,5,0), Design Studio [data-staged="1"] (0,4,1), and .open perimeter halos all win cleanly.
  const flatFinishIdx = chrome.indexOf(':root[data-finish="flat"][data-finish-custom="1"]:not([data-frame="bevel"]) :where(');
  const machDarkIdx = chrome.indexOf(':root[data-finish="machined"]:where([data-finish="machined"][data-finish-custom="1"], [data-design="machined"], [data-design="neows"])[data-theme="dark"]:not([data-frame="bevel"]) :where(');
  const machLightIdx = chrome.indexOf(':root[data-finish="machined"]:where([data-finish="machined"][data-finish-custom="1"], [data-design="machined"], [data-design="neows"])[data-theme="light"]:not([data-frame="bevel"]) :where(');
  const machActiveIdx = chrome.indexOf(':root[data-finish="machined"]:where([data-finish="machined"][data-finish-custom="1"], [data-design="machined"], [data-design="neows"]):not([data-frame="bevel"]) button:active:where(');
  const bracketsIdx = chrome.indexOf(':root[data-focus="brackets"][data-finish] :is(button, select, summary):focus-visible');
  assert.ok(flatFinishIdx > 0 && machDarkIdx > flatFinishIdx && machLightIdx > machDarkIdx && machActiveIdx > machLightIdx, 'Flat, Machined dark/light (0,4,0), and Machined :active (0,4,1) are ordered with clean specificity');
  assert.ok(bracketsIdx > machActiveIdx, 'Focus Brackets (0,4,1)/(0,5,0) sits after Flat/Machined finishes so corner brackets are never wiped out');
  const flatFinishBlock = chrome.slice(flatFinishIdx, chrome.indexOf('}', flatFinishIdx));
  assert.ok(flatFinishBlock.includes('background-image: none;') && flatFinishBlock.includes('box-shadow: none;'), 'Flat finish strips both gradients and shadows to pure 2D matte');
  assert.ok(flatFinishBlock.includes('.split > .split-cfg:not(:hover, .open)'), 'Flat finish also flattens split settings end-cap');
  assert.ok(flatFinishBlock.includes(':not(.on, .open,'), 'Flat finish preserves .open perimeter collars');
  const machDarkBlock = chrome.slice(machDarkIdx, chrome.indexOf('}', machDarkIdx));
  const machLightBlock = chrome.slice(machLightIdx, chrome.indexOf('}', machLightIdx));
  assert.ok(machDarkBlock.includes(':not(.on, .open,') && machLightBlock.includes(':not(.on, .open,'), 'Machined dark/light finish excludes .open so Neo-Workstation & Smoked Acrylic open collars survive');
  assert.ok(machDarkBlock.includes('background-image: linear-gradient(180deg,') && machDarkBlock.includes('inset 0 1px 0') && machDarkBlock.includes('inset 0 -1.5px 0'), 'Dark Machined finish applies CNC crown gradient + specular top + milled undercut');
  assert.ok(machLightBlock.includes('background-image: linear-gradient(180deg,') && machLightBlock.includes('inset 0 1px 0 #ffffff'), 'Light Machined finish uses crisp white specular catchlight (never inverted dark --text)');

  // 3. Astra Cockpit Theory illumination refinements: Machined eyebrow floodlight, Smoked Acrylic edge-lit deck, Neo/Acrylic open perimeter,
  //    Avionics dead-front Badge, crisp non-glossy >= 5.0:1 / >= 6.4:1 Badge annunciators, disciplined Korry backlight, and Textmode .ls-sim-active fix.
  assert.ok(chrome.includes(':where([data-design="machined"][data-frame="editor"][data-theme="dark"][data-finish="machined"]:not([data-material="glass"], [data-ls-glass="1"])) .toolbar .deck'), 'Machined Cockpit applies dark eyebrow floodlight deck wash');
  assert.ok(chrome.includes(':where([data-design="acrylic"]:not([data-material="glass"], [data-frame="bevel"])) .toolbar .deck'), 'Smoked Acrylic applies edge-lit light-plate inset side catchlights');
  assert.ok(chrome.includes(':where([data-design="neows"]:not([data-frame="bevel"])) button.open:where(:not(.on))'), 'Neo-Workstation outlines explicitly open controls with zero-blur perimeter');
  const glassOpenIdx = chrome.indexOf(':where([data-philosophy="glassmorphism"]:not([data-frame="bevel"])) button.open:where(:not(.on))');
  const acrylicOpenIdx = chrome.indexOf(':where([data-design="acrylic"]:not([data-frame="bevel"])) button.open:where(:not(.on))');
  assert.ok(glassOpenIdx > 0 && acrylicOpenIdx > glassOpenIdx, 'Smoked Acrylic button.open perimeter halo appears AFTER generic Glassmorphism button.open so equal (0,1,1) specificity wins');
  assert.ok(chrome.includes(':root[data-design="avionics"][data-led="badge"]:not([data-bar="compact"]) .led-btn[data-state="off"]::before'), 'Avionics MFD extinguishes idle OFF badge text (dead-front annunciator)');
  assert.ok(chrome.includes('content: "WAIT";'), 'Badge annunciator distinguishes running/waiting scripts (WAIT) from locked warnings (WARN)');
  assert.ok(!chrome.includes('rgba(255, 255, 255, .10) 0 46%, transparent 50%'), 'Badge annunciator drops muddy glossy wash behind 7px lettering');
  assert.ok(chrome.includes('--bl-shadow-idle: none;') && chrome.includes(':root[data-theme="dark"][data-backlight]:not([data-backlight="off"]):is([data-design="precision"], [data-design="avionics"], [data-design="vellum"])'), 'Korry backlight keeps idle scatter zero and flat designs strictly glow-free');
  assert.ok(chrome.includes(':root[data-frame="textmode"] .ls-sim-active { background: var(--text) !important; color: var(--bg); text-shadow: none;'), 'Textmode simulated Pressed specimen maintains inverse contrast');

  // 4. Exhaustive 26-theme WCAG >= 4.5:1 audit for Machined finish crown gradient, dark Machined eyebrow wash, and upgraded dark/light Badge annunciators.
  for (const tid of THEME_ORDER) {
    const p = PALETTES[tid]!;
    const c = chromeFor(p);
    if (p.dark) {
      assert.ok(contrastRatio(p.text, mixHex(c.face, '#ffffff', 0.10)) >= 4.5, `${tid}: dark Machined top crown contrast`);
      assert.ok(contrastRatio(p.text, mixHex(c.face, '#000000', 0.18)) >= 4.5, `${tid}: dark Machined bottom crown contrast`);
      const deckBase = mixHex(c.face, p.bg, 0.24);
      const eyebrowTop = mixHex(deckBase, c.hi, 0.12);
      const deckLegend = mixHex(p.muted, p.text, 0.72);
      assert.ok(contrastRatio(deckLegend, eyebrowTop) >= 6.0, `${tid}: dark Machined eyebrow legend contrast`);
      assert.ok(contrastRatio(p.muted, eyebrowTop) >= 4.5, `${tid}: dark Machined eyebrow muted contrast`);
      for (const [stateName, col] of [['LIVE', p.bid], ['WARN', c.caution], ['ERR', p.ask]] as const) {
        assert.ok(contrastRatio(p.text, mixHex(c.well, col, 0.14)) >= 4.5, `${tid}: dark ${stateName} badge >= 4.5:1`);
      }
    } else {
      assert.ok(contrastRatio(p.text, mixHex(c.face, '#ffffff', 0.78)) >= 4.5, `${tid}: light Machined top crown contrast`);
      assert.ok(contrastRatio(p.text, mixHex(c.face, c.lo, 0.42)) >= 4.5, `${tid}: light Machined bottom crown contrast`);
      assert.ok(contrastRatio('#ffffff', mixHex(p.bid, '#000000', 0.28)) >= 4.5, `${tid}: light LIVE badge >= 4.5:1`);
      assert.ok(contrastRatio('#ffffff', c.caution) >= 4.5, `${tid}: light WARN badge >= 4.5:1`);
      assert.ok(contrastRatio('#ffffff', mixHex(p.ask, '#000000', 0.18)) >= 4.5, `${tid}: light ERR badge >= 4.5:1`);
    }
  }
});
