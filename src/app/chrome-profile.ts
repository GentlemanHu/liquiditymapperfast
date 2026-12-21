/**
 * Material-aware OKLCH chrome resolver (frozen shared interface contract).
 * `resolver` worker implements the full 6-profile OKLCH solver & photometric headroom math here.
 */
import { mixHex, rgbaHex } from './colour.ts';
import type { ResolvedLook } from './look.ts';
import { chromeFor, type Chrome, type Palette } from './theme.ts';

export type ChromeProfile = 'machined' | 'bevel' | 'flat' | 'material' | 'extruded' | 'translucent' | 'legacy';
export type SurfaceMaterial = 'solid' | 'glass';
export type AdaptationTier = 'natural' | 'adapted' | 'limited';

export interface ResolvedChrome extends Chrome {
  profile: ChromeProfile;
  deck: string;
  tint: string;
  hover: string;
  selected: string;
  bevelOuterLight: string;
  bevelInnerLight: string;
  bevelInnerDark: string;
  bevelOuterDark: string;
  barEnd: string;
  neuBg: string;
  neuHi: string;
  neuLo: string;
  neuEdge: string;
  glassOpacity: number;
  glassHiOpacity: number;
  glSurface: string;
  glSurfaceHi: string;
  glBorder: string;
  glRim: string;
  adaptation: AdaptationTier;
}

export function chromeProfileFor(look: ResolvedLook): ChromeProfile {
  if (look.design === 'baseline' && !look.finishCustom) return 'legacy';
  if (look.frame === 'bevel') return 'bevel';
  if (look.finish === 'machined') return 'machined';
  if (look.philosophy === 'material') return 'material';
  if (look.philosophy === 'neumorphism') return 'extruded';
  if (look.philosophy === 'glassmorphism') return 'translucent';
  return 'flat';
}

export function chromeCacheKey(themeKeyStr: string, look: ResolvedLook, material: SurfaceMaterial = 'solid'): string {
  return `${themeKeyStr}|${look.design}|${look.frame}|${look.finish}|${look.finishCustom ? 1 : 0}|${material}`;
}

export function resolveChrome(palette: Palette, look: ResolvedLook, material: SurfaceMaterial = 'solid'): ResolvedChrome {
  const profile = chromeProfileFor(look);
  const base = chromeFor(palette, profile === 'bevel' ? 1 : undefined);
  const deck = mixHex(base.face, palette.bg, 0.24);
  const tint = palette.dark ? mixHex(palette.panel, palette.text, 0.06) : mixHex(palette.panel, palette.text, 0.03);
  const hover = mixHex(base.face, palette.text, 0.08);
  const selected = mixHex(base.face, palette.ui, 0.16);
  const bevelOuterLight = palette.dark ? mixHex(base.face, '#ffffff', 0.32) : mixHex(base.face, '#ffffff', 0.92);
  const bevelInnerLight = palette.dark ? mixHex(base.face, '#ffffff', 0.16) : mixHex(base.face, '#ffffff', 0.45);
  const bevelInnerDark = palette.dark ? mixHex(base.face, '#000000', 0.52) : mixHex(base.face, '#000000', 0.32);
  const bevelOuterDark = palette.dark ? mixHex(palette.bg, '#000000', 0.65) : mixHex(palette.text, '#000000', 0.7);
  const barEnd = palette.dark ? mixHex(base.bar, palette.ui, 0.28) : mixHex(base.bar, palette.ui, 0.22);
  const neuBg = palette.dark ? mixHex(base.face, palette.panel, 0.22) : mixHex(palette.panel, base.face, 0.38);
  const neuHi = palette.dark ? mixHex(base.hi, palette.text, 0.14) : '#ffffff';
  const neuLo = palette.dark ? 'rgba(0,0,0,0.64)' : rgbaHex(base.lo, 0.72);
  const neuEdge = palette.dark ? rgbaHex(base.edge, 0.42) : rgbaHex(base.edge, 0.34);
  const glassOpacity = look.design === 'acrylic' ? 0.84 : (palette.dark ? 0.76 : 0.78);
  const glassHiOpacity = look.design === 'acrylic' ? 0.82 : (palette.dark ? 0.72 : 0.78);
  const glSurface = rgbaHex(palette.panel, material === 'glass' ? Math.max(0.76, glassOpacity) : glassOpacity);
  const glSurfaceHi = rgbaHex(base.face, glassHiOpacity);
  const glBorder = palette.dark ? mixHex(base.edge, '#ffffff', 0.22) : mixHex(base.edge, '#ffffff', 0.68);
  const glRim = palette.dark ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.62)';
  return {
    ...base,
    profile,
    deck,
    tint,
    hover,
    selected,
    bevelOuterLight,
    bevelInnerLight,
    bevelInnerDark,
    bevelOuterDark,
    barEnd,
    neuBg,
    neuHi,
    neuLo,
    neuEdge,
    glassOpacity,
    glassHiOpacity,
    glSurface,
    glSurfaceHi,
    glBorder,
    glRim,
    adaptation: 'natural',
  };
}
