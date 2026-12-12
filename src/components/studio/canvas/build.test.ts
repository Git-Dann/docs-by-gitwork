import { describe, expect, it } from "vitest";
import { GITWORK_BRAND, type StudioBrand } from "../brand";
import { brandChecks } from "./brand-checks";
import { buildDoc } from "./build";
import { CANVAS_SIZES, CANVAS_TEMPLATES, sizeById } from "./model";
import { layerBounds, safeAreas } from "./selection";

// A warm client brand (red ground, yellow accent), so the templates are tried on more than Gitwork's navy.
const WARM: StudioBrand = {
  ...GITWORK_BRAND,
  source: "client",
  name: "Warm",
  slug: "warm",
  colors: { primary: "#B4372B", accent: "#F2C14E", ink: "#1C1A17", onDark: "#FFFFFF", neutralLight: "#F7F1E8", neutralDark: "#1C1A17", palette: ["#B4372B", "#F2C14E", "#F7F1E8", "#1C1A17"] },
};

describe("templates pass their own brand's checks at every size (§300)", () => {
  for (const brand of [GITWORK_BRAND, WARM]) {
    for (const t of CANVAS_TEMPLATES) {
      for (const s of CANVAS_SIZES) {
        it(`${brand.name} · ${t.id} · ${s.id}`, () => {
          expect(brandChecks(buildDoc(t.id, s.id, brand), s, brand)).toEqual([]);
        });
      }
    }
  }

  it("no two text layers overlap, and every layer stays on the canvas", () => {
    const hit = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    for (const t of CANVAS_TEMPLATES) {
      for (const s of CANVAS_SIZES) {
        const texts = buildDoc(t.id, s.id, GITWORK_BRAND).layers.filter((l) => l.type === "text").map(layerBounds);
        texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => expect(hit(a, b), `${t.id} · ${s.id}`).toBe(false)));
        for (const l of buildDoc(t.id, s.id, GITWORK_BRAND).layers) {
          const b = layerBounds(l);
          expect(b.x >= 0 && b.y >= 0 && b.x + b.w <= s.w && b.y + b.h <= s.h, `${t.id} · ${s.id} · ${l.name}`).toBe(true);
        }
      }
    }
  });

  it("a story keeps edge-to-edge layers full height and the rest out of the app's controls", () => {
    const story = sizeById("story");
    const [top, bottom] = safeAreas(story).boxes;
    for (const t of CANVAS_TEMPLATES) {
      const doc = buildDoc(t.id, "story", GITWORK_BRAND);
      for (const l of doc.layers) {
        const b = layerBounds(l);
        const full = b.y === 0 && b.h === story.h;
        if (!full && l.type === "text") expect(b.y >= top.h && b.y + b.h <= story.h - bottom.h).toBe(true);
      }
    }
  });
});
