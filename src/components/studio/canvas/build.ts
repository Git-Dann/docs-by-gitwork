// Studio Canvas — a template drawn for a size (§300). Portrait and square sizes take the template
// as drawn; two kinds need help, or the brand checks flag the templates themselves:
//   - landscape (Wide, the LinkedIn banner): the template is drawn in a square column;
//   - a story keeps its words clear of the app's controls: the template is laid out in the band
//     between the safe areas, and anything drawn edge to edge is stretched back to full height.

import type { StudioBrand } from "../brand-core";
import { sizeById, templateById, type CanvasDoc } from "./model";
import { safeAreas } from "./selection";

const BANNER_ASPECT = 2.5;

export function buildDoc(templateId: string, sizeId: string, brand: StudioBrand): CanvasDoc {
  const size = sizeById(sizeId);
  const tpl = templateById(templateId);
  if (size.w > size.h) {
    // The templates size their type by the width and space it by the height, so a landscape
    // canvas would crowd it. Draw it in a square column the canvas's height (every template is
    // right at Square), left for Wide, right for a banner (a LinkedIn profile photo covers the
    // lower left), and stretch anything drawn edge to edge across the whole canvas.
    const col = size.h;
    const dx = size.w / size.h > BANNER_ASPECT ? size.w - col : 0;
    const doc = tpl.build(brand, col, size.h);
    const layers = doc.layers.map((l) => (l.x <= 1 && l.w >= col - 1 ? { ...l, x: 0, w: size.w } : { ...l, x: l.x + dx }));
    return { ...doc, layers, sizeId: size.id };
  }
  if (size.id === "story") {
    const [top, bottom] = safeAreas(size).boxes;
    const bandH = size.h - top.h - bottom.h;
    const doc = tpl.build(brand, size.w, bandH);
    const layers = doc.layers.map((l) => (l.y <= 1 && l.h >= bandH - 1 ? { ...l, y: 0, h: size.h } : { ...l, y: l.y + top.h }));
    return { ...doc, layers, sizeId: size.id };
  }
  return { ...tpl.build(brand, size.w, size.h), sizeId: size.id };
}
