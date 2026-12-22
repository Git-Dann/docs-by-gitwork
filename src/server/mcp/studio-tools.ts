/**
 * Studio over MCP (§407): the three kinds of saved Studio design (Canvas, App Screenshots, App
 * Icons), the brands they are drawn in, and the checks the Studio page runs before a download.
 *
 * Everything goes through the same store the Studio page saves to (studio-templates.ts), so a design
 * made here opens in Studio under its client, and one made in Studio can be read and changed here.
 * Rules are the page's: the `studio` permission, the caller's workspace, and access to the client.
 *
 * What it cannot do is draw. Downloads (PNG, JPEG, the icon sets, the store zip) are rendered in the
 * browser, so every tool that makes or changes a design says to open Studio to download it.
 *
 * ⚠️ Pictures. A design can carry uploaded pictures as data: URIs, and every MCP reply strips data:
 * URIs (tool-kit.ts). So a design read here shows `[image]` where a picture is, and a design written
 * back with `[image]` (or null) in the same place keeps the picture it had. Arrays of things with an
 * `id` are matched by id, so moving a layer doesn't lose its picture. New pictures are https links,
 * served through Studio's own image proxy so the download can draw them.
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { EffectiveUser } from "@/server/auth/effective-user";
import {
  createStudioTemplate,
  deleteStudioTemplate,
  getStudioTemplate,
  listStudioDesigns,
  STUDIO_KINDS,
  updateStudioTemplate,
  StudioDesignConflictError,
  type StudioDesignDTO,
  type StudioKind,
} from "@/server/studio-templates";
import { listStudioBrands, studioBrandForClientId } from "@/server/studio-brand";
import { brandBackgroundSwatches, onColor, type StudioBrand } from "@/components/studio/brand-core";
import {
  CANVAS_SIZES,
  CANVAS_TEMPLATES,
  makeImage,
  makeShape,
  makeText,
  reskinDoc,
  sizeById,
  type CanvasDoc,
  type ImageLayer,
  type Layer,
  type ShapeLayer,
  type TextLayer,
} from "@/components/studio/canvas/model";
import { buildDoc } from "@/components/studio/canvas/build";
import { adaptDoc } from "@/components/studio/canvas/resize";
import { brandChecks } from "@/components/studio/canvas/brand-checks";
import {
  BACKGROUND_PRESETS,
  CANVAS_PRESETS,
  DEFAULT_SCREENSHOT_STATE,
  DEVICES,
  FONT_OPTIONS,
  LAYOUT_PRESETS,
  fillBase,
  fontStack,
  layoutById,
  newTextLayer,
  type DeviceId,
  type Fill,
  type LayoutId,
  type ScreenshotState,
} from "@/components/studio/screenshots/config";
import { storeChecks } from "@/components/studio/screenshots/checks";
import { STORE_LANGUAGES, languageLabel } from "@/components/studio/screenshots/i18n";
import { DARK_ART_MODES, DEFAULT_ICON_STATE, SHAPES, type DarkArtMode, type IconState, type ShapeId } from "@/components/studio/icons/config";
import type { ToolCallResult, ToolDef } from "@/server/mcp/tool-kit";

type ResolveClient = (user: EffectiveUser, input: string) => Promise<{ id: string; slug: string; name: string }>;

export interface StudioToolDeps {
  textResult: (payload: unknown, summary?: string) => ToolCallResult;
  resolveClient: ResolveClient;
}

const OPEN_STUDIO = "Open Studio (/app/studio), pick the client, and find it under Templates (Canvas) or Saved (App Screenshots, App Icons) to download it.";
const IMAGE = "[image]";
const HOUSE = /^(house|gitwork|none|our own|own|workspace)$/i;

// ── Pictures in and out ──────────────────────────────────────────────────────────────────────────

/** A picture a design can draw and download: a data: URI as it is, a web link through Studio's image proxy. */
export function studioImageSrc(input: string): string {
  const s = input.trim();
  if (/^data:image\//i.test(s)) return s;
  if (/^https?:\/\//i.test(s)) return `/api/studio/image-proxy?url=${encodeURIComponent(s)}`;
  if (s.startsWith("/api/studio/image-proxy?url=")) return s;
  throw new Error("A picture is an https:// link or a data:image/… URI.");
}

/** A design with every data: URI swapped for `[image]`, so a reply says where the pictures are. */
export function maskImages(value: unknown): unknown {
  if (typeof value === "string") return value.startsWith("data:") ? IMAGE : value;
  if (Array.isArray(value)) return value.map(maskImages);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskImages(v)]));
  return value;
}

const keyOf = (v: unknown, i: number) => (v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string" ? `#${(v as { id: string }).id}` : String(i));

function indexStrings(value: unknown, path: string, out: Map<string, string>): void {
  if (typeof value === "string") out.set(path, value);
  else if (Array.isArray(value)) value.forEach((v, i) => indexStrings(v, `${path}/${keyOf(v, i)}`, out));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) indexStrings(v, `${path}/${k}`, out);
}

/**
 * Put back the pictures a design written over MCP could not carry: `[image]` (or a null where the
 * saved design had a data: URI) becomes the saved picture at the same place. A `[image]` with no
 * saved picture behind it is refused rather than saved as a broken picture.
 */
