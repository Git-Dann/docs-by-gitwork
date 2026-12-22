/**
 * Studio over MCP (§407). Pins what is the MCP's own: pictures survive a read-and-write round trip
 * (replies strip data: URIs), brand roles resolve to the design's brand, layer edits touch only what
 * belongs to the layer, the tools run through the Studio store and its permission check, and the
 * module map puts them in Labs, where /app/studio is.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
const store = vi.hoisted(() => ({
  createStudioTemplate: vi.fn(),
  deleteStudioTemplate: vi.fn(),
  getStudioTemplate: vi.fn(),
  listStudioDesigns: vi.fn(),
  updateStudioTemplate: vi.fn(),
  StudioDesignConflictError: class StudioDesignConflictError extends Error {},
}));
vi.mock("@/server/studio-templates", () => ({ ...store, STUDIO_KINDS: ["canvas", "screenshots", "icons"] }));
const brands = vi.hoisted(() => ({ listStudioBrands: vi.fn(), studioBrandForClientId: vi.fn() }));
vi.mock("@/server/studio-brand", () => brands);

import type { EffectiveUser } from "@/server/auth/effective-user";
import { textResult, stripHeavyMedia } from "@/server/mcp/tool-kit";
import {
  applyIconChanges,
  applyLayerChanges,
  buildStudioTools,
  colourOf,
  fillOf,
  fontOf,
  maskImages,
  restoreImages,
  studioImageSrc,
  summariseDesign,
} from "@/server/mcp/studio-tools";
import { GITWORK_BRAND, type StudioBrand } from "@/components/studio/brand-core";
import { makeImage, makeShape, makeText, type CanvasDoc } from "@/components/studio/canvas/model";
import { DEFAULT_ICON_STATE } from "@/components/studio/icons/config";
import { mcpToolModule, mcpToolUse } from "@/server/mcp/tool-modules";
import { areaOf } from "@/components/settings/mcp/tool-areas";

const user = { id: "u1", workspaceId: "w1", role: "ADMIN", permissions: ["studio"] } as unknown as EffectiveUser;
const CLIENT_BRAND: StudioBrand = {
  ...GITWORK_BRAND,
  source: "client",
  name: "Acme",
  slug: "acme",
  colors: { ...GITWORK_BRAND.colors, primary: "#112233", accent: "#FF6600", onDark: "#FFFFFF", palette: ["#112233", "#FF6600"] },
  fontIds: { display: "poppins", body: "sans", mono: "mono" },
};
const PIC = "data:image/png;base64,AAAA";

const tools = buildStudioTools({ textResult, resolveClient: vi.fn(async (_u, input: string) => ({ id: `c-${input}`, slug: input, name: input })) });
const tool = (name: string) => {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`no ${name}`);
  return t;
};
const ID = "c" + "x".repeat(24);

function canvasDesign(doc: CanvasDoc) {
  return { id: ID, name: "Launch post", kind: "canvas", doc, clientId: "c-acme", clientSlug: "acme", clientName: "Acme", createdAt: "", updatedAt: "", createdByName: "Dan" };
}

beforeEach(() => {
  vi.clearAllMocks();
  brands.studioBrandForClientId.mockResolvedValue({ brand: CLIENT_BRAND, hasDesignSystem: true });
  store.updateStudioTemplate.mockImplementation(async (_u, id: string, input: { doc?: unknown }) => ({ ...canvasDesign(input.doc as CanvasDoc), id }));
});

describe("pictures over MCP", () => {
  it("shows [image] where a data: URI was, which a reply would otherwise null out", () => {
    const doc = { layers: [{ id: "a", src: PIC }], background: { kind: "solid", color: "#000" } };
    expect(stripHeavyMedia(doc)).toEqual({ layers: [{ id: "a", src: null }], background: { kind: "solid", color: "#000" } });
    expect(maskImages(doc)).toEqual({ layers: [{ id: "a", src: "[image]" }], background: { kind: "solid", color: "#000" } });
  });

  it("puts the saved picture back by layer id, even after the layers are reordered", () => {
    const saved = { layers: [{ id: "a", src: PIC }, { id: "b", text: "hi" }] };
    const incoming = { layers: [{ id: "b", text: "hello" }, { id: "a", src: "[image]" }] };
    expect(restoreImages(incoming, saved)).toEqual({ layers: [{ id: "b", text: "hello" }, { id: "a", src: PIC }] });
  });

  it("restores a null that used to be a picture, and keeps a null that never was", () => {
    const saved = { foreground: PIC, darkArt: { image: null } };
    expect(restoreImages({ foreground: null, darkArt: { image: null } }, saved)).toEqual(saved);
  });

  it("refuses [image] with no saved picture behind it", () => {
    expect(() => restoreImages({ layers: [{ id: "new", src: "[image]" }] }, { layers: [] })).toThrow(/no saved picture/);
  });

  it("takes https links through Studio's image proxy, and data URIs as they are", () => {
    expect(studioImageSrc("https://x.test/a.png")).toBe("/api/studio/image-proxy?url=https%3A%2F%2Fx.test%2Fa.png");
    expect(studioImageSrc(PIC)).toBe(PIC);
    expect(() => studioImageSrc("javascript:alert(1)")).toThrow();
  });
});

describe("brand words", () => {
  it("resolves colour roles to the design's brand", () => {
    expect(colourOf("accent", CLIENT_BRAND)).toBe("#FF6600");
    expect(colourOf("on dark", CLIENT_BRAND)).toBe("#FFFFFF");
    expect(colourOf("#abcdef", CLIENT_BRAND)).toBe("#abcdef");
    expect(() => colourOf("blueish", CLIENT_BRAND)).toThrow(/isn't a colour/);
  });

  it("resolves font roles and names", () => {
    expect(fontOf("display", CLIENT_BRAND)).toBe("poppins");
    expect(fontOf("Inter", CLIENT_BRAND)).toBe("sans");
    expect(() => fontOf("Comic Sans", CLIENT_BRAND)).toThrow(/No Studio font/);
  });

  it("builds solid, gradient and brand-preset fills", () => {
    expect(fillOf({ color: "primary" }, CLIENT_BRAND)).toEqual({ kind: "solid", color: "#112233" });
    expect(fillOf({ gradient: { colors: ["primary", "accent"] } }, CLIENT_BRAND)).toEqual({
      kind: "linear",
      angle: 160,
      stops: [{ color: "#112233", at: 0 }, { color: "#FF6600", at: 100 }],
    });
    expect(fillOf({ preset: "primary" }, CLIENT_BRAND)).toEqual({ kind: "solid", color: "#112233" });
  });
});

describe("layer edits", () => {
  it("changes a text layer and names what didn't apply", () => {
    const t = makeText({ id: "t1", text: "Old", name: "Old" });
    const { layer, ignored } = applyLayerChanges(t, { text: "New words", color: "accent", font: "display", fit: "contain" }, CLIENT_BRAND);
    expect(layer).toMatchObject({ text: "New words", name: "New words", color: "#FF6600", font: "poppins" });
    expect(ignored).toEqual(["fit"]);
  });

  it("keeps a renamed text layer's own name when its words change", () => {
    const t = { ...makeText({ id: "t1", text: "Old" }), name: "Headline", customName: true };
    expect(applyLayerChanges(t, { text: "New" }, CLIENT_BRAND).layer.name).toBe("Headline");
  });

  it("swaps a picture through the proxy and stops treating it as the brand logo", () => {
    const im = makeImage(PIC, { id: "i1", brandLogo: true });
    const { layer } = applyLayerChanges(im, { imageUrl: "https://x.test/b.png" }, CLIENT_BRAND);
    expect(layer).toMatchObject({ src: "/api/studio/image-proxy?url=https%3A%2F%2Fx.test%2Fb.png" });
    expect((layer as { brandLogo?: boolean }).brandLogo).toBeUndefined();
  });

  it("gives a shape a colour as a solid fill", () => {
    const { layer } = applyLayerChanges(makeShape({ id: "s1" }), { color: "primary" }, CLIENT_BRAND);
    expect(layer).toMatchObject({ fill: { kind: "solid", color: "#112233" } });
  });
});

describe("icons", () => {
  it("ticks only the platforms asked for, and sets dark artwork to separate when one is given", () => {
    const s = applyIconChanges(DEFAULT_ICON_STATE, { platforms: ["web"], darkArtworkUrl: "https://x.test/d.svg", appName: "Acme" }, CLIENT_BRAND);
    expect(s.platforms).toEqual({ ios: false, android: false, web: true, macos: false, watchos: false });
    expect(s.darkArt.mode).toBe("upload");
    expect(s.appName).toBe("Acme");
    expect(DEFAULT_ICON_STATE.appName).toBe("App"); // the defaults aren't changed
  });
});

describe("the tools", () => {
  it("say what a canvas holds, layer by layer", () => {
    const doc: CanvasDoc = { sizeId: "square", background: { kind: "solid", color: "#112233" }, layers: [makeText({ id: "t1", text: "Hello" }), makeImage(PIC, { id: "i1" })] };
    const out = summariseDesign("canvas", doc) as { size: string; layers: { picture?: string }[] };
    expect(out.size).toBe("Square post (1080 × 1080)");
    expect(out.layers[1].picture).toBe("uploaded");
  });

  it("edits a layer through the Studio store, keeping the uploaded picture", async () => {
    const doc: CanvasDoc = { sizeId: "square", background: { kind: "solid", color: "#112233" }, layers: [makeImage(PIC, { id: "i1" }), makeText({ id: "t1", text: "Hello", name: "Hello" })] };
    store.getStudioTemplate.mockResolvedValue(canvasDesign(doc));
    await tool("update_studio_layer").handler(user, { design: ID, layer: "Hello", set: { text: "Hi there" }, move: "back" });
    const saved = store.updateStudioTemplate.mock.calls[0][2].doc as CanvasDoc;
    expect(saved.layers.map((l) => l.id)).toEqual(["t1", "i1"]);
    expect(saved.layers[0]).toMatchObject({ text: "Hi there" });
    expect(saved.layers[1]).toMatchObject({ src: PIC });
  });

  it("makes a canvas from a template in the client's brand, with the words given", async () => {
    store.createStudioTemplate.mockResolvedValue({ id: "new" });
    store.getStudioTemplate.mockImplementation(async () => canvasDesign(store.createStudioTemplate.mock.calls[0][1].doc));
    await tool("create_studio_canvas").handler(user, { client: "acme", name: "Launch", template: "title", size: "square", texts: ["Big news"] });
    const input = store.createStudioTemplate.mock.calls[0][1];
    expect(input).toMatchObject({ clientSlug: "acme", name: "Launch", kind: "canvas" });
    expect(input.doc.sizeId).toBe("square");
    expect(input.doc.layers.some((l: { type: string; text?: string }) => l.type === "text" && l.text === "Big news")).toBe(true);
  });

  it("refuses a layer tool on a design that isn't a canvas", async () => {
    store.getStudioTemplate.mockResolvedValue({ ...canvasDesign({} as CanvasDoc), kind: "icons", doc: DEFAULT_ICON_STATE });
    await expect(tool("remove_studio_layer").handler(user, { design: ID, layer: "x" })).rejects.toThrow(/not a Canvas design/);
  });
});

describe("the catalogue", () => {
  const names = tools.map((t) => t.name);

  it("puts every Studio tool in Labs, where /app/studio is, and in the Studio area", () => {
    for (const n of names) {
      expect(mcpToolModule(n), n).toBe("labs");
      expect(areaOf(n).id, n).toBe("studio");
    }
  });

  it("counts the check as a read and every change as a write", () => {
    expect(mcpToolUse("check_studio_design")).toBe("read");
    for (const n of names.filter((x) => /^(create|add|update|remove|set|resize|rebrand|save|duplicate|delete)_/.test(x))) expect(mcpToolUse(n), n).toBe("write");
  });

  it("goes through the Studio store and brand, which check the studio permission, never Prisma itself", () => {
    const src = readFileSync(join(process.cwd(), "src/server/mcp/studio-tools.ts"), "utf8").replace(/^\s*(\*|\/\/).*$/gm, "");
    expect(src).not.toMatch(/@\/lib\/prisma/);
    expect(src).toMatch(/@\/server\/studio-templates/);
    const store = readFileSync(join(process.cwd(), "src/server/studio-templates.ts"), "utf8");
    for (const fn of ["getStudioTemplate", "updateStudioTemplate", "listStudioDesigns"]) {
      const body = store.slice(store.indexOf(`export async function ${fn}`));
      expect(body.slice(0, body.indexOf("\n}\n")), fn).toMatch(/assertStudio\(user\)/);
    }
    const brand = readFileSync(join(process.cwd(), "src/server/studio-brand.ts"), "utf8");
    expect(brand.match(/assertStudio\(user\);/g)?.length).toBe(2);
  });

  it("keeps the browser-only brand context out of the server", () => {
    const core = readFileSync(join(process.cwd(), "src/components/studio/brand-core.ts"), "utf8");
    expect(core).not.toMatch(/use client|from "react"|window\.|document\./);
  });
});

describe("a design saved by someone else in between (§430)", () => {
  const design = { ...canvasDesign({ sizeId: "ig-square", background: { kind: "solid", color: "#fff" }, layers: [] } as unknown as CanvasDoc), updatedAt: "2026-12-22T10:00:00.000Z" };

  it("saves only at the version it read, and runs the change once more on a clash", async () => {
    store.getStudioTemplate.mockResolvedValue(design);
    store.updateStudioTemplate
      .mockRejectedValueOnce(new store.StudioDesignConflictError("clash"))
      .mockImplementationOnce(async (_u, id: string) => ({ ...design, id, name: "New" }));
    await tool("update_studio_design").handler(user, { design: ID, name: "New" });
    expect(store.updateStudioTemplate).toHaveBeenCalledTimes(2);
    expect(store.getStudioTemplate).toHaveBeenCalledTimes(2);
    expect(store.updateStudioTemplate.mock.calls[0][2]).toMatchObject({ ifUpdatedAt: "2026-12-22T10:00:00.000Z", name: "New" });
  });

  it("reports a second clash instead of overwriting", async () => {
    store.getStudioTemplate.mockResolvedValue(design);
    store.updateStudioTemplate.mockRejectedValue(new store.StudioDesignConflictError("clash"));
    await expect(tool("update_studio_design").handler(user, { design: ID, name: "New" })).rejects.toThrow("clash");
    expect(store.updateStudioTemplate).toHaveBeenCalledTimes(2);
  });
});
