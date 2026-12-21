/**
 * Shared pure colour utilities: sRGB ↔ linear, WCAG relative luminance & contrast ratio,
 * sRGB mixing, OKLCH conversion & gamut mapping (extracted from `traded/emphasis.ts`),
 * and hue-preserving OKLCH lightness adjustment for accessible UI chrome derivation.
 */

export function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}

export const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export const toGamma = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

const channelLight = (c: number): number => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** WCAG relative luminance (0..1) of a #rrggbb colour. */
export const lightness = (hex: string): number => {
  const [r, g, b] = rgb(hex);
  return 0.2126 * channelLight(r) + 0.7152 * channelLight(g) + 0.0722 * channelLight(b);
};

/** WCAG contrast ratio between two #rrggbb colours. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [lightness(a), lightness(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** `a` moved `amount` (0 to 1) of the way to `b`, both as #rrggbb. */
export function mixHex(a: string, b: string, amount: number): string {
  const [ar, ag, ab] = rgb(a), [br, bg, bb] = rgb(b), k = Math.max(0, Math.min(1, amount));
  const channel = (x: number, y: number): string => Math.round((x * (1 - k) + y * k) * 255).toString(16).padStart(2, '0');
  return `#${channel(ar, br)}${channel(ag, bg)}${channel(ab, bb)}`;
}

/** #rrggbb to OKLCH (L 0 to 1, C, h in radians). */
export function oklch(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = toLinear((n >> 16 & 255) / 255);
  const g = toLinear((n >> 8 & 255) / 255);
  const b = toLinear((n & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return [L, Math.hypot(A, B), Math.atan2(B, A)];
}

/** OKLCH to linear sRGB, which may fall outside 0 to 1. */
export function linearOfOklch(L: number, C: number, h: number): [number, number, number] {
  const A = C * Math.cos(h), B = C * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.2914855480 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

/** An OKLCH colour as #rrggbb, its chroma reduced until it is inside sRGB (lightness and hue kept). */
export function hexOfOklch(L: number, C: number, h: number): string {
  const clampedL = Math.min(1, Math.max(0, L));
  const clampedC = Math.max(0, C);
  const inside = (c: number): boolean => linearOfOklch(clampedL, c, h).every(v => v >= -1e-6 && v <= 1 + 1e-6);
  let c = clampedC;
  if (!inside(c)) {
    let lo = 0, hi = clampedC;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inside(mid)) lo = mid; else hi = mid;
    }
    c = lo;
  }
  return `#${linearOfOklch(clampedL, c, h).map(v => Math.round(Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, v))))) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** Convert `#rrggbb` + alpha (0..1) into compact `rgba(r,g,b,a)` string (no internal spaces). */
export function rgbaHex(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${+a.toFixed(3)})`;
}
