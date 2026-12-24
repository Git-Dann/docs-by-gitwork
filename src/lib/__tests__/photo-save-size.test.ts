// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { SAVED_BYTES, cropToDataUrl, type PreparedPhoto } from "@/lib/photo-prepare";

const photo = { canvas: {} as HTMLCanvasElement, url: "blob:x", width: 1600, height: 1200 } as PreparedPhoto;
const tried: string[] = [];
/** A canvas whose JPEG weighs `weigh(side, quality)` bytes. */
function canvases(weigh: (side: number, quality: number) => number) {
  tried.length = 0;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect() {}, drawImage() {} } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done, type, q) {
    tried.push(`${this.width}@${q}`);
    done(new Blob([new Uint8Array(weigh(this.width, Number(q)))], { type }));
  });
}
afterEach(() => vi.restoreAllMocks());

describe("what's saved as a profile photo is always under 100KB (§472)", () => {
  it("an ordinary photo is saved at the first try", async () => {
    canvases(() => 60_000);
    expect(await cropToDataUrl(photo, { zoom: 1, x: 0.5, y: 0.5 })).toMatch(/^data:image\/jpeg/);
    expect(tried).toHaveLength(1);
  });

  it("a very detailed one loses quality first, then size, until it fits", async () => {
    canvases((side, q) => side * side * q);
    const saved = await cropToDataUrl(photo, { zoom: 1, x: 0.5, y: 0.5 });
    expect((saved.length - saved.indexOf(",")) * 0.75).toBeLessThanOrEqual(SAVED_BYTES + 3);
    expect(tried.slice(0, 2).every((t) => t.startsWith("640@"))).toBe(true);
    expect(Number(tried.at(-1)!.split("@")[0])).toBeLessThan(640);
  });

  it("never sends one that's still too big", async () => {
    canvases(() => 500_000);
    await expect(cropToDataUrl(photo, { zoom: 1, x: 0.5, y: 0.5 })).rejects.toThrow(/small enough/);
  });
});
