import { describe, expect, it } from "vitest";
import { withoutTracking } from "@/lib/pulse-clean-url";
import { targetKey } from "@/lib/pulse-projects";
import { pulseScanCreateSchema } from "@/server/validators";

describe("withoutTracking", () => {
  it.each([
    ["https://shop.example/?srsltid=AfmBOo", "https://shop.example/"],
    ["https://shop.example/p?id=12&utm_source=news&utm_medium=email", "https://shop.example/p?id=12"],
    ["https://shop.example/p?UTM_Campaign=x&id=12&gclid=1&fbclid=2&msclkid=3&mc_eid=4#size", "https://shop.example/p?id=12#size"],
    ["shop.example?gclid=1", "shop.example"],
  ])("%s", (from, to) => expect(withoutTracking(from)).toBe(to));

  it.each([
    "https://shop.example/p?id=12&ref=footer", "https://shop.example/search?q=a%20b&&x=%zz", "https://shop.example/#/list?utm_source=x", "https://shop.example", "acme/shop", "",
  ])("leaves %s exactly as it was", (same) => expect(withoutTracking(same)).toBe(same));

  it("a scan asked for with a tagged address is stored with the clean one", () => {
    const scan = pulseScanCreateSchema.parse({ projectName: "Shop", inputType: "URL", inputUrl: " https://shop.example/p?id=1&srsltid=2 " });
    expect(scan.inputUrl).toBe("https://shop.example/p?id=1");
  });

  it("a tagged and a clean address are one project, so old scans already join up", () => {
    const key = (inputUrl: string) => targetKey({ inputUrl, inputGithubRepo: null } as Parameters<typeof targetKey>[0]);
    expect(key("https://shop.example/p?srsltid=1")).toBe(key("https://shop.example/p"));
    expect(key(withoutTracking("https://shop.example/p?srsltid=1"))).toBe(key("https://shop.example/p?srsltid=1"));
  });
});
