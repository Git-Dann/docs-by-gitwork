// Studio Canvas — document model + branded templates. A canvas is one artboard (a chosen size) with
// a background fill and an ordered stack of free layers (text / image / shape). Every layer carries
// an axis-aligned box in DESIGN pixels + a rotation about its centre, so the geometry helpers and
// the renderer share one coordinate space, and the on-screen preview is exactly what exports.
//
// "Start simply with templates, then push and pull" (Dan): a TEMPLATE is just a function
// (brand, w, h) → Layer[] that seeds an on-brand arrangement. Once seeded, nothing is special about
// a template's layers — they're ordinary editable layers.

import type { StudioBrand } from "../brand-core";
import { AA_NORMAL, contrastRatio, ensureContrast } from "@/lib/contrast";
import { fontStack } from "../screenshots/config";
import type { Fill } from "../screenshots/config";

export type { Fill } from "../screenshots/config";

// ── Layer model ────────────────────────────────────────────────────────────────
interface LayerBase {
  id: string;
  name: string;
  customName?: boolean; // true once the user has renamed it (so a text layer stops mirroring its text)
  x: number; // top-left, design px
  y: number;
  w: number;
  h: number;
  rotation: number; // degrees about the layer centre
  opacity: number; // 0–100
  locked: boolean;
  hidden?: boolean; // §327: off the artboard and out of every download, still in the layers list
  flipX?: boolean; // §326: mirrored left to right
  flipY?: boolean; // §326: mirrored top to bottom
}

export interface TextLayer extends LayerBase {
  type: "text";
  text: string;
  font: string; // FONT_OPTIONS id or a brand-* id
  sizePx: number; // design px
  weight: number;
  color: string;
  align: "left" | "center" | "right" | "justify";
  lineHeight: number; // unitless multiplier
  letterSpacing: number; // em
  uppercase: boolean;
  shadow: boolean;
  highlight?: string | null; // §334: a marker-pen band of colour behind each line of text
}

export interface ImageLayer extends LayerBase {
  type: "image";
  src: string; // data: URI or export-safe proxied URL
  radius: number; // corner radius, design px
  fit: "cover" | "contain";
  brandLogo?: boolean; // true if this is the brand's logo — re-skinned when the brand changes
  // Optional so designs saved before §294 load unchanged; read them through imageLook().
  mask?: "none" | "circle";
  focusX?: number; // 0–100: which part of the picture stays in view when it's cropped
  focusY?: number;
  zoom?: number; // 100–400 %: crops in further, about the focus point
  brightness?: number; // %, 100 = as is
  contrast?: number;
  saturation?: number; // 0 = black and white
  wash?: { color: string; opacity: number }; // a colour laid over the picture, opacity 0–100
}

/** An image layer's look, with the defaults filled in. */
export function imageLook(l: ImageLayer) {
  return {
    mask: l.mask ?? "none",
    focusX: l.focusX ?? 50,
    focusY: l.focusY ?? 50,
    zoom: l.zoom ?? 100,
    brightness: l.brightness ?? 100,
    contrast: l.contrast ?? 100,
    saturation: l.saturation ?? 100,
    wash: l.wash ?? { color: "#000000", opacity: 0 },
  };
}

/** The CSS filter for an image's adjustments, or undefined when it's untouched. */
export function imageFilter(l: ImageLayer): string | undefined {
  const k = imageLook(l);
  const parts: string[] = [];
  if (k.brightness !== 100) parts.push(`brightness(${k.brightness}%)`);
  if (k.contrast !== 100) parts.push(`contrast(${k.contrast}%)`);
  if (k.saturation !== 100) parts.push(`saturate(${k.saturation}%)`);
  return parts.length ? parts.join(" ") : undefined;
}

export interface ShapeLayer extends LayerBase {
  type: "shape";
  shape: "rect" | "ellipse";
  fill: Fill;
  radius: number; // rect corner radius, design px
  stroke: { on: boolean; color: string; width: number };
}

export type Layer = TextLayer | ImageLayer | ShapeLayer;

export interface CanvasDoc {
  sizeId: string;
  background: Fill;
  layers: Layer[]; // paint order: index 0 = back, last = front
}

// ── Size presets ───────────────────────────────────────────────────────────────
export interface CanvasSize {
  id: string;
  label: string;
  sub: string;
  w: number;
  h: number;
}

