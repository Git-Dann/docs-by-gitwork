import { describe, expect, it } from "vitest";
import { buildIco, MAC_ICONS, MAC_PX, macContentsJson, watchContentsJson, webManifest } from "./icon-formats";

describe("buildIco", () => {
  it("writes a header, one directory entry per image and the PNG bytes at their offsets", () => {
    const a = new Uint8Array([1, 2, 3]);
    const b = new Uint8Array([4, 5]);
    const ico = buildIco([{ px: 16, png: a }, { px: 256, png: b }]);
    const dv = new DataView(ico.buffer);
    expect([dv.getUint16(0, true), dv.getUint16(2, true), dv.getUint16(4, true)]).toEqual([0, 1, 2]);
    expect(ico[6]).toBe(16);
    expect(ico[22]).toBe(0); // 256 is written as 0
    expect(dv.getUint32(6 + 8, true)).toBe(3);
    const off1 = dv.getUint32(6 + 12, true);
    const off2 = dv.getUint32(22 + 12, true);
    expect(off1).toBe(6 + 32);
    expect([...ico.slice(off1, off1 + 3)]).toEqual([1, 2, 3]);
    expect([...ico.slice(off2, off2 + 2)]).toEqual([4, 5]);
    expect(ico.length).toBe(6 + 32 + 5);
  });
});

describe("asset catalogs", () => {
  it("macOS lists every point size at 1x and 2x, from one file per pixel size", () => {
    expect(MAC_ICONS).toHaveLength(10);
    expect(MAC_PX).toEqual([16, 32, 64, 128, 256, 512, 1024]);
    const json = JSON.parse(macContentsJson());
    expect(json.images.every((i: { idiom: string }) => i.idiom === "mac")).toBe(true);
    expect(json.images.find((i: { size: string; scale: string }) => i.size === "512x512" && i.scale === "2x").filename).toBe("icon_1024.png");
  });
  it("watchOS is one 1024 image for the watchos platform", () => {
    expect(JSON.parse(watchContentsJson()).images).toEqual([{ filename: "Icon-watch-1024.png", idiom: "universal", platform: "watchos", size: "1024x1024" }]);
  });
});

describe("webManifest", () => {
  it("names the app, shortens a long name and lists a maskable icon", () => {
    const m = JSON.parse(webManifest("  Wedge Golf Academy  ", "#122043", "#ffffff"));
    expect(m.name).toBe("Wedge Golf Academy");
    expect(m.short_name).toBe("Wedge Golf A");
    expect(m.icons.some((i: { purpose?: string }) => i.purpose === "maskable")).toBe(true);
    expect(JSON.parse(webManifest("", "#000", "#fff")).name).toBe("App");
  });
});
