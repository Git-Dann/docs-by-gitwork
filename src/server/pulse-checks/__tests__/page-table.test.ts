import { describe, expect, it } from "vitest";
import { buildPageTable, keepReported } from "../page-table";
import { confirmFaintText } from "../contrast-pixels";
import { evaluateSiteCrawl, type CrawlObservation, type FetchedPage } from "../site-crawl";
import { cropAround } from "@/lib/pulse-evidence";
import type { ScanEvidence } from "@/types/pulse-evidence";

const words = (seed: string) => Array.from({ length: 90 }, (_, i) => `${seed}${i}`).join(" ");
const doc = (seed: string, o: { title?: string; description?: string; lang?: string; viewport?: boolean; body?: string } = {}) =>
  `<!doctype html><html${o.lang === "" ? "" : ` lang="${o.lang ?? "en"}"`}><head>${o.title === "" ? "" : `<title>${o.title ?? seed}</title>`}${o.description === "" ? "" : `<meta name="description" content="${o.description ?? `About ${seed}`}">`}${o.viewport === false ? "" : `<meta name="viewport" content="width=device-width">`}</head><body><h1>${seed}</h1><p>${words(seed)}</p>${o.body ?? ""}</body></html>`;
const page = (url: string, body: string, status = 200): FetchedPage => ({ url, finalUrl: url, status, contentType: "text/html", headers: {}, body, ms: 120 });
const H = "https://example.com";
const obs = (over: Partial<CrawlObservation> = {}): CrawlObservation => ({
  home: page(`${H}/`, doc("home")), pages: [], catchAll: { status: 404, body: "" }, linkChecks: [], linksFound: 3,
  sitemap: { read: false, urlCount: 0, checks: [] }, robotsBlocked: 0, budgetExhausted: false, ...over,
});
const p = (path: string, body: string, status = 200) => ({ fetch: page(`${H}${path}`, body, status), kind: path === "/pricing" ? "pricing" as const : null, source: "link" as const });
const row = (t: ReturnType<typeof buildPageTable>, path: string) => t.rows.find((r) => new URL(r.url).pathname === path)!;
const texts = (t: ReturnType<typeof buildPageTable>, path: string) => row(t, path).problems.map((x) => x.text).join(" | ");

describe("the page table", () => {
  const faulty = obs({
    pages: [
      p("/pricing", doc("pricing", { title: "Same" })),
      p("/about", doc("about", { title: "", description: "", lang: "", viewport: false, body: `<script src="http://cdn.test/a.js"></script>` })),
      p("/team", doc("team", { title: "Same" })),
      p("/gone", "", 404), p("/wall", "", 403), p("/slow", "", 0),
    ],
    linkChecks: [{ url: `${H}/gone`, status: 404, from: [`${H}/pricing`] }],
  });

  it("lists each problem on the page that has it", () => {
    const t = buildPageTable(faulty, null);
    expect(texts(t, "/")).toBe("");
    expect(texts(t, "/pricing")).toContain("Same title as /team");
    expect(texts(t, "/pricing")).toContain("Links to /gone, which answers 404");
    for (const said of ["No page title", "No description", "what language", "zoomed out", "plain http"]) expect(texts(t, "/about")).toContain(said);
    expect(row(t, "/pricing")).toMatchObject({ kind: "Pricing", status: 200, outcome: "read", ms: 120 });
    expect(row(t, "/pricing").words).toBeGreaterThan(80);
  });

  it("a page that refused or did not answer is never a problem page", () => {
    const t = buildPageTable(faulty, null);
    expect(row(t, "/gone").outcome).toBe("missing");
    expect(row(t, "/wall")).toMatchObject({ outcome: "blocked", problems: [], words: null });
    expect(row(t, "/slow")).toMatchObject({ outcome: "unread", problems: [] });
  });

  it("says nothing about a sound site", () => {
    const t = buildPageTable(obs({ pages: [p("/pricing", doc("pricing")), p("/about", doc("about")), p("/team", doc("team"))] }), null);
    expect(t.rows.flatMap((r) => r.problems)).toEqual([]);
  });

  it("never accuses a page of something the findings do not say", () => {
    for (const o of [faulty, obs({ pages: [p("/a", doc("a", { body: `<img src="/x.png">` })), p("/b", doc("b")), p("/c", doc("c"))] })]) {
      const checks = evaluateSiteCrawl(o);
      const status = new Map(checks.map((c) => [c.checkKey, c.status]));
      const { pages } = keepReported(checks, null, buildPageTable(o, null));
      for (const problem of pages!.rows.flatMap((r) => r.problems)) expect(["FAIL", "WARN"]).toContain(status.get(problem.checkKey as never));
      // And the other way: each crawl finding is on some page.
      const shown = new Set(pages!.rows.flatMap((r) => r.problems.map((x) => x.checkKey)));
      for (const c of checks) if ((c.status === "FAIL" || c.status === "WARN") && !/headers|sitemap/.test(c.checkKey)) expect(shown).toContain(c.checkKey);
    }
  });

  it("counts what the browser outlined, and drops a check that was switched off", () => {
    const evidence: ScanEvidence = { v: 1, pages: [{ url: `${H}/`, title: "home" }], shots: [], notes: [], totals: { rendered_text_contrast: 2, touch_target_size: 1 }, items: [
      { checkKey: "rendered_text_contrast", page: 0, selector: "p", text: "a", value: "", marks: [] },
      { checkKey: "rendered_text_contrast", page: 0, selector: "b", text: "b", value: "", marks: [] },
      { checkKey: "touch_target_size", page: 0, selector: "i", text: "", value: "", marks: [] },
    ] };
    const kept = keepReported([{ checkKey: "rendered_text_contrast", status: "FAIL" }], evidence, buildPageTable(obs(), evidence));
    expect(kept.pages!.rows[0].problems).toEqual([{ checkKey: "rendered_text_contrast", text: "2 pieces of text too faint to read easily", severity: "FAIL" }]);
    expect(kept.evidence!.items).toHaveLength(2);
    expect(kept.evidence!.totals).toEqual({ rendered_text_contrast: 2 });
  });
});