export function restoreImages(incoming: unknown, saved: unknown): unknown {
  const prev = new Map<string, string>();
  indexStrings(saved, "", prev);
  const walk = (v: unknown, path: string): unknown => {
    if (v === IMAGE || v === null) {
      const p = prev.get(path);
      if (p && p.startsWith("data:")) return p;
      if (v === IMAGE) throw new Error(`There is no saved picture at ${path || "the top"} to keep. Give an https:// link instead of "${IMAGE}".`);
      return v;
    }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${path}/${keyOf(x, i)}`));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, `${path}/${k}`)]));
    return v;
  };
  return walk(incoming, "");
}

// ── Small helpers ────────────────────────────────────────────────────────────────────────────────

const rid = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

async function clientFor(deps: StudioToolDeps, user: EffectiveUser, input: string | undefined | null): Promise<{ id: string; slug: string; name: string } | null> {
  if (!input || HOUSE.test(input.trim())) return null;
  return deps.resolveClient(user, input);
}

/** A colour: hex, rgb()/rgba(), or a brand role (primary, accent, ink, onDark, neutralLight, neutralDark). */
export function colourOf(input: string, brand: StudioBrand): string {
  const s = input.trim();
  const roles: Record<string, string> = {
    primary: brand.colors.primary,
    accent: brand.colors.accent,
    ink: brand.colors.ink,
    ondark: brand.colors.onDark,
    "on-dark": brand.colors.onDark,
    neutrallight: brand.colors.neutralLight,
    light: brand.colors.neutralLight,
    neutraldark: brand.colors.neutralDark,
    dark: brand.colors.neutralDark,
    white: "#FFFFFF",
    black: "#000000",
  };
  const role = roles[s.toLowerCase().replace(/\s+/g, "")];
  if (role) return role;
  if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s) || /^rgba?\([\d\s.,%]+\)$/i.test(s)) return s;
  throw new Error(`"${input}" isn't a colour. Use a hex like #0A1533, rgba(…), or a brand role: primary, accent, ink, onDark, neutralLight, neutralDark.`);
}

/** A font: a Studio font id or name, or the brand's display / body / mono. */
export function fontOf(input: string, brand: StudioBrand): string {
  const s = input.trim().toLowerCase();
  if (s === "display" || s === "heading") return brand.fontIds.display;
  if (s === "body" || s === "text") return brand.fontIds.body;
  if (s === "mono") return brand.fontIds.mono;
  if (/^brand-(display|body|mono)$/.test(s)) return s;
  const f = FONT_OPTIONS.find((o) => o.id.toLowerCase() === s || o.label.toLowerCase() === s);
  if (!f) throw new Error(`No Studio font "${input}". Use display, body or mono (the brand's), or one of: ${FONT_OPTIONS.map((o) => o.label).join(", ")}.`);
  return f.id;
}

const fillInput = z
  .object({
    color: z.string().max(60).optional(),
    preset: z.string().max(40).optional(),
    gradient: z
      .object({
        colors: z.array(z.string().max(60)).min(2).max(5),
        angle: z.number().min(0).max(360).optional(),
        radial: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
type FillInput = z.infer<typeof fillInput>;

const FILL_SCHEMA = {
  type: "object",
  description:
    "A background: { color } (hex, rgba() or a brand role), { gradient: { colors: [2–5], angle?, radial? } }, or { preset } (navy, blue, cream, purple, graphite, white, or the brand's: primary, primary-dark, accent-glow, light).",
  properties: {
    color: { type: "string" },
    preset: { type: "string" },
    gradient: {
      type: "object",
      properties: { colors: { type: "array", items: { type: "string" } }, angle: { type: "number" }, radial: { type: "boolean" } },
      required: ["colors"],
    },
  },
};

export function fillOf(input: FillInput, brand: StudioBrand): Fill {
  if (input.preset) {
    const p = input.preset.trim().toLowerCase();
    const brandish: Record<string, number> = { primary: 0, "primary-dark": 1, "primary → dark": 1, "accent-glow": 2, light: 3 };
    if (p in brandish) return clone(brandBackgroundSwatches(brand)[brandish[p]].fill);
    const preset = BACKGROUND_PRESETS.find((b) => b.id === p || b.label.toLowerCase() === p);
    if (!preset) throw new Error(`No background preset "${input.preset}".`);
    return clone(preset.theme.fill);
  }
  if (input.gradient) {
    const colors = input.gradient.colors.map((c) => colourOf(c, brand));
    const stops = colors.map((color, i) => ({ color, at: Math.round((i / (colors.length - 1)) * 100) }));
    return input.gradient.radial ? { kind: "radial", shape: "circle", stops } : { kind: "linear", angle: input.gradient.angle ?? 160, stops };
  }
  if (input.color) return { kind: "solid", color: colourOf(input.color, brand) };
  throw new Error("A background needs a color, a gradient or a preset.");
}

function fillText(f: Fill): string {
  return f.kind === "solid" ? f.color : `${f.kind} ${f.stops.map((s) => s.color).join(" → ")}`;
}

// ── Reading a design ─────────────────────────────────────────────────────────────────────────────

function isCanvas(doc: unknown): doc is CanvasDoc {
  return !!doc && typeof doc === "object" && Array.isArray((doc as CanvasDoc).layers) && typeof (doc as CanvasDoc).sizeId === "string";
}

function layerSummary(l: Layer) {
  const base = { id: l.id, type: l.type, name: l.name, x: l.x, y: l.y, w: l.w, h: l.h, ...(l.rotation ? { rotation: l.rotation } : {}), ...(l.hidden ? { hidden: true } : {}), ...(l.locked ? { locked: true } : {}) };
  if (l.type === "text") return { ...base, text: l.text, font: l.font, sizePx: l.sizePx, weight: l.weight, color: l.color, align: l.align, ...(l.highlight ? { highlight: l.highlight } : {}) };
  if (l.type === "shape") return { ...base, shape: l.shape, fill: fillText(l.fill), ...(l.stroke.on ? { stroke: l.stroke } : {}) };
  return { ...base, picture: l.src.startsWith("data:") ? "uploaded" : l.src, fit: l.fit, ...(l.brandLogo ? { brandLogo: true } : {}) };
}

export function summariseDesign(kind: StudioKind, doc: unknown) {
  if (kind === "canvas" && isCanvas(doc)) {
    const size = sizeById(doc.sizeId);
    return { size: `${size.label} (${size.w} × ${size.h})`, sizeId: size.id, background: fillText(doc.background), layers: doc.layers.map(layerSummary) };
  }
  if (kind === "screenshots") {
    const s = { ...DEFAULT_SCREENSHOT_STATE, ...(doc as Partial<ScreenshotState>) };
    return {
      targets: s.targets.map((t) => CANVAS_PRESETS.find((c) => c.id === t)?.label ?? t),
      device: s.device,
      layout: layoutById(s.layout).label,
      background: fillText(s.background.fill),
      panorama: s.panorama,
      languages: s.languages.map(languageLabel),
      scenes: s.scenes.map((sc, i) => ({
        scene: i + 1,
        id: sc.id,
        screenshot: sc.screenImage ? "added" : "none yet",
        headlines: sc.texts.map((t) => ({ id: t.id, text: t.text, ...(t.i18n && Object.keys(t.i18n).length ? { translations: t.i18n } : {}) })),
        ...(sc.bgOverride ? { background: fillText(sc.bgOverride.fill) } : {}),
      })),
    };
  }
  if (kind === "icons") {
    const s = { ...DEFAULT_ICON_STATE, ...(doc as Partial<IconState>) };
    return {
      appName: s.appName,
      artwork: s.foreground ? "added" : "none yet",
      artworkScale: `${s.fgScale}%`,
      light: fillText(s.light.fill),
      dark: fillText(s.dark.fill),
      darkArtwork: s.darkArt.mode,
      tinted: s.tinted,
      platforms: Object.entries(s.platforms).filter(([, on]) => on).map(([p]) => p),
      previewShape: s.previewShape,
    };
  }
  return {};
}

function designOut(d: StudioDesignDTO, withDoc: boolean) {
  return {
    id: d.id,
    name: d.name,
    kind: d.kind,
    client: d.clientName ?? "House brand",
    ...(d.clientSlug ? { clientSlug: d.clientSlug } : {}),
    by: d.createdByName,
    updatedAt: d.updatedAt,
    ...summariseDesign(d.kind, d.doc),
    ...(withDoc ? { doc: maskImages(d.doc) } : {}),
  };
}

/** A design by id, or by name (in one client when given, else anywhere this person can see). */
async function findDesign(deps: StudioToolDeps, user: EffectiveUser, input: string, client?: string): Promise<StudioDesignDTO> {
  const s = input.trim();
  if (/^c[a-z0-9]{20,}$/i.test(s)) return getStudioTemplate(user, s);
  const c = await clientFor(deps, user, client);
  const all = await listStudioDesigns(user, c || client ? { clientSlug: c?.slug ?? null } : { clientSlug: null, allClients: true });
  const q = s.toLowerCase();
  const exact = all.filter((d) => d.name.toLowerCase() === q);
  const pool = exact.length ? exact : all.filter((d) => d.name.toLowerCase().includes(q));
  if (pool.length === 0) throw new Error(`No Studio design matches "${input}".`);
  if (pool.length > 1) throw new Error(`"${input}" could be ${pool.slice(0, 8).map((d) => `${d.name} (${d.kind}, ${d.clientName ?? "house"})`).join("; ")}. Say which one, or give its id.`);
  return getStudioTemplate(user, pool[0].id);
}

async function canvasOf(deps: StudioToolDeps, user: EffectiveUser, input: string): Promise<{ design: StudioDesignDTO; doc: CanvasDoc; brand: StudioBrand }> {
  const design = await findDesign(deps, user, input);
  if (design.kind !== "canvas" || !isCanvas(design.doc)) throw new Error(`"${design.name}" is a ${design.kind} design, not a Canvas design.`);
  const { brand } = await studioBrandForClientId(user, design.clientId);
  return { design, doc: clone(design.doc), brand };
}

function checksFor(kind: StudioKind, doc: unknown, brand: StudioBrand): { level: "error" | "warn"; text: string; layerId?: string | null }[] {
  if (kind === "canvas" && isCanvas(doc)) {
    return brandChecks(doc, sizeById(doc.sizeId), brand).map((c) => ({ level: "warn" as const, text: c.text, layerId: c.layerId }));
  }
  if (kind === "screenshots") return storeChecks({ ...DEFAULT_SCREENSHOT_STATE, ...(doc as Partial<ScreenshotState>) });
  if (kind === "icons") {
    const s = { ...DEFAULT_ICON_STATE, ...(doc as Partial<IconState>) };
    const out: { level: "error" | "warn"; text: string }[] = [];
    if (!s.foreground) out.push({ level: "error", text: "There is no artwork yet. Add a transparent PNG or SVG, 1024 × 1024 or larger." });
    if (!Object.values(s.platforms).some(Boolean)) out.push({ level: "error", text: "No platform is ticked, so the download would be empty." });
    if (s.darkArt.mode === "upload" && !s.darkArt.image) out.push({ level: "warn", text: "Dark mode is set to separate artwork, but none has been added." });
    if (s.appName.trim().length > 12) out.push({ level: "warn", text: `"${s.appName}" is long for a home screen label; it will be cut short under the icon.` });
    return out;
  }
  return [];
}

function savedResult(deps: StudioToolDeps, d: StudioDesignDTO, verb: string, brand?: StudioBrand) {
  const checks = brand ? checksFor(d.kind, d.doc, brand) : [];
  return deps.textResult(
    { ...designOut(d, false), ...(brand ? { checks: checks.length ? checks : "Nothing to fix." } : {}) },
    `${verb} "${d.name}" (${d.kind}) for ${d.clientName ?? "the house brand"}. ${OPEN_STUDIO}`,
  );
}

// ── Canvas layer edits ───────────────────────────────────────────────────────────────────────────

const layerChanges = z
  .object({
    text: z.string().max(2000).optional(),
    name: z.string().max(80).optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    w: z.number().positive().optional(),
    h: z.number().positive().optional(),
    rotation: z.number().min(-360).max(360).optional(),
    opacity: z.number().min(0).max(100).optional(),
    hidden: z.boolean().optional(),
    locked: z.boolean().optional(),
    flipX: z.boolean().optional(),
    flipY: z.boolean().optional(),
    font: z.string().max(60).optional(),
    sizePx: z.number().min(6).max(1000).optional(),
    weight: z.number().int().min(100).max(900).optional(),
    color: z.string().max(60).optional(),
    align: z.enum(["left", "center", "right", "justify"]).optional(),
    lineHeight: z.number().min(0.5).max(4).optional(),
    letterSpacing: z.number().min(-0.5).max(2).optional(),
    uppercase: z.boolean().optional(),
    shadow: z.boolean().optional(),
    highlight: z.string().max(60).nullable().optional(),
    imageUrl: z.string().max(4_000_000).optional(),
    fit: z.enum(["cover", "contain"]).optional(),
    mask: z.enum(["none", "circle"]).optional(),
    radius: z.number().min(0).max(2000).optional(),
    shape: z.enum(["rect", "ellipse"]).optional(),
    fill: fillInput.optional(),
    stroke: z.object({ on: z.boolean(), color: z.string().max(60).optional(), width: z.number().min(0).max(200).optional() }).strict().optional(),
  })
  .strict();
type LayerChanges = z.infer<typeof layerChanges>;

const LAYER_CHANGE_SCHEMA = {
  type: "object",
  description:
    "Only what changes. Any layer: name, x, y, w, h (design px), rotation, opacity (0–100), hidden, locked, flipX, flipY. Text: text, font (display/body/mono or a font name), sizePx, weight, color, align, lineHeight, letterSpacing, uppercase, shadow, highlight (a colour, null clears). Picture: imageUrl, fit (cover/contain), mask (none/circle), radius. Shape: shape (rect/ellipse), fill (a background object), radius, stroke { on, color, width }.",
  properties: {
    text: { type: "string" }, name: { type: "string" }, x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" },
    rotation: { type: "number" }, opacity: { type: "number" }, hidden: { type: "boolean" }, locked: { type: "boolean" }, flipX: { type: "boolean" }, flipY: { type: "boolean" },
    font: { type: "string" }, sizePx: { type: "number" }, weight: { type: "number" }, color: { type: "string" },
    align: { type: "string", enum: ["left", "center", "right", "justify"] }, lineHeight: { type: "number" }, letterSpacing: { type: "number" },
    uppercase: { type: "boolean" }, shadow: { type: "boolean" }, highlight: { type: ["string", "null"] },
    imageUrl: { type: "string" }, fit: { type: "string", enum: ["cover", "contain"] }, mask: { type: "string", enum: ["none", "circle"] }, radius: { type: "number" },
    shape: { type: "string", enum: ["rect", "ellipse"] }, fill: FILL_SCHEMA,
    stroke: { type: "object", properties: { on: { type: "boolean" }, color: { type: "string" }, width: { type: "number" } }, required: ["on"] },
  },
};

/** A layer with the changes applied. Fields that don't belong to its type are named in `ignored`. */
export function applyLayerChanges(l: Layer, c: LayerChanges, brand: StudioBrand): { layer: Layer; ignored: string[] } {
  const ignored: string[] = [];
  const next: Layer = { ...l };
  const common = ["name", "x", "y", "w", "h", "rotation", "opacity", "hidden", "locked", "flipX", "flipY"] as const;
  for (const k of common) if (c[k] !== undefined) (next as unknown as Record<string, unknown>)[k] = c[k];
  if (c.name !== undefined) next.customName = true;
  const textOnly = ["text", "font", "sizePx", "weight", "align", "lineHeight", "letterSpacing", "uppercase", "shadow", "highlight"] as const;
  const imageOnly = ["imageUrl", "fit", "mask"] as const;
  const shapeOnly = ["shape", "fill", "stroke"] as const;
  if (next.type === "text") {
    const t = next as TextLayer;
    if (c.text !== undefined) {
      t.text = c.text;
      if (!t.customName) t.name = c.text.trim().slice(0, 40) || "Text";
    }
    if (c.font !== undefined) t.font = fontOf(c.font, brand);
    if (c.sizePx !== undefined) t.sizePx = c.sizePx;
    if (c.weight !== undefined) t.weight = c.weight;
    if (c.color !== undefined) t.color = colourOf(c.color, brand);
    if (c.align !== undefined) t.align = c.align;
    if (c.lineHeight !== undefined) t.lineHeight = c.lineHeight;
    if (c.letterSpacing !== undefined) t.letterSpacing = c.letterSpacing;
    if (c.uppercase !== undefined) t.uppercase = c.uppercase;
    if (c.shadow !== undefined) t.shadow = c.shadow;
    if (c.highlight !== undefined) t.highlight = c.highlight === null ? null : colourOf(c.highlight, brand);
    for (const k of [...imageOnly, ...shapeOnly, "radius"] as const) if (c[k] !== undefined) ignored.push(k);
  } else if (next.type === "image") {
    const im = next as ImageLayer;
    if (c.imageUrl !== undefined) {
      im.src = studioImageSrc(c.imageUrl);
      delete im.brandLogo;
    }
    if (c.fit !== undefined) im.fit = c.fit;
    if (c.mask !== undefined) im.mask = c.mask;
    if (c.radius !== undefined) im.radius = c.radius;
    for (const k of [...textOnly, ...shapeOnly, "color"] as const) if (c[k] !== undefined) ignored.push(k);
  } else {
    const sh = next as ShapeLayer;
    if (c.shape !== undefined) sh.shape = c.shape;
    if (c.fill !== undefined) sh.fill = fillOf(c.fill, brand);
    else if (c.color !== undefined) sh.fill = { kind: "solid", color: colourOf(c.color, brand) };
    if (c.radius !== undefined) sh.radius = c.radius;
    if (c.stroke !== undefined)
      sh.stroke = { on: c.stroke.on, color: c.stroke.color ? colourOf(c.stroke.color, brand) : sh.stroke.color, width: c.stroke.width ?? sh.stroke.width };
    for (const k of [...textOnly, ...imageOnly] as const) if (c[k] !== undefined) ignored.push(k);
  }
  return { layer: next, ignored };
}

function findLayer(doc: CanvasDoc, input: string): Layer {
  const q = input.trim().toLowerCase();
  const exact = doc.layers.filter((l) => l.id === input.trim() || l.name.toLowerCase() === q || (l.type === "text" && l.text.trim().toLowerCase() === q));
  if (exact.length === 1) return exact[0];
  const pool = exact.length ? exact : doc.layers.filter((l) => l.name.toLowerCase().includes(q) || (l.type === "text" && l.text.toLowerCase().includes(q)));
  if (pool.length === 1) return pool[0];
  if (!pool.length) throw new Error(`No layer matches "${input}". Layers: ${doc.layers.map((l) => `${l.name} (${l.id})`).join(", ") || "none"}.`);
  throw new Error(`"${input}" could be ${pool.map((l) => `${l.name} (${l.id})`).join(", ")}. Give the layer's id.`);
}

function moveLayer(doc: CanvasDoc, id: string, to: "front" | "back" | "forward" | "backward"): void {
  const i = doc.layers.findIndex((l) => l.id === id);
  if (i < 0) return;
  const [l] = doc.layers.splice(i, 1);
  const j = to === "front" ? doc.layers.length : to === "back" ? 0 : to === "forward" ? Math.min(doc.layers.length, i + 1) : Math.max(0, i - 1);
  doc.layers.splice(j, 0, l);
}

// ── Screenshots and icons ────────────────────────────────────────────────────────────────────────

const TARGET_IDS = CANVAS_PRESETS.map((c) => c.id);
const LAYOUT_IDS = LAYOUT_PRESETS.map((l) => l.id);
const DEVICE_IDS = Object.keys(DEVICES) as DeviceId[];
const LANGUAGE_CODES = STORE_LANGUAGES.map((l) => l.code);

function languageOf(input: string): string {
  const s = input.trim().toLowerCase();
  const l = STORE_LANGUAGES.find((x) => x.code.toLowerCase() === s || x.label.toLowerCase() === s);
  if (!l) throw new Error(`No store language "${input}". Use one of: ${STORE_LANGUAGES.map((x) => `${x.code} (${x.label})`).join(", ")}.`);
  return l.code;
}

function screenshotText(layout: LayoutId, text: string, brand: StudioBrand, bg: Fill, i = 0) {
  const t = newTextLayer(layout, {
    text,
    font: brand.source === "client" ? brand.fontIds.display : "serif-dm",
    weight: brand.source === "client" ? brand.fontWeights.display : 600,
    color: onColor(fillBase(bg)),
  });
  return { ...t, id: rid("t"), yPct: Math.min(92, Math.max(2, t.yPct + i * 14)) };
}

function newShotScene(layout: LayoutId, headline: string, brand: StudioBrand, bg: Fill) {
  return { id: rid("s"), screenImage: null as string | null, texts: [screenshotText(layout, headline, brand, bg)], bgOverride: null };
}

function relayout(state: ScreenshotState, layout: LayoutId): void {
  const zone = layoutById(layout).textZone;
  state.layout = layout;
  state.scenes = state.scenes.map((sc) => ({
    ...sc,
    texts: sc.texts.map((t, i) => ({ ...t, xPct: zone.xPct, yPct: Math.min(92, Math.max(2, zone.yPct + i * 14)), align: zone.align, widthPct: zone.widthPct ?? t.widthPct })),
  }));
}

function sceneAt(state: ScreenshotState, n: number) {
  const sc = state.scenes[n - 1];
  if (!sc) throw new Error(`There is no scene ${n}; this set has ${state.scenes.length}.`);
  return sc;
}

const iconFields = {
  appName: z.string().min(1).max(40).optional(),
  background: fillInput.optional(),
  darkBackground: fillInput.optional(),
  artworkUrl: z.string().max(4_000_000).optional(),
  artworkScale: z.number().min(30).max(100).optional(),
  darkArtwork: z.enum(["same", "invert", "white", "black", "upload"]).optional(),
  darkArtworkUrl: z.string().max(4_000_000).optional(),
  tinted: z.boolean().optional(),
  platforms: z.array(z.enum(["ios", "android", "web", "macos", "watchos"])).optional(),
  previewShape: z.enum(["squircle", "rounded", "circle", "square"]).optional(),
};
const ICON_PROPS = {
  appName: { type: "string", description: "The label under the icon, and the web manifest's name." },
  background: { ...FILL_SCHEMA, description: `Light background. ${FILL_SCHEMA.description}` },
  darkBackground: { ...FILL_SCHEMA, description: "Dark-mode background, same shape." },
  artworkUrl: { type: "string", description: "The artwork: an https:// link to a transparent PNG or SVG (1024 × 1024 or larger), or a data:image URI." },
  artworkScale: { type: "number", description: "Artwork width as a % of the icon, 30–100 (Studio starts at 62)." },
  darkArtwork: { type: "string", enum: ["same", "invert", "white", "black", "upload"], description: "How the artwork shows on dark: as is, inverted, white, black, or separate artwork (darkArtworkUrl)." },
  darkArtworkUrl: { type: "string" },
  tinted: { type: "boolean", description: "Include iOS tinted and Android monochrome." },
  platforms: { type: "array", items: { type: "string", enum: ["ios", "android", "web", "macos", "watchos"] } },
  previewShape: { type: "string", enum: ["squircle", "rounded", "circle", "square"] },
};

export function applyIconChanges(state: IconState, c: { [K in keyof typeof iconFields]?: z.infer<(typeof iconFields)[K]> }, brand: StudioBrand): IconState {
  const s = clone(state);
  if (c.appName !== undefined) s.appName = c.appName;
  if (c.background) s.light = { fill: fillOf(c.background, brand) };
  if (c.darkBackground) s.dark = { fill: fillOf(c.darkBackground, brand) };
  if (c.artworkUrl !== undefined) s.foreground = studioImageSrc(c.artworkUrl);
  if (c.artworkScale !== undefined) s.fgScale = c.artworkScale;
  if (c.darkArtworkUrl !== undefined) s.darkArt = { mode: "upload", image: studioImageSrc(c.darkArtworkUrl) };
  if (c.darkArtwork !== undefined) s.darkArt = { ...s.darkArt, mode: c.darkArtwork as DarkArtMode };
  if (c.tinted !== undefined) s.tinted = c.tinted;
  if (c.platforms) s.platforms = { ios: false, android: false, web: false, macos: false, watchos: false, ...Object.fromEntries(c.platforms.map((p) => [p, true])) };
  if (c.previewShape !== undefined) s.previewShape = c.previewShape as ShapeId;
  return s;
}

// ── Schemas ──────────────────────────────────────────────────────────────────────────────────────

const CLIENT = { type: "string", description: "The client (name, slug or id). Leave out, or say \"house\", for your own brand." };
const DESIGN = { type: "string", description: "The design: its id, or its name." };
const kindEnum = z.enum(STUDIO_KINDS);

const listSchema = z.object({ client: z.string().max(200).optional(), kind: kindEnum.optional(), everyClient: z.boolean().optional() }).strict();
const designSchema = z.object({ design: z.string().min(1).max(200) }).strict();
const getSchema = z.object({ design: z.string().min(1).max(200), includeDoc: z.boolean().optional() }).strict();
const brandSchema = z.object({ client: z.string().max(200).optional() }).strict();
const createCanvasSchema = z
  .object({
    client: z.string().max(200).optional(),
    name: z.string().min(1).max(120),
    template: z.string().max(60).optional(),
    size: z.string().max(60).optional(),
    texts: z.array(z.string().max(2000)).max(20).optional(),
    background: fillInput.optional(),
  })
  .strict();
const addLayerSchema = z
  .object({
    design: z.string().min(1).max(200),
    type: z.enum(["text", "shape", "image"]),
    position: z.enum(["front", "back"]).optional(),
    set: layerChanges.optional(),
  })
  .strict();
const updateLayerSchema = z
  .object({
    design: z.string().min(1).max(200),
    layer: z.string().min(1).max(2000),
    set: layerChanges.optional(),
    move: z.enum(["front", "back", "forward", "backward"]).optional(),
  })
  .strict();
const removeLayerSchema = z.object({ design: z.string().min(1).max(200), layer: z.string().min(1).max(2000) }).strict();
const backgroundSchema = z.object({ design: z.string().min(1).max(200), background: fillInput, scene: z.number().int().min(1).optional() }).strict();
const resizeSchema = z.object({ design: z.string().min(1).max(200), size: z.string().min(1).max(60), saveAsNew: z.boolean().optional(), name: z.string().max(120).optional() }).strict();
const rebrandSchema = z.object({ design: z.string().min(1).max(200), toClient: z.string().min(1).max(200), saveAsNew: z.boolean().optional(), name: z.string().max(120).optional() }).strict();
const shotsBase = {
  targets: z.array(z.enum(TARGET_IDS as [string, ...string[]])).min(1).max(TARGET_IDS.length).optional(),
  device: z.enum(DEVICE_IDS as [DeviceId, ...DeviceId[]]).optional(),
  layout: z.enum(LAYOUT_IDS as [LayoutId, ...LayoutId[]]).optional(),
  background: fillInput.optional(),
  panorama: z.boolean().optional(),
  statusBar: z.boolean().optional(),
  languages: z.array(z.string().max(40)).max(LANGUAGE_CODES.length).optional(),
};
const createShotsSchema = z
  .object({ client: z.string().max(200).optional(), name: z.string().min(1).max(120), headlines: z.array(z.string().max(300)).min(1).max(10), ...shotsBase })
  .strict();
const updateShotsSchema = z
  .object({
    design: z.string().min(1).max(200),
    ...shotsBase,
    headlines: z.array(z.object({ scene: z.number().int().min(1), text: z.string().max(300), line: z.number().int().min(1).optional() }).strict()).optional(),
    addScenes: z.array(z.string().max(300)).max(10).optional(),
    removeScenes: z.array(z.number().int().min(1)).optional(),
    screenshots: z.array(z.object({ scene: z.number().int().min(1), imageUrl: z.string().max(8_000_000).nullable() }).strict()).optional(),
  })
  .strict();
const translationsSchema = z
  .object({
    design: z.string().min(1).max(200),
    language: z.string().min(1).max(40),
    headlines: z.array(z.object({ scene: z.number().int().min(1), text: z.string().max(300), line: z.number().int().min(1).optional() }).strict()).min(1),
  })
  .strict();
const createIconsSchema = z.object({ client: z.string().max(200).optional(), name: z.string().min(1).max(120), ...iconFields }).strict();
const updateIconsSchema = z.object({ design: z.string().min(1).max(200), ...iconFields }).strict();
const saveSchema = z.object({ client: z.string().max(200).optional(), kind: kindEnum, name: z.string().min(1).max(120), doc: z.record(z.string(), z.unknown()) }).strict();
const updateSchema = z.object({ design: z.string().min(1).max(200), name: z.string().max(120).optional(), doc: z.record(z.string(), z.unknown()).optional() }).strict();
const duplicateSchema = z.object({ design: z.string().min(1).max(200), name: z.string().max(120).optional(), client: z.string().max(200).optional() }).strict();

const SHOT_PROPS = {
  targets: { type: "array", items: { type: "string", enum: TARGET_IDS }, description: "Store sizes: as-69, as-69-alt, as-65 (App Store), play-phone, play-phone-alt, play-feature (Google Play)." },
  device: { type: "string", enum: DEVICE_IDS },
  layout: { type: "string", enum: LAYOUT_IDS },
  background: FILL_SCHEMA,
  panorama: { type: "boolean", description: "One background running across every scene." },
  statusBar: { type: "boolean", description: "Show the phone's status bar." },
  languages: { type: "array", items: { type: "string" }, description: "Extra store languages (codes or names, e.g. de-DE, French)." },
};

// ── The tools ────────────────────────────────────────────────────────────────────────────────────

export function buildStudioTools(deps: StudioToolDeps): ToolDef[] {
  // §430: every change is saved only if the design is still as it was read (ifUpdatedAt). When
  // someone saved it in between, the whole tool runs once more against the fresh design; a second
  // clash is reported as StudioDesignConflictError's plain message rather than overwriting.
  return studioToolDefs(deps).map((tool) => ({
    ...tool,
    handler: async (user, args) => {
      try {
        return await tool.handler(user, args);
      } catch (err) {
        if (!(err instanceof StudioDesignConflictError)) throw err;
        return tool.handler(user, args);
      }
    },
  }));
}

function studioToolDefs(deps: StudioToolDeps): ToolDef[] {
  const { textResult } = deps;

  async function brandFor(user: EffectiveUser, client: { id: string } | null) {
    return studioBrandForClientId(user, client?.id ?? null);
  }

  async function saveCanvasChange(user: EffectiveUser, design: StudioDesignDTO, doc: CanvasDoc, brand: StudioBrand, verb: string, extra?: Record<string, unknown>) {
    const saved = await updateStudioTemplate(user, design.id, { ifUpdatedAt: design.updatedAt, doc });
    const checks = checksFor("canvas", saved.doc, brand);
    return textResult(
      { ...designOut(saved, false), ...(extra ?? {}), checks: checks.length ? checks : "Nothing to fix." },
      `${verb} in "${saved.name}". ${OPEN_STUDIO}`,
    );
  }

  return [
    {
      name: "list_studio_options",
      description:
        "What Studio can make: Canvas sizes and starting templates, fonts, App Screenshots store sizes, devices, layouts, backgrounds and store languages, and App Icons shapes and platforms. Read this before making a design.",
      inputSchema: { type: "object", properties: {} },
      handler: async () =>
        textResult({
          canvas: {
            sizes: CANVAS_SIZES.map((s) => ({ id: s.id, label: s.label, size: s.sub })),
            templates: CANVAS_TEMPLATES.map((t) => ({ id: t.id, label: t.label, hint: t.hint })),
          },
          fonts: [{ id: "display", label: "The brand's display font" }, { id: "body", label: "The brand's body font" }, { id: "mono", label: "The brand's mono font" }, ...FONT_OPTIONS.map((f) => ({ id: f.id, label: f.label }))],
          colourRoles: ["primary", "accent", "ink", "onDark", "neutralLight", "neutralDark"],
          screenshots: {
            targets: CANVAS_PRESETS.map((c) => ({ id: c.id, store: c.store === "play" ? "Google Play" : "App Store", label: c.label, size: c.sub, maxShots: c.maxShots })),
            devices: DEVICE_IDS,
            layouts: LAYOUT_PRESETS.map((l) => ({ id: l.id, label: l.label })),
            backgrounds: [...BACKGROUND_PRESETS.map((b) => ({ id: b.id, label: b.label })), { id: "primary", label: "Brand primary" }, { id: "primary-dark", label: "Brand primary to dark" }, { id: "accent-glow", label: "Brand accent glow" }, { id: "light", label: "Brand light" }],
            languages: STORE_LANGUAGES,
          },
          icons: { shapes: SHAPES.map((s) => ({ id: s.id, label: s.label })), platforms: ["ios", "android", "web", "macos", "watchos"], darkArtwork: DARK_ART_MODES.map((m) => m.id) },
          downloads: "Studio draws downloads in the browser. These tools make, change and check designs; download them from Studio.",
        }),
    },
    {
      name: "list_studio_brands",
      description: "The brands Studio can draw in: your own house brand, and every client with a design system.",
      inputSchema: { type: "object", properties: {} },
      handler: async (user) => {
        const clients = await listStudioBrands(user);
        return textResult({
          brands: [{ client: "house", name: "House brand" }, ...clients.map((c) => ({ client: c.slug, name: c.name, primary: c.primary }))],
          note: "A client without a design system draws in the house brand. Give a client one with set_design_system.",
        });
      },
    },
    {
      name: "get_studio_brand",
      description: "The brand a client's Studio designs are drawn in: colours, fonts and weights, the logos it offers, and its background swatches.",
      inputSchema: { type: "object", properties: { client: CLIENT } },
      handler: async (user, args) => {
        const p = brandSchema.parse(args ?? {});
        const client = await clientFor(deps, user, p.client);
        const { brand, hasDesignSystem } = await brandFor(user, client);
        const label = (id: string) => FONT_OPTIONS.find((f) => f.id === id)?.label ?? fontStack(id).match(/^'([^']+)'/)?.[1] ?? id;
        return textResult({
          name: brand.name,
          client: client?.name ?? "House brand",
          hasDesignSystem: client ? hasDesignSystem : undefined,
          colours: brand.colors,
          fonts: { display: label(brand.fontIds.display), body: label(brand.fontIds.body), mono: label(brand.fontIds.mono), ids: brand.fontIds, weights: brand.fontWeights },
          loadedFonts: brand.fontLoadSpecs.map((f) => f.family),
          logos: [...(brand.logo.dataUrl ? ["Primary"] : []), ...brand.logo.assets.map((a) => a.label)],
          backgrounds: brandBackgroundSwatches(brand).map((s) => ({ label: s.label, fill: fillText(s.fill) })),
          ...(client && !hasDesignSystem ? { note: `${client.name} has no design system yet, so Studio draws in the house brand.` } : {}),
        });
      },
    },
    {
      name: "list_studio_designs",
      description: "Saved Studio designs for a client (or the house brand), newest first: Canvas templates, App Screenshots sets and App Icons sets. everyClient lists them across every client you can see.",
      inputSchema: { type: "object", properties: { client: CLIENT, kind: { type: "string", enum: [...STUDIO_KINDS] }, everyClient: { type: "boolean" } } },
      handler: async (user, args) => {
        const p = listSchema.parse(args ?? {});
        const client = await clientFor(deps, user, p.client);
        const rows = await listStudioDesigns(user, { clientSlug: client?.slug ?? null, kind: p.kind, allClients: p.everyClient });
        return textResult({
          count: rows.length,
          designs: rows.map((d) => ({ id: d.id, name: d.name, kind: d.kind, client: d.clientName ?? "House brand", by: d.createdByName, updatedAt: d.updatedAt })),
        });
      },
    },
    {
      name: "get_studio_design",
      description: `One saved Studio design: what it holds, layer by layer or scene by scene. includeDoc adds the whole saved design (pictures show as "${IMAGE}").`,
      inputSchema: { type: "object", properties: { design: DESIGN, includeDoc: { type: "boolean" } }, required: ["design"] },
      handler: async (user, args) => {
        const p = getSchema.parse(args);
        const d = await findDesign(deps, user, p.design);
        return textResult(designOut(d, p.includeDoc === true));
      },
    },
    {
      name: "create_studio_canvas",
      description:
        "Make a Canvas design from one of Studio's templates, in a client's brand, at a chosen size, and save it as that client's template. texts replaces the template's words in order (top to bottom). Returns the layers and the brand checks.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT,
          name: { type: "string" },
          template: { type: "string", description: "A template id from list_studio_options (title, quote, stat, …). Blank if left out." },
          size: { type: "string", description: "A size id (ig-portrait, square, story, li-portrait, wide, li-banner, yt-thumb, pin, fb-cover). Instagram portrait if left out." },
          texts: { type: "array", items: { type: "string" } },
          background: FILL_SCHEMA,
        },
        required: ["name"],
      },
      handler: async (user, args) => {
        const p = createCanvasSchema.parse(args);
        const client = await clientFor(deps, user, p.client);
        const { brand } = await brandFor(user, client);
        const tplId = p.template ?? "blank";
        if (!CANVAS_TEMPLATES.some((t) => t.id === tplId)) throw new Error(`No Canvas template "${tplId}". Use one of: ${CANVAS_TEMPLATES.map((t) => t.id).join(", ")}.`);
        const sizeId = p.size ?? "ig-portrait";
        if (!CANVAS_SIZES.some((s) => s.id === sizeId)) throw new Error(`No Canvas size "${sizeId}". Use one of: ${CANVAS_SIZES.map((s) => s.id).join(", ")}.`);
        const doc = buildDoc(tplId, sizeId, brand);
        doc.layers = doc.layers.map((l) => ({ ...l, id: rid("l") }));
        if (p.texts?.length) {
          const texts = doc.layers.filter((l): l is TextLayer => l.type === "text").sort((a, b) => a.y - b.y || a.x - b.x);
          p.texts.forEach((t, i) => {
            const target = texts[i];
            if (target) {
              target.text = t;
              if (!target.customName) target.name = t.trim().slice(0, 40) || "Text";
            }
          });
          if (p.texts.length > texts.length) {
            const size = sizeById(sizeId);
            const lastY = texts.length ? Math.max(...texts.map((t) => t.y + t.h)) : Math.round(size.h * 0.1);
            p.texts.slice(texts.length).forEach((t, k) =>
              doc.layers.push(
                makeText({
                  id: rid("l"),
                  text: t,
                  name: t.trim().slice(0, 40) || "Text",
                  x: Math.round(size.w * 0.08),
                  y: Math.min(size.h - 160, lastY + 40 + k * 140),
                  w: Math.round(size.w * 0.84),
                  font: brand.fontIds.body,
                  sizePx: 40,
                  weight: brand.fontWeights.body,
                  color: brand.colors.onDark,
                }),
              ),
            );
          }
        }
        if (p.background) doc.background = fillOf(p.background, brand);
        const saved = await createStudioTemplate(user, { clientSlug: client?.slug ?? null, name: p.name, doc, kind: "canvas" });
        return savedResult(deps, await getStudioTemplate(user, saved.id), "Made", brand);
      },
    },
    {
      name: "add_studio_layer",
      description:
        "Add a layer to a Canvas design: text (in the brand's body font and light ink unless set), a shape, or a picture (set.imageUrl, an https link). position front (default) or back.",
      inputSchema: {
        type: "object",
        properties: { design: DESIGN, type: { type: "string", enum: ["text", "shape", "image"] }, position: { type: "string", enum: ["front", "back"] }, set: LAYER_CHANGE_SCHEMA },
        required: ["design", "type"],
      },
      handler: async (user, args) => {
        const p = addLayerSchema.parse(args);
        const { design, doc, brand } = await canvasOf(deps, user, p.design);
        const size = sizeById(doc.sizeId);
        const centre = (w: number, h: number) => ({ x: Math.round((size.w - w) / 2), y: Math.round((size.h - h) / 2) });
        let layer: Layer;
        if (p.type === "text") {
          const w = Math.round(size.w * 0.8);
          layer = makeText({ id: rid("l"), text: "New text", name: "New text", ...centre(w, 120), w, font: brand.fontIds.body, weight: brand.fontWeights.body, color: brand.colors.onDark });
        } else if (p.type === "shape") {
          layer = makeShape({ id: rid("l"), ...centre(360, 360), fill: { kind: "solid", color: brand.colors.accent } });
        } else {
          if (!p.set?.imageUrl) throw new Error("A picture layer needs set.imageUrl (an https:// link).");
          layer = makeImage(studioImageSrc(p.set.imageUrl), { id: rid("l"), ...centre(520, 520) });
        }
        const { layer: changed, ignored } = p.set ? applyLayerChanges(layer, p.set, brand) : { layer, ignored: [] as string[] };
        if (p.position === "back") doc.layers.unshift(changed);
        else doc.layers.push(changed);
        return saveCanvasChange(user, design, doc, brand, `Added ${changed.type} layer "${changed.name}" (${changed.id})`, ignored.length ? { ignored } : undefined);
      },
    },
    {
      name: "update_studio_layer",
      description: "Change one layer of a Canvas design: its words, font, colour, size and position, picture, fill, or order (move: front, back, forward, backward). The layer is its id, its name, or its words.",
      inputSchema: {
        type: "object",
        properties: { design: DESIGN, layer: { type: "string" }, set: LAYER_CHANGE_SCHEMA, move: { type: "string", enum: ["front", "back", "forward", "backward"] } },
        required: ["design", "layer"],
      },
      handler: async (user, args) => {
        const p = updateLayerSchema.parse(args);
        if (!p.set && !p.move) throw new Error("Nothing to change: give set or move.");
        const { design, doc, brand } = await canvasOf(deps, user, p.design);
        const target = findLayer(doc, p.layer);
        let ignored: string[] = [];
        if (p.set) {
          const r = applyLayerChanges(target, p.set, brand);
          ignored = r.ignored;
          doc.layers = doc.layers.map((l) => (l.id === target.id ? r.layer : l));
        }
        if (p.move) moveLayer(doc, target.id, p.move);
        return saveCanvasChange(user, design, doc, brand, `Changed "${target.name}"`, ignored.length ? { ignored: `${ignored.join(", ")} (not for a ${target.type} layer)` } : undefined);
      },
    },
    {
      name: "remove_studio_layer",
      description: "Take a layer out of a Canvas design. The layer is its id, its name, or its words.",
      inputSchema: { type: "object", properties: { design: DESIGN, layer: { type: "string" } }, required: ["design", "layer"] },
      handler: async (user, args) => {
        const p = removeLayerSchema.parse(args);
        const { design, doc, brand } = await canvasOf(deps, user, p.design);
        const target = findLayer(doc, p.layer);
        doc.layers = doc.layers.filter((l) => l.id !== target.id);
        return saveCanvasChange(user, design, doc, brand, `Removed "${target.name}"`);
      },
    },
    {
      name: "set_studio_background",
      description: "Set the background of a Canvas design, or of an App Screenshots set (scene: one scene only; leave out for the whole set).",
      inputSchema: { type: "object", properties: { design: DESIGN, background: FILL_SCHEMA, scene: { type: "number" } }, required: ["design", "background"] },
      handler: async (user, args) => {
        const p = backgroundSchema.parse(args);
        const design = await findDesign(deps, user, p.design);
        const { brand } = await studioBrandForClientId(user, design.clientId);
        const fill = fillOf(p.background, brand);
        if (design.kind === "canvas" && isCanvas(design.doc)) {
          return saveCanvasChange(user, design, { ...clone(design.doc), background: fill }, brand, "Set the background");
        }
        if (design.kind === "screenshots") {
          const state = { ...clone(DEFAULT_SCREENSHOT_STATE), ...clone(design.doc as Partial<ScreenshotState>) };
          if (p.scene) sceneAt(state, p.scene).bgOverride = { fill };
          else state.background = { fill };
          const saved = await updateStudioTemplate(user, design.id, { ifUpdatedAt: design.updatedAt, doc: restoreImages(state, design.doc) });
          return savedResult(deps, saved, "Set the background in", brand);
        }
        throw new Error("App Icons backgrounds are set with update_studio_icons (background, darkBackground).");
      },
    },
    {
      name: "resize_studio_canvas",
      description: "Re-lay a Canvas design at another size, the way Studio's size switch does (spanning layers stretch, edge layers keep their edge). saveAsNew keeps the original and saves a copy.",
      inputSchema: { type: "object", properties: { design: DESIGN, size: { type: "string" }, saveAsNew: { type: "boolean" }, name: { type: "string" } }, required: ["design", "size"] },
      handler: async (user, args) => {
        const p = resizeSchema.parse(args);
        const { design, doc, brand } = await canvasOf(deps, user, p.design);
        if (!CANVAS_SIZES.some((s) => s.id === p.size)) throw new Error(`No Canvas size "${p.size}". Use one of: ${CANVAS_SIZES.map((s) => s.id).join(", ")}.`);
        const next = adaptDoc(doc, p.size);
        if (p.saveAsNew) {
          const made = await createStudioTemplate(user, { clientSlug: design.clientSlug, name: p.name ?? `${design.name} (${sizeById(p.size).label})`, doc: next, kind: "canvas" });
          return savedResult(deps, await getStudioTemplate(user, made.id), "Saved a resized copy,", brand);
        }
        return saveCanvasChange(user, design, next, brand, `Resized to ${sizeById(p.size).label}`);
      },
    },
    {
      name: "rebrand_studio_canvas",
      description:
        "Carry a Canvas design onto another client's brand: the colours, fonts and logo the template baked in move to the new brand's, and everything you chose yourself stays. Saves a copy under that client by default (saveAsNew false changes it in place and moves it there).",
      inputSchema: { type: "object", properties: { design: DESIGN, toClient: CLIENT, saveAsNew: { type: "boolean" }, name: { type: "string" } }, required: ["design", "toClient"] },
      handler: async (user, args) => {
        const p = rebrandSchema.parse(args);
        const { design, doc, brand: from } = await canvasOf(deps, user, p.design);
        const target = await clientFor(deps, user, p.toClient);
        const { brand: to } = await brandFor(user, target);
        const next = reskinDoc(doc, from, to);
        if (p.saveAsNew === false) {
          if ((target?.id ?? null) !== design.clientId) {
            // A design lives under one client: moving it is a new row under the new client, then the old one goes.
            const made = await createStudioTemplate(user, { clientSlug: target?.slug ?? null, name: p.name ?? design.name, doc: next, kind: "canvas" });
            await deleteStudioTemplate(user, design.id);
            return savedResult(deps, await getStudioTemplate(user, made.id), `Rebranded to ${to.name} and moved`, to);
          }
          return saveCanvasChange(user, design, next, to, `Rebranded to ${to.name}`);
        }
        const made = await createStudioTemplate(user, { clientSlug: target?.slug ?? null, name: p.name ?? design.name, doc: next, kind: "canvas" });
        return savedResult(deps, await getStudioTemplate(user, made.id), `Rebranded a copy to ${to.name},`, to);
      },
    },
    {
      name: "check_studio_design",
      description:
        "Run Studio's checks on a design. Canvas: the brand checks (fonts, palette, contrast, off the canvas, safe areas). App Screenshots: the store checks (counts, feature graphic, missing screenshots, long or small or hard-to-read headlines, missing translations). App Icons: artwork and platforms.",
      inputSchema: { type: "object", properties: { design: DESIGN }, required: ["design"] },
      handler: async (user, args) => {
        const p = designSchema.parse(args);
        const d = await findDesign(deps, user, p.design);
        const { brand } = await studioBrandForClientId(user, d.clientId);
        const checks = checksFor(d.kind, d.doc, brand);
        return textResult({ design: d.name, kind: d.kind, brand: brand.name, checks: checks.length ? checks : "Nothing to fix." });
      },
    },
    {
      name: "create_studio_screenshots",
      description:
        "Make an App Screenshots set for a client: one scene per headline, in the brand's display font on a brand background, for the store sizes you choose. Add the app's own screenshots with update_studio_screenshots (screenshots), or in Studio.",
      inputSchema: {
        type: "object",
        properties: { client: CLIENT, name: { type: "string" }, headlines: { type: "array", items: { type: "string" }, description: "One per scene, up to 10." }, ...SHOT_PROPS },
        required: ["name", "headlines"],
      },
      handler: async (user, args) => {
        const p = createShotsSchema.parse(args);
        const client = await clientFor(deps, user, p.client);
        const { brand } = await brandFor(user, client);
        const state = clone(DEFAULT_SCREENSHOT_STATE);
        state.targets = p.targets ?? ["as-69"];
        const playOnly = state.targets.every((t) => CANVAS_PRESETS.find((c) => c.id === t)?.store === "play");
        state.device = p.device ?? (playOnly ? "pixel-10" : "iphone-17");
        state.statusBar = { ...state.statusBar, on: p.statusBar ?? true, style: state.device === "pixel-10" ? "android" : "ios" };
        state.layout = p.layout ?? "text-top";
        state.background = { fill: p.background ? fillOf(p.background, brand) : brand.source === "client" ? clone(brandBackgroundSwatches(brand)[1].fill) : clone(state.background.fill) };
        state.scenes = p.headlines.map((h) => newShotScene(state.layout, h, brand, state.background.fill));
        if (p.panorama !== undefined) state.panorama = p.panorama;
        if (p.languages) state.languages = [...new Set(p.languages.map(languageOf))];
        const made = await createStudioTemplate(user, { clientSlug: client?.slug ?? null, name: p.name, doc: state, kind: "screenshots" });
        return savedResult(deps, await getStudioTemplate(user, made.id), "Made", brand);
      },
    },
    {
      name: "update_studio_screenshots",
      description:
        "Change an App Screenshots set: store sizes, device, layout (re-anchors the words, as Studio does), background, panorama, status bar, languages; a scene's headline (headlines: [{scene, text, line?}]); add or remove scenes; or a scene's app screenshot (screenshots: [{scene, imageUrl}], null takes it off).",
      inputSchema: {
        type: "object",
        properties: {
          design: DESIGN,
          ...SHOT_PROPS,
          headlines: { type: "array", items: { type: "object", properties: { scene: { type: "number" }, text: { type: "string" }, line: { type: "number" } }, required: ["scene", "text"] } },
          addScenes: { type: "array", items: { type: "string" }, description: "Headlines for new scenes, added at the end." },
          removeScenes: { type: "array", items: { type: "number" } },
          screenshots: { type: "array", items: { type: "object", properties: { scene: { type: "number" }, imageUrl: { type: ["string", "null"] } }, required: ["scene", "imageUrl"] } },
        },
        required: ["design"],
      },
      handler: async (user, args) => {
        const p = updateShotsSchema.parse(args);
        const design = await findDesign(deps, user, p.design);
        if (design.kind !== "screenshots") throw new Error(`"${design.name}" is a ${design.kind} design, not App Screenshots.`);
        const { brand } = await studioBrandForClientId(user, design.clientId);
        const state = { ...clone(DEFAULT_SCREENSHOT_STATE), ...clone(design.doc as Partial<ScreenshotState>) };
        if (p.targets) state.targets = p.targets;
        if (p.device) {
          state.device = p.device;
          state.statusBar = { ...state.statusBar, style: p.device === "pixel-10" ? "android" : "ios" };
        }
        if (p.statusBar !== undefined) state.statusBar = { ...state.statusBar, on: p.statusBar };
        if (p.background) state.background = { fill: fillOf(p.background, brand) };
        if (p.panorama !== undefined) state.panorama = p.panorama;
        if (p.languages) state.languages = [...new Set(p.languages.map(languageOf))];
        for (const h of p.headlines ?? []) {
          const sc = sceneAt(state, h.scene);
          const i = (h.line ?? 1) - 1;
          if (sc.texts[i]) sc.texts[i] = { ...sc.texts[i], text: h.text };
          else sc.texts.push(screenshotText(state.layout, h.text, brand, (sc.bgOverride ?? state.background).fill, sc.texts.length));
        }
        for (const s of p.screenshots ?? []) sceneAt(state, s.scene).screenImage = s.imageUrl === null ? null : studioImageSrc(s.imageUrl);
        if (p.removeScenes?.length) {
          for (const n of p.removeScenes) sceneAt(state, n);
          const drop = new Set(p.removeScenes);
          state.scenes = state.scenes.filter((_, i) => !drop.has(i + 1));
          if (!state.scenes.length) throw new Error("A screenshot set needs at least one scene.");
        }
        for (const h of p.addScenes ?? []) state.scenes.push(newShotScene(state.layout, h, brand, state.background.fill));
        if (p.layout) relayout(state, p.layout);
        const saved = await updateStudioTemplate(user, design.id, { ifUpdatedAt: design.updatedAt, doc: restoreImages(state, design.doc) });
        return savedResult(deps, saved, "Changed", brand);
      },
    },
    {
      name: "set_studio_translations",
      description:
        "Write an App Screenshots set's headlines in another store language (headlines: [{scene, text, line?}]). The language is added to the set if it isn't there. Studio downloads each language as its own folder.",
      inputSchema: {
        type: "object",
        properties: {
          design: DESIGN,
          language: { type: "string", description: "A store language code or name, e.g. de-DE or German." },
          headlines: { type: "array", items: { type: "object", properties: { scene: { type: "number" }, text: { type: "string" }, line: { type: "number" } }, required: ["scene", "text"] } },
        },
        required: ["design", "language", "headlines"],
      },
      handler: async (user, args) => {
        const p = translationsSchema.parse(args);
        const design = await findDesign(deps, user, p.design);
        if (design.kind !== "screenshots") throw new Error(`"${design.name}" is a ${design.kind} design; only App Screenshots have store languages.`);
        const { brand } = await studioBrandForClientId(user, design.clientId);
        const lang = languageOf(p.language);
        const state = { ...clone(DEFAULT_SCREENSHOT_STATE), ...clone(design.doc as Partial<ScreenshotState>) };
        for (const h of p.headlines) {
          const sc = sceneAt(state, h.scene);
          const t = sc.texts[(h.line ?? 1) - 1];
          if (!t) throw new Error(`Scene ${h.scene} has no line ${h.line ?? 1}.`);
          t.i18n = { ...(t.i18n ?? {}), [lang]: h.text };
        }
        if (!state.languages.includes(lang)) state.languages = [...state.languages, lang];
        const saved = await updateStudioTemplate(user, design.id, { ifUpdatedAt: design.updatedAt, doc: restoreImages(state, design.doc) });
        return savedResult(deps, saved, `Wrote the ${languageLabel(lang)} headlines in`, brand);
      },
    },
    {
      name: "create_studio_icons",
      description:
        "Make an App Icons set for a client: the app's name, light and dark backgrounds (the brand's by default), the artwork as an https link, its scale, dark-mode treatment, and which platforms to download (iOS, Android, web, macOS, watchOS).",
      inputSchema: { type: "object", properties: { client: CLIENT, name: { type: "string" }, ...ICON_PROPS }, required: ["name"] },
      handler: async (user, args) => {
        const p = createIconsSchema.parse(args);
        const client = await clientFor(deps, user, p.client);
        const { brand } = await brandFor(user, client);
        const base = clone(DEFAULT_ICON_STATE);
        if (brand.source === "client") {
          base.light = { fill: clone(brandBackgroundSwatches(brand)[1].fill) };
          base.dark = { fill: { kind: "solid", color: brand.colors.neutralDark } };
          base.appName = brand.name.slice(0, 40);
        }
        const { client: _c, name, ...changes } = p;
        void _c;
        const state = applyIconChanges(base, changes, brand);
        const made = await createStudioTemplate(user, { clientSlug: client?.slug ?? null, name, doc: state, kind: "icons" });
        return savedResult(deps, await getStudioTemplate(user, made.id), "Made", brand);
      },
    },
    {
      name: "update_studio_icons",
      description: "Change an App Icons set: name under the icon, backgrounds, artwork, scale, dark-mode treatment, tinted, platforms or preview shape.",
      inputSchema: { type: "object", properties: { design: DESIGN, ...ICON_PROPS }, required: ["design"] },
      handler: async (user, args) => {
        const p = updateIconsSchema.parse(args);
        const design = await findDesign(deps, user, p.design);
        if (design.kind !== "icons") throw new Error(`"${design.name}" is a ${design.kind} design, not App Icons.`);
        const { brand } = await studioBrandForClientId(user, design.clientId);
        const { design: _d, ...changes } = p;
        void _d;
        const state = applyIconChanges({ ...clone(DEFAULT_ICON_STATE), ...clone(design.doc as Partial<IconState>) }, changes, brand);
        const saved = await updateStudioTemplate(user, design.id, { ifUpdatedAt: design.updatedAt, doc: restoreImages(state, design.doc) });
        return savedResult(deps, saved, "Changed", brand);
      },
    },
    {
      name: "save_studio_design",
      description:
        "Save a whole Studio design you have written yourself (a Canvas doc: { sizeId, background, layers }; or an App Screenshots or App Icons settings object, merged over Studio's defaults when opened). Most changes are easier with the tools above.",
      inputSchema: {
        type: "object",
        properties: { client: CLIENT, kind: { type: "string", enum: [...STUDIO_KINDS] }, name: { type: "string" }, doc: { type: "object" } },
        required: ["kind", "name", "doc"],
      },
      handler: async (user, args) => {
        const p = saveSchema.parse(args);
        const client = await clientFor(deps, user, p.client);
        const made = await createStudioTemplate(user, { clientSlug: client?.slug ?? null, name: p.name, doc: p.doc, kind: p.kind });
        const { brand } = await brandFor(user, client);
        return savedResult(deps, await getStudioTemplate(user, made.id), "Saved", brand);
      },
    },
    {
      name: "update_studio_design",
      description: `Rename a Studio design and/or replace what it holds with a whole doc (from get_studio_design with includeDoc). "${IMAGE}" where a picture was keeps that picture.`,
      inputSchema: { type: "object", properties: { design: DESIGN, name: { type: "string" }, doc: { type: "object" } }, required: ["design"] },
      handler: async (user, args) => {
        const p = updateSchema.parse(args);
        if (p.name === undefined && p.doc === undefined) throw new Error("Nothing to change: give a name or a doc.");
        const design = await findDesign(deps, user, p.design);
        const saved = await updateStudioTemplate(user, design.id, { ifUpdatedAt: design.updatedAt, name: p.name, ...(p.doc ? { doc: restoreImages(p.doc, design.doc) } : {}) });
        const { brand } = await studioBrandForClientId(user, saved.clientId);
        return savedResult(deps, saved, p.doc ? "Saved" : "Renamed", brand);
      },
    },
    {
      name: "duplicate_studio_design",
      description: "Copy a Studio design, under the same client or another one (the copy keeps its colours; use rebrand_studio_canvas to carry a Canvas design onto another brand).",
      inputSchema: { type: "object", properties: { design: DESIGN, name: { type: "string" }, client: CLIENT }, required: ["design"] },
      handler: async (user, args) => {
        const p = duplicateSchema.parse(args);
        const design = await findDesign(deps, user, p.design);
        const target = p.client === undefined ? (design.clientSlug ? { slug: design.clientSlug } : null) : await clientFor(deps, user, p.client);
        const made = await createStudioTemplate(user, { clientSlug: target?.slug ?? null, name: p.name ?? `${design.name} (copy)`, doc: design.doc, kind: design.kind });
        return savedResult(deps, await getStudioTemplate(user, made.id), "Copied to");
      },
    },
    {
      name: "delete_studio_design",
      description: "Delete a saved Studio design. It cannot be brought back, and anything downloaded from it is unaffected.",
      inputSchema: { type: "object", properties: { design: DESIGN }, required: ["design"] },
      handler: async (user, args) => {
        const p = designSchema.parse(args);
        const design = await findDesign(deps, user, p.design);
        await deleteStudioTemplate(user, design.id);
        return textResult({ deleted: design.id }, `Deleted "${design.name}" (${design.kind}) from ${design.clientName ?? "the house brand"}.`);
      },
    },
  ];
}
