/**
 * A business's accent colour, turned into Foundry's `--brand-*` scale (CLAUDE.md §271).
 *
 * Pure. One hex in, two sets of custom properties out (light and dark), each clamped so the pairs
 * the app actually draws stay readable at WCAG AA (4.5:1), whatever colour was picked:
 *
 *   light  white text on --brand-500/600/700/800 (primary buttons, chips)
 *          --brand-700 text on the cream canvas (links, accent labels)
 *   dark   #0B0B0C text on --brand-400/500 (the dark primary button is a light fill, dark text)
 *          --brand-600/700 text on the dark surfaces
 *
 * A colour too light for white text is darkened until it passes; too dark for the dark theme, it is
 * lightened. That is "clamped for contrast in both themes" from docs/multi-tenant-roadmap.md Phase 4.
 *
 * Gitwork never comes through here: its scale is the one hand-tuned in globals.css, and no style is
 * emitted for it at all, so its pages are byte-identical.
 */

import { HEX_COLOUR } from "@/lib/workspace-branding";

type Rgb = [number, number, number];

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** Light `--surface-canvas`. */
export const LIGHT_CANVAS = "#FAFAF9";
/** Dark `--surface-canvas`, and the dark primary button's text colour. */
export const DARK_CANVAS = "#0B0B0C";
/** Dark `--surface-1`, the lightest dark surface accent text sits on. */
export const DARK_SURFACE_1 = "#1E1E20";

export const AA = 4.5;
/** A hair above AA, so rounding to hex never lands a pair just under it. */
const TARGET = 4.6;

export function hexToRgb(hex: string): Rgb {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rgbToHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio between two `#RRGGBB` colours. */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** `amount` of the way from `hex` to `towards` (0 = hex, 1 = towards). */
function mix(hex: string, towards: Rgb, amount: number): string {
  const from = hexToRgb(hex);
  return rgbToHex([0, 1, 2].map((i) => from[i] + (towards[i] - from[i]) * amount) as Rgb);
}

/** Move `hex` towards `towards` in small steps until it reaches `ratio` against `against`. */
function clampAgainst(hex: string, towards: Rgb, against: string, ratio: number): string {
  let out = hex;
  for (let step = 0; step <= 50 && contrast(out, against) < ratio; step += 1) {
    out = mix(hex, towards, step / 50);
  }
  return out;
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export type BrandScaleVars = Record<`--${string}`, string>;

export interface BrandScale {
  light: BrandScaleVars;
  dark: BrandScaleVars;
}

/** The light and dark `--brand-*` scales for an accent colour. Returns null for a non-hex value. */
export function brandScale(accentHex: string): BrandScale | null {
  if (!HEX_COLOUR.test(accentHex)) return null;
  const base = accentHex.toUpperCase();

  // ── Light ──
  // The action colour must carry white text AND read as text on the cream canvas.
  const action = clampAgainst(clampAgainst(base, BLACK, LIGHT_CANVAS, TARGET), BLACK, "#FFFFFF", TARGET);
  const l800 = mix(action, BLACK, 0.25);
  const l900 = mix(action, BLACK, 0.45);
  const l400 = mix(action, WHITE, 0.25);
  const light: BrandScaleVars = {
    "--brand-50": mix(action, WHITE, 0.92),
    "--brand-100": mix(action, WHITE, 0.84),
    "--brand-200": mix(action, WHITE, 0.84),
    "--brand-300": mix(action, WHITE, 0.68),
    "--brand-400": l400,
    "--brand-500": action,
    "--brand-600": action,
    "--brand-700": action,
    "--brand-800": l800,
    "--brand-900": l900,
    "--brand-focus-ring": rgba(action, 0.16),
    "--brand-gradient": `linear-gradient(135deg, ${l400} 0%, ${action} 46%, ${l800} 100%)`,
    "--signal-stripe": `linear-gradient(90deg, ${action} 0%, ${l800} 28%, ${l400} 62%, ${mix(action, WHITE, 0.84)} 84%, ${mix(action, WHITE, 0.92)} 100%)`,
    "--surface-brand": mix(action, WHITE, 0.92),
    "--surface-brand-soft": mix(action, WHITE, 0.92),
    "--surface-brand-strong": mix(action, WHITE, 0.84),
  };

  // ── Dark ──
  // The fill carries #0B0B0C text and reads as text on the lightest dark surface.
  const fill = clampAgainst(clampAgainst(base, WHITE, DARK_SURFACE_1, TARGET), WHITE, DARK_CANVAS, TARGET);
  const d700 = clampAgainst(mix(fill, WHITE, 0.2), WHITE, DARK_SURFACE_1, TARGET);
  const dark: BrandScaleVars = {
    "--brand-50": mix(fill, hexToRgb(DARK_CANVAS), 0.88),
    "--brand-100": mix(fill, hexToRgb(DARK_CANVAS), 0.84),
    "--brand-200": mix(fill, hexToRgb(DARK_CANVAS), 0.78),
    "--brand-300": mix(fill, hexToRgb(DARK_CANVAS), 0.4),
    "--brand-400": mix(fill, WHITE, 0.15),
    "--brand-500": fill,
    "--brand-600": fill,
    "--brand-700": d700,
    "--brand-800": mix(fill, WHITE, 0.45),
    "--brand-900": mix(fill, WHITE, 0.7),
    "--brand-focus-ring": rgba(fill, 0.4),
    "--brand-gradient": `linear-gradient(135deg, ${mix(fill, WHITE, 0.15)} 0%, ${fill} 46%, ${mix(fill, hexToRgb(DARK_CANVAS), 0.4)} 100%)`,
    "--surface-brand": mix(fill, hexToRgb(DARK_CANVAS), 0.85),
    "--surface-brand-soft": mix(fill, hexToRgb(DARK_CANVAS), 0.85),
    "--surface-brand-strong": mix(fill, hexToRgb(DARK_CANVAS), 0.78),
  };

  return { light, dark };
}

/** True when white text on this colour misses AA, i.e. the scale had to darken it. */
export function accentNeedsClamp(accentHex: string): boolean {
  if (!HEX_COLOUR.test(accentHex)) return false;
  return contrast(accentHex, "#FFFFFF") < AA || contrast(accentHex, LIGHT_CANVAS) < AA;
}

function declarations(vars: BrandScaleVars): string {
  return Object.entries(vars)
    .map(([key, value]) => `${key}:${value}`)
    .join(";");
}

/**
 * The `<style>` body for a workspace's accent. Seasonal themes (Halloween, Christmas) still win:
 * every selector steps aside when one is on, so a business that picks a theme gets the theme.
 */
export function brandStyleCss(accentHex: string): string | null {
  const scale = brandScale(accentHex);
  if (!scale) return null;
  const off = ":not([data-halloween]):not([data-christmas])";
  return [
    `:root:not([data-theme="dark"])${off},[data-theme="light"]${off}{${declarations(scale.light)}}`,
    `[data-theme="dark"]${off}{${declarations(scale.dark)}}`,
    `:root:not([data-theme="dark"]) :focus-visible{outline-color:${scale.light["--brand-700"]}}`,
    `[data-theme="dark"] :focus-visible{outline-color:${scale.dark["--brand-700"]}}`,
  ].join("");
}
