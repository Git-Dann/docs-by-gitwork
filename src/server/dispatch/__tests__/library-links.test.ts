/**
 * Links as sources of truth in Dispatch's library (§303): a page's readable text, what a response
 * is, the SSRF-guarded fetch that refuses what it can't keep, and the Pin/Lower/Exclude weights.
 */
import { describe, expect, it, vi } from "vitest";

const fetchScannableUrl = vi.fn();
vi.mock("@/server/pulse-lite/url-guard", () => {
  class UrlNotScannableError extends Error {}
  return {
    UrlNotScannableError,
    assertScannableUrl: vi.fn(async (raw: string) => {
      if (/localhost|127\.0\.0\.1|10\.0\./.test(raw)) throw new UrlNotScannableError("That host can't be scanned.");
      return { url: new URL(/^https?:/.test(raw) ? raw : `https://${raw}`).toString(), hostname: "x", addresses: ["93.184.216.34"] };
    }),
    fetchScannableUrl: (...a: unknown[]) => fetchScannableUrl(...a),
  };
});

import { asPriority, weighScore } from "@/lib/dispatch/library";
import { decodeEntities, htmlToText, kindForResponse, linkName, pageTitle } from "@/lib/dispatch/web-page";
import { fetchSource, SourceFetchError } from "../library-web";

const page = (body: string, head = "<title>Orders API &amp; webhooks</title>") => `<!doctype html><html><head>${head}<style>.x{}</style></head><body>${body}</body></html>`;

describe("a web page's readable text", () => {
  it("keeps headings, lists and tables as light Markdown, and drops scripts, styles and forms", () => {
    const text = htmlToText(
      page(`<h1>Orders</h1><p>Create an order with <code>POST /v2/orders</code>.</p><script>track()</script>
        <ul><li>id &ndash; string</li><li>total &pound; pence</li></ul>
        <table><tr><th>Code</th><th>Means</th></tr><tr><td>409</td><td>Duplicate</td></tr></table>
        <form><input name="q"><button>Search</button></form>`),
    );
    expect(text).toContain("# Orders");
    expect(text).toContain("Create an order with POST /v2/orders.");
    expect(text).toContain("- id – string\n- total £ pence");
    expect(text).toContain("| Code | Means |\n| 409 | Duplicate |");
    expect(text).not.toMatch(/track\(\)|Search|\.x\{\}/);
  });

  it("reads a table whose cells wrap their text in other markup as one line a row", () => {
    const text = htmlToText(page(`<table><tr><td><div><a href="/a">src</a></div></td><td><span>Initial commit</span></td><td></td></tr></table>`));
    expect(text).toBe("| src | Initial commit |");
  });

  it("drops empty list items, like an icon-only link", () => {
    expect(htmlToText(page(`<ul><li><a href="/"><svg></svg></a></li><li>Code</li></ul>`))).toBe("- Code");
  });

  it("prefers <main> over the site's navigation and footer when it holds the page", () => {
    const main = `<main><h2>Rate limits</h2><p>${"Each key may send 100 requests a minute. ".repeat(15)}</p></main>`;
    const text = htmlToText(page(`<nav>Home Pricing Blog</nav>${main}<footer>© Acme</footer>`));
    expect(text).toContain("## Rate limits");
    expect(text).not.toMatch(/Pricing|© Acme/);
  });

  it("drops nav and footer even without a <main>", () => {
    const text = htmlToText(page(`<header><nav>Menu</nav></header><div><p>The body.</p></div><footer>Legal</footer>`));
    expect(text).toBe("The body.");
  });

  it("titles from og:title, then <title>, decoded", () => {
    expect(pageTitle(page(""))).toBe("Orders API & webhooks");
    expect(pageTitle(page("", '<meta property="og:title" content="Orders reference"><title>x</title>'))).toBe("Orders reference");
    expect(pageTitle("<p>nothing</p>")).toBeNull();
    expect(decodeEntities("&#x27;a&#39; &bogus;")).toBe("'a' &bogus;");
  });

  it("names a link by its host and path", () => {
    expect(linkName("https://www.docs.example.com/api/orders/")).toBe("docs.example.com/api/orders");
  });
});

