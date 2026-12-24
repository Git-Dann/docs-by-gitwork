import { beforeEach, describe, expect, it, vi } from "vitest";

const { headMock } = vi.hoisted(() => ({ headMock: vi.fn<(url: string) => Promise<number>>() }));
vi.mock("../_types", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../_types")>()),
  headRequest: (url: string) => headMock(url),
}));

import type { ExtendedCheckContext } from "../_types";
import { runVibeCodeHygieneChecks } from "../vibe-code-hygiene";

// Every address on the test site is missing except those in `live`, so anything the check follows
// by mistake shows up as a broken link.
let live: Set<string>;
let asked: string[];
beforeEach(() => {
  live = new Set();
  asked = [];
  headMock.mockImplementation(async (url) => {
    if (!url.includes("pulse-check-nonexistent")) asked.push(url);
    return live.has(url) ? 200 : 404;
  });
});

async function links(url: string, head: string, body: string, finalUrl = url) {
  const html = `<!doctype html><html lang="en"><head><title>Acme</title>${head}</head><body><h1>Acme</h1>${body}</body></html>`;
  const checks = await runVibeCodeHygieneChecks({
    pageResult: { ok: true, status: 200, headers: { "content-type": "text/html" }, html, responseTimeMs: 1, finalUrl },
    httpsUrl: url,
    hostname: new URL(url).hostname,
    platform: "MARKETING_SITE",
    ctx: { isPaymentEnabled: false, isAuthEnabled: false, isSaas: false, isMobileApp: false, hasBackend: false, authMethod: "unknown" },
    htmlLower: html.toLowerCase(),
    catchAll200: false,
  } satisfies ExtendedCheckContext);
  return checks.find((c) => c.checkKey === "vibe_broken_links");
}

describe("vibe_broken_links follows only links a visitor can click", () => {
  it("ignores a CDN asset, a search description file and a base64 attribute", async () => {
    // stripe.com
    live.add("https://stripe.com/pricing");
    expect((await links(
      "https://stripe.com",
      `<link rel="preload" as="image" href="https://b.stripecdn.com/mkt-ssr-statics/assets/wave.webp"><link rel="preload" href="/mkt-ssr-statics/assets/wave.webp">`,
      `<a href="https://b.stripecdn.com/docs/file.pdf">File</a><a href="/pricing">Pricing</a>`,
    ))?.status).toBe("PASS");
    // gov.uk
    live.add("https://www.gov.uk/browse/tax");
    expect((await links(
      "https://www.gov.uk",
      `<link rel="search" type="application/opensearchdescription+xml" href="/search/opensearch.xml">`,
      `<a href="/browse/tax">Tax</a>`,
    ))?.status).toBe("PASS");
    // otto.de
    live.add("https://www.otto.de/service/");
    expect((await links(
      "https://www.otto.de",
      "",
      `<a base64-href="L3NlcnZpY2Uv" data-href="/x">Service</a><oc-link-v2 base64-href="L3NlcnZpY2Uv">Service</oc-link-v2><a href="/service/">Service</a>`,
    ))?.status).toBe("PASS");
    expect(asked).toEqual(["https://stripe.com/pricing", "https://www.gov.uk/browse/tax", "https://www.otto.de/service/"]);
  });

  it("still finds a same-site 404, however the link is written", async () => {
    const one = await links("https://acme.test", "", `<a class="a > b" href='/gone'>Gone</a>`);
    expect(one?.status).toBe("WARN");
    expect(one?.evidence).toBe("https://acme.test/gone");
    expect((await links("https://acme.test", "", `<A HREF=/gone>Gone</A>`))?.evidence).toBe("https://acme.test/gone");
    expect((await links("https://acme.test", "", `<a href="https://www.acme.test/gone">Gone</a>`))?.status).toBe("WARN");
    expect((await links("https://acme.test", "", `<a href="/a">a</a><a href="/b">b</a><a href="/c">c</a>`))?.status).toBe("FAIL");
  });

  it("resolves against <base href>, or the address the page ended up at", async () => {
    live.add("https://acme.test/docs/intro");
    expect((await links("https://acme.test", `<base href="/docs/">`, `<a href="intro">Intro</a>`))?.status).toBe("PASS");
    expect((await links("https://acme.test", "", `<a href="intro">Intro</a>`, "https://acme.test/docs/"))?.status).toBe("PASS");
    expect((await links("https://acme.test", "", `<a href="intro">Intro</a>`))?.evidence).toBe("https://acme.test/intro");
    // A base on another host makes every relative link another site's.
    expect(await links("https://acme.test", `<base href="https://cdn.other.test/">`, `<a href="intro">Intro</a>`)).toBeUndefined();
  });

  it("asks for the address as linked, and skips links that go nowhere else", async () => {
    live.add("https://acme.test/item?id=3&size=l");
    const c = await links(
      "https://acme.test",
      "",
      `<a href="/item?id=3&amp;size=l#reviews">Item</a><a href="#top">Top</a><a href="/">Home</a><a href="/cdn-cgi/l/email-protection#a1b2">Email</a>` +
        `<a href="mailto:a@acme.test">Email</a><!-- <a href="/old">Old</a> --><script>const t = '<a href="/tpl">x</a>';</script>`,
    );
    expect(c?.status).toBe("PASS");
    expect(asked).toEqual(["https://acme.test/item?id=3&size=l"]);
  });
});
