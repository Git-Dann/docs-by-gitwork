/**
 * A client's colour, for the touch of colour on their Portal card (§396).
 *
 * The brand's own colour when Foundry has its design system: the first primary (or, failing that,
 * secondary) colour that is neither near-white nor near-black, since those read as no colour at
 * all. Without one, a soft hue picked from the client's name, so every card gets a colour and the
 * same client always gets the same one. Decoration only: it never says anything about the client.
 */

type Tokenish = { colours?: { primary?: Array<{ hex?: unknown }>; secondary?: Array<{ hex?: unknown }> } } | null | undefined;

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function expand(hex: string): string {
  const h = hex.toLowerCase();
  return h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h;
}

/** Relative lightness 0–1 (simple average of channels: enough to spot near-white and near-black). */
function lightness(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2 / 255;
}

/** The brand colour from a design system's tokens, or null. */
export function brandColourFromTokens(tokens: unknown): string | null {
  const t = tokens as Tokenish;
  const candidates = [...(t?.colours?.primary ?? []), ...(t?.colours?.secondary ?? [])];
  for (const c of candidates) {
    if (typeof c?.hex !== "string" || !HEX.test(c.hex.trim())) continue;
    const hex = expand(c.hex.trim());
    const l = lightness(hex);
    if (l > 0.08 && l < 0.92) return hex;
  }
  return null;
}

/** A soft, steady hue from the client's name, for clients with no brand colour on file. */
export function nameColour(name: string): string {
  let h = 0;
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 55% 55%)`;
}

/** The colour a card uses: the brand's, else one from the name. */
export function clientColour(name: string, brandColour: string | null | undefined): string {
  return brandColour ?? nameColour(name);
}