export const CANVAS_SIZES: CanvasSize[] = [
  { id: "ig-portrait", label: "Instagram portrait", sub: "1080 × 1350", w: 1080, h: 1350 },
  { id: "square", label: "Square post", sub: "1080 × 1080", w: 1080, h: 1080 },
  { id: "story", label: "Story / Reel", sub: "1080 × 1920", w: 1080, h: 1920 },
  { id: "li-portrait", label: "LinkedIn portrait", sub: "1200 × 1500", w: 1200, h: 1500 },
  { id: "wide", label: "Wide / X", sub: "1600 × 900", w: 1600, h: 900 },
  { id: "li-banner", label: "LinkedIn banner", sub: "1584 × 396", w: 1584, h: 396 },
  // §328
  { id: "yt-thumb", label: "YouTube thumbnail", sub: "1280 × 720", w: 1280, h: 720 },
  { id: "pin", label: "Pinterest pin", sub: "1000 × 1500", w: 1000, h: 1500 },
  { id: "fb-cover", label: "Facebook cover", sub: "1640 × 624", w: 1640, h: 624 },
];

export function sizeById(id: string): CanvasSize {
  return CANVAS_SIZES.find((s) => s.id === id) ?? CANVAS_SIZES[0];
}

// ── ids / factories ──────────────────────────────────────────────────────────
let seq = 0;
export function newLayerId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}-${Date.now().toString(36)}`;
}

const baseDefaults = (over: Partial<LayerBase>): LayerBase => ({
  id: newLayerId("l"),
  name: "Layer",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  rotation: 0,
  opacity: 100,
  locked: false,
  ...over,
});

export function makeText(over: Partial<TextLayer> = {}): TextLayer {
  return {
    ...baseDefaults({ name: "Text", w: 600, h: 120, ...over }),
    type: "text",
    text: over.text ?? "Double-click to edit",
    font: over.font ?? "sans",
    sizePx: over.sizePx ?? 64,
    weight: over.weight ?? 600,
    color: over.color ?? "#FFFFFF",
    align: over.align ?? "left",
    lineHeight: over.lineHeight ?? 1.1,
    letterSpacing: over.letterSpacing ?? 0,
    uppercase: over.uppercase ?? false,
    shadow: over.shadow ?? false,
  };
}

export function makeImage(src: string, over: Partial<ImageLayer> = {}): ImageLayer {
  return {
    ...baseDefaults({ name: "Image", w: 520, h: 520, ...over }),
    type: "image",
    src,
    radius: over.radius ?? 0,
    fit: over.fit ?? "cover",
    ...(over.brandLogo ? { brandLogo: true } : {}),
  };
}

export function makeShape(over: Partial<ShapeLayer> = {}): ShapeLayer {
  return {
    ...baseDefaults({ name: "Shape", w: 360, h: 360, ...over }),
    type: "shape",
    shape: over.shape ?? "rect",
    fill: over.fill ?? { kind: "solid", color: "#3B82F6" },
    radius: over.radius ?? 24,
    stroke: over.stroke ?? { on: false, color: "#FFFFFF", width: 4 },
  };
}

// ── Brand helpers for templates ────────────────────────────────────────────────
// The muted on-background colour the templates use — a translucent tint of the on-dark ink.
export function mutedFor(brand: StudioBrand): string {
  return brand.colors.onDark === "#FFFFFF" ? "rgba(255,255,255,0.6)" : "rgba(17,17,20,0.6)";
}

// A template reads the active brand so its seeded layers are on-brand from the first click.
function ink(brand: StudioBrand): { bg: Fill; onBg: string; muted: string; accent: string; accentText: string } {
  const accent = brand.colors.accent;
  return {
    bg: { kind: "solid", color: brand.colors.primary },
    onBg: brand.colors.onDark,
    muted: mutedFor(brand),
    accent,
    // Small text in the accent only where the accent reads on the ground; else the light ink (§300).
    accentText: contrastRatio(accent, brand.colors.primary) >= AA_NORMAL ? accent : brand.colors.onDark,
  };
}
const displayFont = (b: StudioBrand) => b.fontIds.display;
const bodyFont = (b: StudioBrand) => b.fontIds.body;
const monoFont = (b: StudioBrand) => b.fontIds.mono;

/** Every logo the brand's design system offers: the primary mark, then any extra lockups (by src, no repeats). */
export function brandLogoOptions(brand: StudioBrand): { label: string; dataUrl: string }[] {
  const out: { label: string; dataUrl: string }[] = [];
  const seen = new Set<string>();
  const add = (label: string, dataUrl: string | null) => {
    if (dataUrl && !seen.has(dataUrl)) {
      out.push({ label, dataUrl });
      seen.add(dataUrl);
    }
  };
  add("Primary", brand.logo.dataUrl);
  brand.logo.assets.forEach((a, i) => add(a.label || `Logo ${i + 2}`, a.dataUrl));
  return out;
}

/** The brand's primary logo as an image layer, if one is available (export-safe src). */
function brandLogoLayer(brand: StudioBrand, w: number, h: number): ImageLayer | null {
  if (!brand.logo.dataUrl) return null;
  const lw = Math.round(w * 0.2);
  return makeImage(brand.logo.dataUrl, {
    name: "Logo",
    x: Math.round(w * 0.08),
    y: Math.round(h * 0.08),
    w: lw,
    h: Math.round(lw * 0.4),
    fit: "contain",
    brandLogo: true,
  });
}

// ── Templates ──────────────────────────────────────────────────────────────────
export interface CanvasTemplate {
  id: string;
  label: string;
  hint: string;
  build: (brand: StudioBrand, w: number, h: number) => CanvasDoc;
}

const pad = (w: number) => Math.round(w * 0.08);

export const CANVAS_TEMPLATES: CanvasTemplate[] = [
  {
    id: "blank",
    label: "Blank",
    hint: "Start from nothing",
    build: (brand) => ({ sizeId: "", background: ink(brand).bg, layers: [] }),
  },
  {
    id: "title",
    label: "Title",
    hint: "Eyebrow + big headline",
    build: (brand, w, h) => {
      const t = ink(brand);
      const p = pad(w);
      const layers: Layer[] = [
        makeText({
          name: "Eyebrow",
          text: "CASE STUDY",
          font: monoFont(brand),
          sizePx: Math.round(w * 0.022),
          weight: 600,
          color: t.accentText,
          letterSpacing: 0.18,
          uppercase: true,
          x: p,
          y: Math.round(h * 0.52),
          w: w - p * 2,
          h: Math.round(w * 0.04),
        }),
        makeText({
          name: "Headline",
          text: "A headline that\ncarries the whole slide.",
          font: displayFont(brand),
          sizePx: Math.round(w * 0.085),
          weight: brand.fontWeights.display,
          color: t.onBg,
          lineHeight: 1.02,
          x: p,
          y: Math.round(h * 0.58),
          w: w - p * 2,
          h: Math.round(h * 0.3),
        }),
      ];
      const logo = brandLogoLayer(brand, w, h);
      if (logo) layers.unshift(logo);
      return { sizeId: "", background: t.bg, layers };
    },
  },
  {
    id: "quote",
    label: "Quote",
    hint: "Pull-quote + attribution",
    build: (brand, w, h) => {
      const t = ink(brand);
      const p = pad(w);
      const layers: Layer[] = [
        makeText({
          name: "Quote",
          text: "“The work didn't just ship — it moved the number we cared about.”",
          font: displayFont(brand),
          sizePx: Math.round(w * 0.06),
          weight: brand.fontWeights.display,
          color: t.onBg,
          lineHeight: 1.12,
          x: p,
          y: Math.round(h * 0.26),
          w: w - p * 2,
          h: Math.round(h * 0.4),
        }),
        makeText({
          name: "Attribution",
          text: "— Name, Role",
          font: monoFont(brand),
          sizePx: Math.round(w * 0.024),
          weight: 500,
          color: t.muted,
          letterSpacing: 0.08,
          uppercase: true,
          x: p,
          y: Math.round(h * 0.7),
          w: w - p * 2,
          h: Math.round(w * 0.05),
        }),
      ];
      const logo = brandLogoLayer(brand, w, h);
      if (logo) layers.unshift(logo);
      return { sizeId: "", background: t.bg, layers };
    },
  },
  {
    id: "feature",
    label: "Feature",
    hint: "Headline, body + image",
    build: (brand, w, h) => {
      const t = ink(brand);
      const p = pad(w);
      const half = Math.round(h * 0.46);
      // The body follows the headline (two lines' room) rather than a fixed share of the height,
      // so the two never overlap whatever the size (§300).
      const headSize = Math.round(w * 0.06);
      const headY = half + p * 2;
      const headH = Math.round(headSize * 1.04 * 2);
      const bodySize = Math.round(w * 0.03);
      const layers: Layer[] = [
        makeShape({
          name: "Image area",
          shape: "rect",
          fill: { kind: "solid", color: brand.colors.neutralLight },
          radius: Math.round(w * 0.03),
          x: p,
          y: p,
          w: w - p * 2,
          h: half,
          opacity: 100,
        }),
        makeText({
          name: "Headline",
          text: "The feature, named plainly.",
          font: displayFont(brand),
          sizePx: headSize,
          weight: brand.fontWeights.display,
          color: t.onBg,
          lineHeight: 1.04,
          x: p,
          y: headY,
          w: w - p * 2,
          h: headH,
        }),
        makeText({
          name: "Body",
          text: "One or two sentences of supporting copy that explains what it is and why it matters.",
          font: bodyFont(brand),
          sizePx: bodySize,
          weight: 400,
          color: t.muted,
          lineHeight: 1.4,
          x: p,
          y: headY + headH + Math.round(p * 0.4),
          w: w - p * 2,
          h: Math.round(bodySize * 1.4 * 3),
        }),
      ];
      return { sizeId: "", background: t.bg, layers };
    },
  },
  {
    id: "stat",
    label: "Stat",
    hint: "Big number + label",
    build: (brand, w, h) => {
      const t = ink(brand);
      const p = pad(w);
      const layers: Layer[] = [
        makeText({
          name: "Number",
          text: "10,000+",
          font: displayFont(brand),
          sizePx: Math.round(w * 0.18),
          weight: brand.fontWeights.display,
          color: t.accent,
          align: "center",
          lineHeight: 1,
          x: p,
          y: Math.round(h * 0.32),
          w: w - p * 2,
          h: Math.round(w * 0.2),
        }),
        makeText({
          name: "Label",
          text: "PAYING MEMBERS IN THE FIRST YEAR",
          font: monoFont(brand),
          sizePx: Math.round(w * 0.026),
          weight: 600,
          color: t.muted,
          align: "center",
          letterSpacing: 0.14,
          uppercase: true,
          x: p,
          y: Math.round(h * 0.56),
          w: w - p * 2,
          h: Math.round(w * 0.06),
        }),
      ];
      const logo = brandLogoLayer(brand, w, h);
      if (logo) layers.unshift(logo);
      return { sizeId: "", background: t.bg, layers };
    },
  },
  {
    id: "cta",
    label: "Call to action",
    hint: "Headline + button",
    build: (brand, w, h) => {
      const t = ink(brand);
      const p = pad(w);
      const btnW = Math.round(w * 0.42);
      const btnH = Math.round(h * 0.08);
      // The label must read on the button (§300): the first brand colour that does, else the light
      // ink walked until it does. Gitwork's white on its blue is 3.7:1, its navy 4.9:1.
      const onAccent = [brand.colors.onDark, brand.colors.primary, brand.colors.ink].find((c) => contrastRatio(c, t.accent) >= AA_NORMAL) ?? ensureContrast(brand.colors.onDark, t.accent, AA_NORMAL);
      const layers: Layer[] = [
        makeText({
          name: "Headline",
          text: "Ready when you are.",
          font: displayFont(brand),
          sizePx: Math.round(w * 0.075),
          weight: brand.fontWeights.display,
          color: t.onBg,
          lineHeight: 1.04,
          x: p,
          y: Math.round(h * 0.34),
          w: w - p * 2,
          h: Math.round(h * 0.2),
        }),
        makeShape({
          name: "Button",
          shape: "rect",
          fill: { kind: "solid", color: t.accent },
          radius: Math.round(btnH / 2),
          x: p,
          y: Math.round(h * 0.6),
          w: btnW,
          h: btnH,
        }),
        makeText({
          name: "Button text",
          text: "Book a call",
          font: bodyFont(brand),
          sizePx: Math.round(w * 0.028),
          weight: 600,
          color: onAccent,
          align: "center",
          x: p,
          y: Math.round(h * 0.6 + btnH * 0.28),
          w: btnW,
          h: Math.round(btnH * 0.5),
        }),
      ];
      const logo = brandLogoLayer(brand, w, h);
      if (logo) layers.unshift(logo);
      return { sizeId: "", background: t.bg, layers };
    },
  },
];

export function templateById(id: string): CanvasTemplate {
  return CANVAS_TEMPLATES.find((t) => t.id === id) ?? CANVAS_TEMPLATES[0];
}

// ── Re-skin: carry a document onto a new brand ──────────────────────────────────
// Switching the brand should restyle the canvas the way the templates would have — colours, fonts
// and the logo — WITHOUT discarding the user's text, positions or their own custom choices. So this
// remaps only the exact values a template bakes in: any layer colour/font/fill that still equals the
// OLD brand's role is moved to the NEW brand's equivalent; everything else is left alone. The logo is
// carried by its `brandLogo` tag (absolute), so it still swaps when a new brand's logo loads a beat
// after its colours. Pure + idempotent: re-running with from===to is a no-op.
interface BrandRoles {
  bg: string;
  onBg: string;
  accent: string;
  muted: string;
  neutralLight: string;
  display: string;
  body: string;
  mono: string;
  displayWeight: number;
  logo: string | null;
}
function rolesOf(b: StudioBrand): BrandRoles {
  return {
    bg: b.colors.primary,
    onBg: b.colors.onDark,
    accent: b.colors.accent,
    muted: mutedFor(b),
    neutralLight: b.colors.neutralLight,
    display: b.fontIds.display,
    body: b.fontIds.body,
    mono: b.fontIds.mono,
    displayWeight: b.fontWeights.display,
    logo: b.logo.dataUrl || null,
  };
}
const sameColor = (a: string | undefined, b: string | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

export function reskinDoc(doc: CanvasDoc, from: StudioBrand, to: StudioBrand): CanvasDoc {
  const f = rolesOf(from);
  const t = rolesOf(to);

  const remapColor = (c: string): string => {
    if (sameColor(c, f.bg)) return t.bg; // e.g. a button label in the brand's ground colour
    if (sameColor(c, f.onBg)) return t.onBg;
    if (sameColor(c, f.accent)) return t.accent;
    if (sameColor(c, f.muted)) return t.muted;
    if (sameColor(c, f.neutralLight)) return t.neutralLight;
    return c;
  };
  const remapFont = (id: string): { font: string; wasDisplay: boolean } => {
    if (id === f.display) return { font: t.display, wasDisplay: true };
    if (id === f.body) return { font: t.body, wasDisplay: false };
    if (id === f.mono) return { font: t.mono, wasDisplay: false };
    return { font: id, wasDisplay: false };
  };

  let changed = false;

  const background: Fill =
    doc.background.kind === "solid" && sameColor(doc.background.color, f.bg) && !sameColor(doc.background.color, t.bg)
      ? ((changed = true), { kind: "solid", color: t.bg })
      : doc.background;

  const layers = doc.layers.map((l): Layer => {
    if (l.type === "text") {
      const fr = remapFont(l.font);
      const color = remapColor(l.color);
      const weight = fr.wasDisplay && l.weight === f.displayWeight ? t.displayWeight : l.weight;
      if (color !== l.color || fr.font !== l.font || weight !== l.weight) {
        changed = true;
        return { ...l, color, font: fr.font, weight };
      }
      return l;
    }
    if (l.type === "shape") {
      if (l.fill.kind === "solid") {
        const color = remapColor(l.fill.color);
        if (color !== l.fill.color) {
          changed = true;
          return { ...l, fill: { ...l.fill, color } };
        }
      }
      return l;
    }
    // image: the brand logo (tagged, or — for pre-tag docs — one still holding the old brand's logo)
    const isLogo = l.brandLogo === true || (!!f.logo && l.src === f.logo);
    if (isLogo) {
      const src = t.logo ?? l.src;
      if (src !== l.src || l.brandLogo !== true) {
        changed = true;
        return { ...l, src, brandLogo: true };
      }
    }
    return l;
  });

  return changed ? { ...doc, background, layers } : doc;
}

/** Build a doc from a template at a chosen size, stamping the sizeId in. */
// Resolve a layer's font id to a CSS font-family stack (bundled or brand-registered).
export { fontStack };

export const STORAGE_KEY_CANVAS = "gitwork.studio.canvas.v1";
