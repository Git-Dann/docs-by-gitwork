// Studio Canvas — one design at another size (§294). Pure and tested: switching the artboard size
// re-lays the design rather than leaving it hanging off the edge, and "Download all sizes" uses the
// same rule for every size at once.
//
// The rule, per axis: a layer that spans the artboard (a background photo or band) stretches to the
// new one; a layer near an edge keeps to that edge, its margin scaled; anything else keeps its
// relative position. Sizes (and text, corners, strokes) scale by the smaller of the two ratios, so
// nothing grows past the new artboard.

import type { CanvasDoc, Layer } from "./model";
import { sizeById } from "./model";

type Axis = { pos: number; len: number };

function placeAxis(pos: number, len: number, from: number, to: number, s: number): Axis {
  const spans = len >= from * 0.95 && pos <= from * 0.03;
  if (spans) return { pos: pos * (to / from), len: len * (to / from) };
  const nl = len * s;
  const before = pos;
  const after = from - (pos + len);
  if (before <= after * 0.5) return { pos: before * s, len: nl }; // keeps to the start edge
  if (after <= before * 0.5) return { pos: to - after * s - nl, len: nl }; // keeps to the end edge
  return { pos: ((pos + len / 2) / from) * to - nl / 2, len: nl }; // keeps its relative centre
}

export function adaptLayers(layers: Layer[], from: { w: number; h: number }, to: { w: number; h: number }): Layer[] {
  if (from.w === to.w && from.h === to.h) return layers;
  const s = Math.min(to.w / from.w, to.h / from.h);
  return layers.map((l) => {
    const x = placeAxis(l.x, l.w, from.w, to.w, s);
    const y = placeAxis(l.y, l.h, from.h, to.h, s);
    const base = { ...l, x: Math.round(x.pos), y: Math.round(y.pos), w: Math.max(4, Math.round(x.len)), h: Math.max(4, Math.round(y.len)) };
    if (l.type === "text") return { ...base, sizePx: Math.max(6, Math.round(l.sizePx * s)) } as Layer;
    if (l.type === "image") return { ...base, radius: Math.round(l.radius * s) } as Layer;
    return {
      ...base,
      radius: Math.round(l.radius * s),
      stroke: { ...l.stroke, width: l.stroke.on ? Math.max(1, Math.round(l.stroke.width * s)) : l.stroke.width },
    } as Layer;
  });
}

/** The design re-laid for another artboard size. */
export function adaptDoc(doc: CanvasDoc, toSizeId: string): CanvasDoc {
  const from = sizeById(doc.sizeId);
  const to = sizeById(toSizeId);
  if (from.id === to.id) return doc;
  return { ...doc, sizeId: to.id, layers: adaptLayers(doc.layers, from, to) };
}