describe("faint text, asked of the picture", () => {
  const paint = (bg: number[], ink: number[]) => {
    const width = 40, height = 20, data = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) { const on = i % 5 === 0; const c = on ? ink : bg; data.set(c, i * 3); }
    return { data, width, height, channels: 3 };
  };
  const box = { x: 0, y: 0, w: 40, h: 20 };
  const said = { bg: "rgb(255, 255, 255)", ratio: 2.3, required: 4.5 };
  it("stands when the picture shows the same faint text", () => expect(confirmFaintText(paint([255, 255, 255], [170, 170, 170]), said, box).verdict).toBe("confirmed"));
  it("falls when the text is drawn dark enough", () => expect(confirmFaintText(paint([255, 255, 255], [50, 60, 90]), said, box).verdict).toBe("different"));
  it("falls when the background is not the one the styles gave", () => expect(confirmFaintText(paint([20, 20, 20], [170, 170, 170]), said, box).verdict).toBe("different"));
  it("falls when no text is drawn there at all", () => expect(confirmFaintText(paint([255, 255, 255], [255, 255, 255]), said, box).verdict).toBe("different"));
  it("cannot say when it is off the picture", () => expect(confirmFaintText(paint([255, 255, 255], [170, 170, 170]), said, { ...box, y: 400 }).verdict).toBe("unseen"));
});

describe("the crop around an element", () => {
  const shot = { width: 1440, height: 3000 };
  it("holds the element and stays on the picture, wherever it is", () => {
    for (const m of [[0, 0, 20, 20], [1400, 2980, 40, 20], [700, 1500, 60, 20], [0, 100, 1440, 60], [20, 200, 300, 2500]]) {
      const c = cropAround({ shot: "0-1440", x: m[0], y: m[1], w: m[2], h: m[3] }, shot);
      expect(c.x).toBeGreaterThanOrEqual(0); expect(c.y).toBeGreaterThanOrEqual(0);
      expect(c.x + c.w).toBeLessThanOrEqual(shot.width); expect(c.y + c.h).toBeLessThanOrEqual(shot.height + 1);
      expect(c.x).toBeLessThanOrEqual(m[0]); expect(c.x + c.w).toBeGreaterThanOrEqual(m[0] + m[2] - 1);
      expect(c.y).toBeLessThanOrEqual(m[1]);
    }
  });
});
