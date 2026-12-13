// Studio Canvas — working with several layers at once (§293). Pure, so it is unit-tested on its own:
// the box round a selection, what a marquee catches, aligning and spacing a selection, copies with
// fresh ids for duplicate and paste, and the keep-clear areas each size shows on request.

import { rotatedBounds, type Box } from "./geometry";
import { newLayerId, type Layer } from "./model";

/** The axis-aligned box round several boxes. */
export function unionBox(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const r = Math.max(...boxes.map((b) => b.x + b.w));
  const b = Math.max(...boxes.map((b) => b.y + b.h));
  return { x, y, w: r - x, h: b - y };
}

/** What a layer covers on the artboard, counting its rotation. */
export function layerBounds(l: Layer): Box {
  return rotatedBounds({ x: l.x, y: l.y, w: l.w, h: l.h }, l.rotation);
}

/** The rectangle between two points, whichever way it was dragged. */
export function rectFromPoints(a: { x: number; y: number }, b: { x: number; y: number }): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** The ids a marquee catches: every unlocked, shown layer it touches, as in Figma. */
export function marqueeHits(layers: Layer[], rect: Box): string[] {
  return layers.filter((l) => !l.locked && !l.hidden && overlaps(layerBounds(l), rect)).map((l) => l.id);
}

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";

/**
 * Align the chosen layers to the box round them (several layers) or to the artboard (one layer,
 * or when `artboard` is given). Returns only the layers that move, as {id: {x} | {y}}.
 */
export function alignPatches(layers: Layer[], ids: string[], mode: AlignMode, artboard?: { w: number; h: number }): Record<string, { x?: number; y?: number }> {
  const chosen = layers.filter((l) => ids.includes(l.id) && !l.locked);
  const target = artboard ? { x: 0, y: 0, w: artboard.w, h: artboard.h } : unionBox(chosen.map(layerBounds));
  const out: Record<string, { x?: number; y?: number }> = {};
  if (!target) return out;
  for (const l of chosen) {
    const b = layerBounds(l);
    // move by the gap between the layer's visible box and the target, so a rotated layer lines up
    // by what you see, not by its unrotated frame
    let dx = 0;
    let dy = 0;
    if (mode === "left") dx = target.x - b.x;
    else if (mode === "center") dx = target.x + target.w / 2 - (b.x + b.w / 2);
    else if (mode === "right") dx = target.x + target.w - (b.x + b.w);
    else if (mode === "top") dy = target.y - b.y;
    else if (mode === "middle") dy = target.y + target.h / 2 - (b.y + b.h / 2);
    else dy = target.y + target.h - (b.y + b.h);
    dx = Math.round(dx);
    dy = Math.round(dy);
    if (dx) out[l.id] = { x: l.x + dx };
    if (dy) out[l.id] = { y: l.y + dy };
  }
  return out;
}

/**
 * Space three or more layers evenly between the first and the last, along one axis: the gaps
 * between them come out equal, the outer two stay put.
 */
export function distributePatches(layers: Layer[], ids: string[], axis: "x" | "y"): Record<string, { x?: number; y?: number }> {
  const chosen = layers.filter((l) => ids.includes(l.id) && !l.locked).map((l) => ({ l, b: layerBounds(l) }));
  const out: Record<string, { x?: number; y?: number }> = {};
  if (chosen.length < 3) return out;
  const pos = (b: Box) => (axis === "x" ? b.x : b.y);
  const len = (b: Box) => (axis === "x" ? b.w : b.h);
  chosen.sort((a, z) => pos(a.b) - pos(z.b));
  const first = chosen[0].b;
  const last = chosen[chosen.length - 1].b;
  const span = pos(last) + len(last) - pos(first);
  const total = chosen.reduce((s, c) => s + len(c.b), 0);
  const gap = (span - total) / (chosen.length - 1);
  let at = pos(first) + len(first) + gap;
  for (const c of chosen.slice(1, -1)) {
    const d = Math.round(at - pos(c.b));
    if (d) out[c.l.id] = axis === "x" ? { x: c.l.x + d } : { y: c.l.y + d };
    at += len(c.b) + gap;
  }
  return out;
}

/** Copies of layers with fresh ids, shifted by `offset`, keeping their order. */
export function cloneLayers(layers: Layer[], offset: number): Layer[] {
  return layers.map((l) => ({ ...l, id: newLayerId(l.type), x: l.x + offset, y: l.y + offset, locked: false }) as Layer);
}

/** Layers read back from the clipboard: only well-formed ones survive. */
export function parseClipboard(raw: string | null): Layer[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter(
      (l): l is Layer =>
        !!l &&
        typeof l === "object" &&
        ["text", "image", "shape"].includes((l as Layer).type) &&
        ["x", "y", "w", "h", "rotation", "opacity"].every((k) => typeof (l as unknown as Record<string, unknown>)[k] === "number"),
    );
  } catch {
    return [];
  }
}

/**
 * Keep-clear areas shown over the artboard on request (never exported). Stories and reels lose the
 * top and bottom to the app's own controls; every other size gets a plain margin to keep text off
 * the edge. Boxes are the areas to keep clear, in design px.
 */
export function safeAreas(size: { id: string; w: number; h: number }): { label: string; boxes: Box[] } {
  if (size.id === "story") {
    return {
      label: "Kept clear of the app's controls",
      boxes: [
        { x: 0, y: 0, w: size.w, h: 250 },
        { x: 0, y: size.h - 340, w: size.w, h: 340 },
      ],
    };
  }
  const m = Math.round(Math.min(size.w, size.h) * 0.05);
  return {
    label: "A 5% margin from the edge",
    boxes: [
      { x: 0, y: 0, w: size.w, h: m },
      { x: 0, y: size.h - m, w: size.w, h: m },
      { x: 0, y: m, w: m, h: size.h - 2 * m },
      { x: size.w - m, y: m, w: m, h: size.h - 2 * m },
    ],
  };
}
