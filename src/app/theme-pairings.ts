/**
 * Curated Top-3 signature theme pairings per Design (Astra specification) & accessibility groupings.
 */
import type { DesignId } from './look.ts';
import { THEME_ORDER } from './theme.ts';

/** Curated Top-3 recommended built-in themes per Design (first entry is the signature pairing). */
export const RECOMMENDED_THEMES: Readonly<Record<DesignId, readonly [string, string, string]>> = {
  // Skeuomorphism
  machined: ['nightfall', 'daylight', 'charcoal'],
  retro95: ['classicdark', 'classic', 'nightfall'],
  classic95: ['classic', 'classicdark', 'vellum'],
  neows: ['slate', 'charcoal', 'nightfall'],
  // Flat Design
  precision: ['daylight', 'dark', 'maxcontrast'],
  avionics: ['terminal', 'amber', 'bluemode'],
  vellum: ['vellum', 'newsprint', 'parchment'],
  baseline: ['daylight', 'dark', 'light'],
  // Material Design
  material: ['latte', 'newsprint', 'mocha'],
  matcard: ['mocha', 'daylight', 'nightfall'],
  // Neumorphism
  neumorph: ['latte', 'mocha', 'heather'],
  neupress: ['vellum', 'charcoal', 'classicdark'],
  // Glassmorphism
  frosted: ['mocha', 'vellum', 'nightfall'],
  acrylic: ['nightfall', 'deepteal', 'midnight'],
};

/** Built-in accessibility palettes surfaced in their own dedicated Theme menu group. */
export const ACCESSIBILITY_THEMES: readonly string[] = ['daylight', 'colorblind', 'maxlight', 'maxcontrast'];

export function recommendedThemes(design: DesignId): readonly [string, string, string] {
  return RECOMMENDED_THEMES[design];
}

export function signatureTheme(design: DesignId): string {
  return RECOMMENDED_THEMES[design][0];
}

export interface ThemeMenuGroups {
  recommended: readonly string[];
  accessibility: readonly string[];
  rest: readonly string[];
}

/** Deduplicated grouped built-in theme lists for Design Studio's `More themes` menu. */
export function themeMenuGroups(design: DesignId): ThemeMenuGroups {
  const recommended = [...RECOMMENDED_THEMES[design]];
  const seen = new Set<string>(recommended);
  const accessibility = ACCESSIBILITY_THEMES.filter(id => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const rest = THEME_ORDER.filter(id => !seen.has(id));
  return { recommended, accessibility, rest };
}
