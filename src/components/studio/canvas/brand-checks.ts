// Studio Canvas — brand checks before export (§300). Pure, so it is tested. Every finding is a
// "check", never a block: a designer may break a rule on purpose, so the list says what and where,
// and clicking one selects the layer.
//
//   - text that is hard to read on what sits behind it (the topmost solid shape under it, or the
//     background; a picture behind it can't be judged, so it isn't)
//   - a font that isn't one of the brand's
//   - a colour that isn't in the brand's palette (text, shape fills and strokes, the background)
//   - text off the canvas, or in the size's safe area (a story's app controls, a 5% margin)

import { AA_LARGE, AA_NORMAL, contrastRatio, parseHex } from "@/lib/contrast";
import type { StudioBrand } from "../brand-core";
import type { Box } from "./geometry";
import type { CanvasDoc, CanvasSize, Fill, Layer, TextLayer } from "./model";
import { layerBounds, safeAreas } from "./selection";

export interface BrandCheck {
  layerId: string | null; // null = the background
  text: string;
}

/** Text at or above this size (design px at 1080 wide) counts as large: 3:1 instead of 4.5:1. */
export const LARGE_TEXT_PX = 36;
/** How far (0–441, RGB distance) a colour can sit from a brand colour and still count as it. */
export const PALETTE_TOLERANCE = 18;

const EPS = 0.5;
const intersects = (a: Box, b: Box) => a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;
const contains = (outer: Box, inner: Box) =>
  inner.x >= outer.x - EPS && inner.y >= outer.y - EPS && inner.x + inner.w <= outer.x + outer.w + EPS && inner.y + inner.h <= outer.y + outer.h + EPS;

const fillStops = (f: Fill): string[] => (f.kind === "solid" ? [f.color] : f.stops.map((s) => s.color));

function brandColours(brand: StudioBrand): string[] {
  const c = brand.colors;
  return [...c.palette, c.primary, c.accent, c.ink, c.onDark, c.neutralLight, c.neutralDark, "#FFFFFF", "#000000"];
}

export function onPalette(color: string, palette: string[]): boolean {
  const a = parseHex(color);
  if (!a) return true; // rgba()/named colours: can't judge, so don't accuse
  return palette.some((p) => {
    const b = parseHex(p);
    return b ? Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b) <= PALETTE_TOLERANCE : false;
  });
}

/** The colours directly behind a text layer: the topmost unrotated solid shape that covers it, else the background. */
function behind(doc: CanvasDoc, index: number, box: Box): string[] | null {
  for (let i = index - 1; i >= 0; i--) {
    const l = doc.layers[i];
    if (l.hidden || l.type === "text" || !intersects(layerBounds(l), box)) continue; // words behind words don't change the backdrop
    if (l.type === "image") return null; // a picture: unknown
    if (l.type === "shape" && l.opacity >= 90 && contains(layerBounds(l), box) && (l.shape === "rect" || l.rotation === 0)) return fillStops(l.fill);
    return null; // partly covered, or see-through: unknown
  }
  return fillStops(doc.background);
}

function name(l: Layer): string {
  if (l.type === "text") {
    const t = l.text.trim().replace(/\s+/g, " ");
    return `"${t.length > 22 ? t.slice(0, 22) + "…" : t}"`;
  }
  return l.name || (l.type === "image" ? "A picture" : "A shape");
}

export function brandChecks(doc: CanvasDoc, size: CanvasSize, brand: StudioBrand): BrandCheck[] {
  const out: BrandCheck[] = [];
  const palette = brandColours(brand);
  const fonts = new Set([brand.fontIds.display, brand.fontIds.body, brand.fontIds.mono]);
  const canvas: Box = { x: 0, y: 0, w: size.w, h: size.h };
  const safe = safeAreas(size).boxes;

  if (!fillStops(doc.background).every((c) => onPalette(c, palette))) out.push({ layerId: null, text: "The background uses a colour outside the brand palette." });

  doc.layers.forEach((l, i) => {
    if (l.hidden) return; // §327: not in the design, so not checked
    const box = layerBounds(l);
    if (l.type === "text") {
      if (!l.text.trim()) return;
      const t = l as TextLayer;
      if (!fonts.has(t.font)) out.push({ layerId: l.id, text: `${name(l)} isn't in one of the brand's fonts.` });
      if (!onPalette(t.color, palette)) out.push({ layerId: l.id, text: `${name(l)} is in a colour outside the brand palette.` });
      // a highlight (§334) is what the words sit on
      const bg = t.highlight ? [t.highlight] : behind(doc, i, box);
      if (bg) {
        const worst = Math.min(...bg.map((c) => contrastRatio(t.color, c)));
        const min = t.sizePx >= LARGE_TEXT_PX ? AA_LARGE : AA_NORMAL;
        if (worst < min) out.push({ layerId: l.id, text: `${name(l)} is hard to read on what's behind it (${worst.toFixed(1)}:1, needs ${min}:1).` });
      }
      if (!contains(canvas, box)) out.push({ layerId: l.id, text: `${name(l)} runs off the canvas.` });
      else if (safe.some((s) => intersects(s, box))) out.push({ layerId: l.id, text: `${name(l)} sits in the safe area, where it may be covered or cropped.` });
    } else if (l.type === "shape") {
      const colours = [...fillStops(l.fill), ...(l.stroke.on ? [l.stroke.color] : [])];
      if (!colours.every((c) => onPalette(c, palette))) out.push({ layerId: l.id, text: `${name(l)} uses a colour outside the brand palette.` });
    }
  });
  return out;
}
