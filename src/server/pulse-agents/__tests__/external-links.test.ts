import { describe, expect, it } from "vitest";
import { checkExternalLinks, EXTERNAL_LIMITS, pickExternalLinks, type LinkDeps } from "../external-links";

const HOME = "https://acme.com/";
const page = (links: string[], url = HOME) => ({ url, links });

function net(answers: Record<string, number[] | "throw">, dead: string[] = []) {
  const asked: string[] = [];
  const busy = new Map<string, number>();
  let worst = 0;
  const deps: LinkDeps = {
    pauseMs: 0,
    fetch: (async (url: string, init: RequestInit) => {
      const host = new URL(url).hostname;
      asked.push(`${init.method} ${url}`);
      busy.set(host, (busy.get(host) ?? 0) + 1); worst = Math.max(worst, busy.get(host)!);
      await new Promise((r) => setTimeout(r, 1));
      busy.set(host, busy.get(host)! - 1);
      const a = answers[url];
      if (a === "throw") throw new Error("fetch failed");
      const status = (a?.length ?? 0) > 1 ? a!.shift()! : a?.[0] ?? 200;
      return new Response(init.method === "HEAD" ? null : "gone", { status });
    }) as unknown as LinkDeps["fetch"],
    dns: async (name) => ({ ok: true, records: [], status: dead.includes(name) ? 3 : 0 }),
  };
  return { deps, asked, worst: () => worst };
}
const status = async (n: ReturnType<typeof net>, url: string) => (await checkExternalLinks([page([url])], HOME, n.deps)).checks[0];

describe("which links are asked about", () => {
  it("other sites only, no share buttons or places that turn programs away, each once with its pages", () => {
    const { picked, found } = pickExternalLinks([
      page(["/about", "https://www.acme.com/x", "https://a.com/1#top", "https://a.com/1", "mailto:x@y.com", "https://www.linkedin.com/company/x", "https://x.com/intent/tweet?u=1", "https://blog.b.com/sharer/?u=1", "http://localhost/x"]),
      page(["https://a.com/1"], "https://acme.com/pricing"),
    ], HOME);
    expect(found).toBe(1);
    expect(picked).toEqual([{ url: "https://a.com/1", from: [HOME, "https://acme.com/pricing"] }]);
  });
  it("is capped, in total and for each host", () => {
    const busy = Array.from({ length: 20 }, (_, i) => `https://busy.com/${i}`);
    const many = Array.from({ length: 100 }, (_, i) => `https://h${i}.com/`);
    const { picked } = pickExternalLinks([page([...busy, ...many])], HOME);
    expect(picked).toHaveLength(EXTERNAL_LIMITS.links);
    expect(picked.filter((p) => p.url.includes("busy"))).toHaveLength(1);
  });
});

describe("what counts as broken", () => {
  it("a page that is there, and one whose server only refuses HEAD, are fine", async () => {
    expect((await status(net({ "https://a.com/": [200] }), "https://a.com/")).status).toBe(200);
    expect((await status(net({ "https://a.com/": [404, 200] }), "https://a.com/")).status).toBe(200);
  });
  it("404 is reported only when it is there twice", async () => {
    expect((await status(net({ "https://a.com/x": [404] }), "https://a.com/x")).status).toBe(404);
    expect((await status(net({ "https://a.com/x": [404, 404, 200] }), "https://a.com/x")).status).toBe(0);
  });
  it("bot walls, limits, server errors and silence are not broken links", async () => {
    for (const code of [403, 429, 500, 503]) expect((await status(net({ "https://a.com/": [code] }), "https://a.com/")).noDomain).toBeUndefined();
    const silent = await status(net({ "https://a.com/": "throw" }), "https://a.com/");
    expect(silent).toMatchObject({ status: 0 });
    expect(silent.noDomain).toBeUndefined();
  });
  it("a domain that no longer exists is", async () => {
    expect((await status(net({ "https://gone.com/": "throw" }, ["gone.com"]), "https://gone.com/")).noDomain).toBe(true);
  });
  it("never asks one host two things at once", async () => {
    const n = net({});
    await checkExternalLinks([page(["https://a.com/1", "https://a.com/2", "https://a.com/3", "https://b.com/"])], HOME, n.deps);
    expect(n.worst()).toBe(1);
  });
});