describe("what a response is", () => {
  it.each([
    ["text/html; charset=utf-8", "/", { kind: "web", mime: "text/html" }],
    ["application/pdf", "/terms", { kind: "pdf", mime: "application/pdf" }],
    ["text/markdown", "/README.md", { kind: "text", mime: "text/plain" }],
    ["application/json", "/openapi", { kind: "text", mime: "application/json" }],
    ["application/octet-stream", "/spec.docx", { detect: true }],
  ])("%s at %s", (type, path, want) => {
    expect(kindForResponse(type, path)).toEqual(want);
  });

  it("refuses what it can't read, saying what it was", () => {
    expect(kindForResponse("video/mp4", "/intro")).toEqual({ error: expect.stringContaining("video/mp4") });
  });
});

const res = (status: number, body: string, type = "text/html") => new Response(body, { status, headers: { "content-type": type } });

describe("fetching a link", () => {
  it("reads a public page and takes its title", async () => {
    fetchScannableUrl.mockResolvedValueOnce(res(200, page("<p>Hello</p>")));
    const got = await fetchSource("docs.example.com/api");
    expect(got).toMatchObject({ url: "https://docs.example.com/api", kind: "web", title: "Orders API & webhooks" });
    // Never with a cookie or credentials, and always through the guard.
    const init = fetchScannableUrl.mock.calls.at(-1)![1] as RequestInit;
    expect(JSON.stringify(init.headers)).not.toMatch(/cookie|authorization/i);
  });

  it("refuses a private address before any request is made", async () => {
    fetchScannableUrl.mockClear();
    await expect(fetchSource("http://127.0.0.1/admin")).rejects.toThrow(/can't be added/);
    expect(fetchScannableUrl).not.toHaveBeenCalled();
  });

  it.each([
    [401, /needs a sign-in/],
    [403, /needs a sign-in/],
    [404, /doesn't exist/],
    [500, /answered 500/],
  ])("explains a %s", async (status, why) => {
    fetchScannableUrl.mockResolvedValueOnce(res(status, "no"));
    await expect(fetchSource("https://docs.example.com/x")).rejects.toThrow(why);
  });

  it("refuses a page over 5 MB rather than keeping part of it", async () => {
    fetchScannableUrl.mockResolvedValueOnce(new Response("x", { headers: { "content-type": "text/html", "content-length": String(6 * 1024 * 1024) } }));
    await expect(fetchSource("https://docs.example.com/huge")).rejects.toBeInstanceOf(SourceFetchError);
  });

  it("checks a non-HTML link by its own bytes, like an upload", async () => {
    fetchScannableUrl.mockResolvedValueOnce(res(200, "%PDF-1.7 ...", "application/pdf"));
    expect(await fetchSource("https://example.com/terms")).toMatchObject({ kind: "pdf", title: null });
    fetchScannableUrl.mockResolvedValueOnce(res(200, "MZ\u0000\u0000binary", "application/octet-stream"));
    await expect(fetchSource("https://example.com/tool.pdf")).rejects.toBeInstanceOf(SourceFetchError);
  });
});

describe("a source's weight", () => {
  it("pins above an equal match, lowers below any normal match, and excludes entirely", () => {
    expect(weighScore(130, "pin")).toBeGreaterThan(weighScore(130, "normal"));
    expect(weighScore(20, "normal")).toBeGreaterThan(weighScore(160, "lower"));
    expect(weighScore(160, "lower")).toBeGreaterThan(0);
    expect(weighScore(500, "exclude")).toBe(0);
    expect(weighScore(0, "pin")).toBe(0);
  });

  it("reads an unknown stored value as normal", () => {
    expect(asPriority("weird")).toBe("normal");
    expect(asPriority(null)).toBe("normal");
  });
});
