/**
 * A brand's colours, as the three backgrounds a social image can have (§444): dark, bright and
 * light, each with an ink that reads on it and one accent that stands out from that ink. Pure.
 *
 * Gitwork's own are picked by hand from gitwork.co.uk. Everyone else's come out of their design
 * system, so an image always wears the colours Studio would give it.
 */

import { contrastRatio, ensureContrast, parseHex, readableInk, relativeLuminance } from "@/lib/contrast";
import type { SocialTone } from "@/types/social";

export type Tones = [SocialTone, SocialTone, SocialTone];

export const GITWORK_TONES: Tones = [
  { bg: "#0C0C12", ink: "#F6F4EE", pop: "#8B83FF" },
  { bg: "#4F46E5", ink: "#FFFFFF", pop: "#FFD84D" },
  { bg: "#F6F4EE", ink: "#0C0C12", pop: "#4F46E5" },
];

function chroma(hex: string): number {
  const c = parseHex(hex);
  return c ? Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) : 0;
}

/** Far enough from the ink that a highlighted word looks highlighted. */
const APART = 1.7;

function accentOn(bg: string, ink: string, candidates: string[], min: number, adjust: boolean): string | null {
  for (const c of candidates) {
    const hex = adjust ? ensureContrast(c, bg, min) : c;
    if (contrastRatio(hex, bg) >= min && contrastRatio(hex, ink) >= APART) return hex;
  }
  return null;
}

export function tonesFrom(colours: { primary: string; accent: string; palette: string[] }): Tones {
  const primary = parseHex(colours.primary) ? colours.primary : "#1D4ED8";
  const accent = parseHex(colours.accent) ? colours.accent : primary;
  const palette = [...new Set([primary, accent, ...colours.palette])].filter((h) => parseHex(h));
  const vivid = [...palette].sort((a, b) => chroma(b) - chroma(a));
  const byAccent = [accent, primary, ...vivid];
  const lum = relativeLuminance;

  const darks = vivid.filter((h) => lum(h) < 0.06);
  const darkBg = lum(primary) < 0.06 ? primary : (darks[0] ?? "#14161C");
  const darkPop = accentOn(darkBg, "#FFFFFF", byAccent, 4.5, false) ?? accentOn(darkBg, "#FFFFFF", vivid, 4.5, true) ?? "#FFD84D";

  const inRange = (h: string) => lum(h) >= 0.04 && lum(h) <= 0.45 && chroma(h) > 24;
  const brightBg = inRange(primary) ? primary : inRange(accent) && chroma(accent) >= 70 ? accent : (vivid.find(inRange) ?? darkBg);
  const brightInk = readableInk(brightBg) === "#FFFFFF" ? "#FFFFFF" : contrastRatio(darkBg, brightBg) >= 4.5 ? darkBg : readableInk(brightBg);
  const brightPop = accentOn(brightBg, brightInk, byAccent, 3, false) ?? (brightInk === "#FFFFFF" ? "#FFE08A" : "#FFFFFF");

  const lights = palette.filter((h) => lum(h) > 0.86 && h.toUpperCase() !== "#FFFFFF").sort((a, b) => chroma(b) - chroma(a));
  const lightBg = lights[0] ?? "#F6F4EE";
  const lightPop = accentOn(lightBg, darkBg, byAccent, 4.5, true) ?? ensureContrast(primary, lightBg, 4.5);

  return [
    { bg: darkBg, ink: "#FFFFFF", pop: darkPop },
    { bg: brightBg, ink: brightInk, pop: brightPop },
    { bg: lightBg, ink: darkBg, pop: lightPop },
  ];
}
