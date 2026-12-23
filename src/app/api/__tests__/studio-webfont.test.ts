/** Studio's web-font proxy fetches each family alone and retries at 400 (§430). */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth/effective-user", () => ({ requireAuthedUser: async () => ({ id: "u" }) }));

import { GET } from "../studio/webfont/route";

const face = (fam: string, w: number) =>
  `@font-face { font-family: '${fam}'; font-style: normal; font-weight: ${w}; src: url(https://fonts.gstatic.com/${fam.replace(/ /g, "")}${w}.woff2) format('woff2'); unicode-range: U+0000-00FF; }`;

afterEach(() => vi.unstubAllGlobals());

describe("studio webfont", () => {
  it("keeps a good family when another lacks a weight, retrying that one at 400", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = String(input);
      asked.push(url);
      if (url.includes("fonts.gstatic.com")) return new Response(new Uint8Array([1, 2, 3]));
      if (url.includes("family=Inter:")) return new Response(face("Inter", 700));
      if (url.includes("family=Lobster:wght@400&")) return new Response(face("Lobster", 400));
      return new Response("bad", { status: 400 }); // Lobster at 400;600;700
    });
    const res = await GET(new Request("http://x/api/studio/webfont?f=Inter:400,600,700&f=Lobster:400,600,700"));
    const css = await res.text();
    expect(css).toContain("font-family:'Inter'");
    expect(css).toContain("font-family:'Lobster'");
    expect(asked.filter((u) => u.includes("googleapis")).length).toBe(3);
    expect(res.headers.get("cache-control")).toContain("immutable");
  });

  it("caches a total failure only briefly", async () => {
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    const res = await GET(new Request("http://x/api/studio/webfont?f=Inter:400"));
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
  });
});
