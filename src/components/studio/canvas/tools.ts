// Studio Canvas — small editing tools, pure so they are unit-tested on their own (§326–§335):
// flipping, a layer's style copied onto another, matching sizes across a selection, filling the
// canvas, the thirds grid, stepping a layer forward or back, and the keyboard shortcuts list.

import type { Box } from "./geometry";
import type { Layer, TextLayer } from "./model";

/** The CSS transform for a layer's frame: its rotation, then any flip (§326). */
export function frameTransform(l: Pick<Layer, "rotation" | "flipX" | "flipY">): string | undefined {
  const parts: string[] = [];
  if (l.rotation) parts.push(`rotate(${l.rotation}deg)`);
  if (l.flipX || l.flipY) parts.push(`scale(${l.flipX ? -1 : 1}, ${l.flipY ? -1 : 1})`);
  return parts.length ? parts.join(" ") : undefined;
}

/** Flip every unlocked layer of a selection one way, as one patch (§326). */
export function flipPatches(layers: Layer[], ids: string[], axis: "x" | "y"): Record<string, Partial<Layer>> {
  const out: Record<string, Partial<Layer>> = {};
  for (const l of layers) {
    if (!ids.includes(l.id) || l.locked) continue;
    out[l.id] = axis === "x" ? { flipX: !l.flipX } : { flipY: !l.flipY };
  }
  return out;
}

/** The layers that are drawn: everything not hidden (§327). */
export function visibleLayers<T extends Pick<Layer, "hidden">>(layers: T[]): T[] {
  return layers.filter((l) => !l.hidden);
}

// ── copy style / paste style (§330) ──
const STYLE_KEYS: Record<Layer["type"], string[]> = {
  text: ["font", "sizePx", "weight", "color", "align", "lineHeight", "letterSpacing", "uppercase", "shadow", "highlight"],
  image: ["radius", "fit", "mask", "brightness", "contrast", "saturation", "wash"],
  shape: ["fill", "radius", "stroke"],
};
const SHARED_KEYS = ["opacity"];

export interface CopiedStyle {
  type: Layer["type"];
  props: Record<string, unknown>;
}

/** The look of a layer, without its content, place or size. */
export function styleOf(l: Layer): CopiedStyle {
  const props: Record<string, unknown> = {};
  const src = l as unknown as Record<string, unknown>;
  for (const k of [...STYLE_KEYS[l.type], ...SHARED_KEYS]) if (src[k] !== undefined) props[k] = structuredClone(src[k]);
  return { type: l.type, props };
}

/**
 * The patch that gives a layer a copied style. Only what that kind of layer has goes across: text
 * onto text takes the whole look, anything onto a different kind takes only the opacity. Locked
 * layers are left alone.
 */
export function stylePatch(target: Layer, style: CopiedStyle): Partial<Layer> | null {
  if (target.locked) return null;
  const keys = target.type === style.type ? [...STYLE_KEYS[target.type], ...SHARED_KEYS] : SHARED_KEYS;
  const patch: Record<string, unknown> = {};
  for (const k of keys) if (k in style.props) patch[k] = structuredClone(style.props[k]);
  return Object.keys(patch).length ? (patch as Partial<Layer>) : null;
}

/** A pasted style for every selected layer, as one patch. */
export function pasteStylePatches(layers: Layer[], ids: string[], style: CopiedStyle): Record<string, Partial<Layer>> {
  const out: Record<string, Partial<Layer>> = {};
  for (const l of layers) {
    if (!ids.includes(l.id)) continue;
    const p = stylePatch(l, style);
    if (p) out[l.id] = p;
  }
  return out;
}

/** Read a style kept in storage; anything malformed is no style. */
export function parseStyle(raw: string | null): CopiedStyle | null {
  try {
    const v = raw ? (JSON.parse(raw) as CopiedStyle) : null;
    if (!v || !["text", "image", "shape"].includes(v.type) || !v.props || typeof v.props !== "object") return null;
    return v;
  } catch {
    return null;
  }
}

// ── match size (§329) ──
/**
 * Give every unlocked layer of a selection the width, height or both of the first one selected.
 * Each keeps its centre, so lined-up layers stay lined up.
 */
export function matchSizePatches(layers: Layer[], ids: string[], dim: "w" | "h" | "both"): Record<string, Partial<Layer>> {
  const ref = layers.find((l) => l.id === ids[0]);
  const out: Record<string, Partial<Layer>> = {};
  if (!ref) return out;
  for (const l of layers) {
    if (l.id === ref.id || !ids.includes(l.id) || l.locked) continue;
    const p: Partial<Layer> = {};
    if (dim !== "h") Object.assign(p, { w: ref.w, x: l.x + (l.w - ref.w) / 2 });
    if (dim !== "w") Object.assign(p, { h: ref.h, y: l.y + (l.h - ref.h) / 2 });
    out[l.id] = p;
  }
  return out;
}

