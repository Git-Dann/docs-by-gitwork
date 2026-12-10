/**
 * Which web fonts a client's design system needs, as Google Fonts stylesheet URLs.
 *
 * The design system viewer used to set `font-family: Archivo` and nothing else, so the brand
 * font only showed on a machine that happened to have it installed. Everyone else saw the
 * system fallback and a type specimen that wasn't the typeface (Dan, 10 Dec 2026, §279).
 *
 * Pure, so it is tested. One URL per family: Google refuses a whole request if one family or
 * weight is unknown, and a proprietary font (not on Google) must not take a real one down with it.
 * A family whose roles set `fontStretch` also gets a second URL asking for its width axis (Archivo
 * runs 62–125%); a family without that axis just fails that one request and keeps its normal faces.
 */
import type { DesignTokens } from "@/types/design-tokens";

const GOOGLE_CSS = "https://fonts.googleapis.com/css2";

/** Names a browser or OS supplies. Asking Google for them is wasted (or a 400). */
const SYSTEM_FAMILIES = new Set([
  "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace", "-apple-system", "blinkmacsystemfont",
  "sans-serif", "serif", "monospace", "cursive", "fantasy", "inherit", "initial",
  "sf pro", "sf pro display", "sf pro text", "sf mono", "segoe ui", "helvetica", "helvetica neue",
  "arial", "times", "times new roman", "georgia", "menlo", "consolas", "courier", "courier new",
]);

/** Letters, digits and spaces only: also what keeps a stored token from becoming a URL. */
const FAMILY_RE = /^[A-Za-z0-9 ]{1,60}$/;

/** First real family in a CSS font-family list: `'Archivo', system-ui` → `Archivo`. */
export function primaryFamily(value: string | undefined | null): string | null {
  if (!value) return null;
  for (const part of value.split(",")) {
    const name = part.trim().replace(/^['"]|['"]$/g, "").trim();
    if (!name) continue;
    if (SYSTEM_FAMILIES.has(name.toLowerCase())) continue;
    return FAMILY_RE.test(name) ? name : null;
  }
  return null;
}

/** `122%` → 122. Keywords and nonsense → null. */
export function stretchPercent(value: string | undefined | null): number | null {
  const m = /^\s*(\d{2,3}(?:\.\d+)?)\s*%\s*$/.exec(value ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 50 && n <= 200 ? n : null;
}

export function brandFontStylesheets(tokens: DesignTokens): string[] {
  const t = tokens.typography;
  const families = new Map<string, { name: string; weights: Set<number>; stretches: Set<number> }>();
  const note = (raw: string | undefined | null, weight?: number, stretch?: number | null) => {
    const name = primaryFamily(raw);
    if (!name) return;
    const key = name.toLowerCase();
    const entry = families.get(key) ?? { name, weights: new Set<number>(), stretches: new Set<number>() };
    if (weight && weight >= 100 && weight <= 900 && weight % 100 === 0) entry.weights.add(weight);
    if (stretch) entry.stretches.add(stretch);
    families.set(key, entry);
  };
  note(t.displayFont);
  note(t.bodyFont);
  note(t.monoFont);
  for (const role of t.scale ?? []) note(role.fontFamily, Number(role.fontWeight), stretchPercent(role.fontStretch));

  const urls: string[] = [];
  for (const { name, weights, stretches } of families.values()) {
    const family = encodeURIComponent(name).replace(/%20/g, "+");
    const w = [...(weights.size ? weights : new Set([400, 700]))].sort((a, b) => a - b);
    // Always the plain request: works for static and variable families alike.
    urls.push(`${GOOGLE_CSS}?family=${family}:wght@${w.join(";")}&display=swap`);
    if (stretches.size) {
      // The width axis is needed for font-stretch to do anything; Google serves it only on request.
      const lo = Math.floor(Math.min(...stretches, 100));
      const hi = Math.ceil(Math.max(...stretches, 100));
      const wght = w.length > 1 ? `${w[0]}..${w[w.length - 1]}` : `${w[0]}`;
      urls.push(`${GOOGLE_CSS}?family=${family}:wdth,wght@${lo}..${hi},${wght}&display=swap`);
    }
  }
  return urls;
}
