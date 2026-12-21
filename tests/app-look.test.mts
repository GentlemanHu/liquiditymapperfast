import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PALETTES, bevelMaps, chromeFor, contrastRatio } from '../src/app/theme.ts';
import {
  CAP_STYLES, DEFAULT_LOOK, DESIGNS, DESIGN_IDS, FINISH_STYLES, FOCUS_STYLES, FPS_STYLES, LED_STYLES,
  LookSession, readLook, resolveLook, sameLook,
} from '../src/app/look.ts';
import { STREAM_BARS, StreamRing } from '../src/app/fps/stream.ts';

test('readLook validates every field and defaults to Machined Cockpit with live-stream FPS', () => {
  assert.deepEqual(DEFAULT_LOOK, { design: 'machined', led: 'auto', focus: 'auto', cap: 'auto', finish: 'auto', fps: 'stream' });
  assert.deepEqual(readLook(undefined), DEFAULT_LOOK);
  assert.deepEqual(readLook(null), DEFAULT_LOOK);
  assert.deepEqual(readLook([]), DEFAULT_LOOK);
  assert.deepEqual(readLook({ design: 'bogus', led: 'neon', focus: 42, cap: null, finish: 'gloss', fps: 'fast' }), DEFAULT_LOOK);
  const custom = readLook({ design: 'avionics', led: 'badge', focus: 'brackets', cap: 'gear', finish: 'flat', fps: 'segment' });
  assert.deepEqual(custom, { design: 'avionics', led: 'badge', focus: 'brackets', cap: 'gear', finish: 'flat', fps: 'segment' });
  assert.equal(sameLook(custom, { ...custom }), true);
  assert.equal(sameLook(custom, DEFAULT_LOOK), false);
});

test('all 8 designs pair orthogonally with any palette while Baseline preserves legacy per-palette frames', () => {
  assert.equal(DESIGN_IDS.length, 8);
  assert.deepEqual(DESIGNS.map(d => d.id), [...DESIGN_IDS]);
  for (const id of DESIGN_IDS) {
    for (const themeId of ['daylight', 'dark', 'classic', 'classicdark', 'amber', 'nightfall', 'vellum'] as const) {
      const p = PALETTES[themeId]!;
      const resolved = resolveLook(p, { ...DEFAULT_LOOK, design: id });
      assert.ok((LED_STYLES as readonly string[]).includes(resolved.led) && String(resolved.led) !== 'auto');
      assert.ok((FOCUS_STYLES as readonly string[]).includes(resolved.focus) && String(resolved.focus) !== 'auto');
      assert.ok((CAP_STYLES as readonly string[]).includes(resolved.cap) && String(resolved.cap) !== 'auto');
      assert.ok((FINISH_STYLES as readonly string[]).includes(resolved.finish) && String(resolved.finish) !== 'auto');
      assert.ok((FPS_STYLES as readonly string[]).includes(resolved.fps));
      if (id === 'baseline') assert.equal(resolved.frame, p.frame, `baseline preserves ${themeId} frame`);
      else if (id === 'retro95' || id === 'classic95') assert.equal(resolved.frame, 'bevel', `${id} engages bevel on ${themeId}`);
      else assert.equal(resolved.frame, 'editor', `${id} uses orthogonal editor shell on ${themeId}`);
    }
  }
  // Explicit bevel finish engages bevel frame on modern designs too.
  assert.equal(resolveLook(PALETTES.nightfall!, { ...DEFAULT_LOOK, design: 'avionics', finish: 'bevel' }).frame, 'bevel');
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
    look: { design: 'avionics', led: 'auto', focus: 'brackets', cap: 'auto', finish: 'auto', fps: 'segment' },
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
  const studio = fs.readFileSync('docs/proposals/design-overhaul/studio.html', 'utf8');
  assert.ok(!studio.includes(':root[data-theme="light"] .cockpit-root button.on'), 'studio light inverse button.on is scoped strictly to current baseline');
  assert.ok(studio.includes(':where([data-theme="light"][data-design="current"]) .cockpit-root button.on'), 'studio scopes light inverse slab to current baseline only');
  assert.ok(studio.includes('tipSuppressedFor'), 'studio dismisses and guards hover tooltips on button click');
});