// ── fill the canvas (§331) ──
/** Stretch a layer edge to edge, straightened. */
export function fillCanvasPatch(size: { w: number; h: number }): Partial<Layer> {
  return { x: 0, y: 0, w: size.w, h: size.h, rotation: 0 };
}

/** Fit a layer inside the canvas at its own shape, centred and straightened. */
export function fitCanvasPatch(l: Pick<Layer, "w" | "h">, size: { w: number; h: number }): Partial<Layer> {
  const k = Math.min(size.w / l.w, size.h / l.h);
  const w = Math.round(l.w * k);
  const h = Math.round(l.h * k);
  return { x: Math.round((size.w - w) / 2), y: Math.round((size.h - h) / 2), w, h, rotation: 0 };
}

// ── thirds grid (§332) ──
/** The two vertical and two horizontal lines of the rule of thirds, in design px. */
export function thirdsLines(size: { w: number; h: number }): { v: number[]; h: number[] } {
  return { v: [size.w / 3, (size.w * 2) / 3].map(Math.round), h: [size.h / 3, (size.h * 2) / 3].map(Math.round) };
}

/** The thirds lines as thin boxes, for drawing. */
export function thirdsBoxes(size: { w: number; h: number }): Box[] {
  const t = thirdsLines(size);
  return [...t.v.map((x) => ({ x, y: 0, w: 0, h: size.h })), ...t.h.map((y) => ({ x: 0, y, w: size.w, h: 0 }))];
}

// ── a text highlight (§334) ──
/** The span style that puts a band of colour behind each line of a text layer. */
export function highlightStyle(l: Pick<TextLayer, "highlight" | "sizePx">): Record<string, string | number> | null {
  if (!l.highlight) return null;
  const pad = Math.max(2, Math.round(l.sizePx * 0.18));
  return {
    backgroundColor: l.highlight,
    padding: `0 ${pad}px`,
    boxDecorationBreak: "clone",
    WebkitBoxDecorationBreak: "clone",
    borderRadius: Math.round(pad / 2),
  };
}

// ── stepping a layer through the stack (§333) ──
/** The paint order after moving the selection one step (or all the way) forward or back. */
export function restack(layers: Layer[], ids: string[], dir: "forward" | "back" | "front" | "bottom"): Layer[] {
  const picked = layers.filter((l) => ids.includes(l.id));
  if (!picked.length) return layers;
  if (dir === "front") return [...layers.filter((l) => !ids.includes(l.id)), ...picked];
  if (dir === "bottom") return [...picked, ...layers.filter((l) => !ids.includes(l.id))];
  const out = [...layers];
  if (dir === "forward") {
    for (let i = out.length - 2; i >= 0; i--) {
      if (ids.includes(out[i].id) && !ids.includes(out[i + 1].id)) [out[i], out[i + 1]] = [out[i + 1], out[i]];
    }
  } else {
    for (let i = 1; i < out.length; i++) {
      if (ids.includes(out[i].id) && !ids.includes(out[i - 1].id)) [out[i], out[i - 1]] = [out[i - 1], out[i]];
    }
  }
  return out;
}

// ── keyboard shortcuts (§335) ──
export interface Shortcut {
  keys: string;
  does: string;
  group: "Edit" | "Arrange" | "View";
}

export const SHORTCUTS: Shortcut[] = [
  { keys: "⌘Z", does: "Undo", group: "Edit" },
  { keys: "⇧⌘Z", does: "Redo", group: "Edit" },
  { keys: "⌘A", does: "Select every unlocked layer", group: "Edit" },
  { keys: "⌘C · ⌘X · ⌘V", does: "Copy, cut and paste layers", group: "Edit" },
  { keys: "⌥⌘C · ⌥⌘V", does: "Copy and paste a style", group: "Edit" },
  { keys: "⌘D", does: "Duplicate", group: "Edit" },
  { keys: "Delete", does: "Delete", group: "Edit" },
  { keys: "Esc", does: "Clear the selection", group: "Edit" },
  { keys: "Arrows", does: "Nudge 1px (⇧ for 10px)", group: "Arrange" },
  { keys: "⌘] · ⌘[", does: "Bring forward, send back", group: "Arrange" },
  { keys: "⇧⌘] · ⇧⌘[", does: "Bring to front, send to back", group: "Arrange" },
  { keys: "⇧H · ⇧V", does: "Flip horizontally, vertically", group: "Arrange" },
  { keys: "⇧⌘H", does: "Hide or show", group: "Arrange" },
  { keys: "⌘= · ⌘− · ⌘0", does: "Zoom in, out, fit", group: "View" },
  { keys: "Space + drag", does: "Pan", group: "View" },
  { keys: "?", does: "Show these shortcuts", group: "View" },
];
