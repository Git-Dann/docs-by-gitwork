// @vitest-environment node
/**
 * December 2026 accuracy pass: page verdicts that fired on most good sites (Stripe, GOV.UK,
 * Monzo, Allbirds, TechCrunch) for something their page does not lack, or does not need.
 * Each is tested both ways. The network is faked at the one SSRF-guarded transport.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Route = (url: string) => Response | Error;
let route: Route = () => new Error("unset");

vi.mock("@/server/pulse-lite/url-guard", async (orig) => {
  const actual = await orig<typeof import("@/server/pulse-lite/url-guard")>();
  return {
    ...actual,
    fetchScannableUrl: vi.fn(async (url: string) => {
      const r = route(url);
      if (r instanceof Error) throw r;
      return r;
    }),
  };
});

import { pinnableSubresources, runUrlChecks } from "@/server/pulse-scan";

const res = (status: number, body: string, headers: Record<string, string> = {}) => {
  const r = new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...headers } });
  Object.defineProperty(r, "url", { value: "https://acme.com/" });
  return r;
};

async function scan(body: string, { host = "acme.com", head = "", headers = {} }: { host?: string; head?: string; headers?: Record<string, string> } = {}) {
  const html = `<!DOCTYPE html><html lang="en"><head><title>Acme</title>${head}</head><body><main><h1>Acme makes good things</h1><p>We have been making good things for our customers for a long time, and we are happy to help.</p>${body}</main></body></html>`;
  route = (url) => (new URL(url).pathname === "/" && new URL(url).hostname === host ? res(200, html, headers) : res(404, "not found", { "content-type": "text/plain" }));
  const out = await runUrlChecks(`https://${host}`, "WEB_APP");
  return (key: string) => out.checks.find((c) => c.checkKey === key);
}

const LOGIN = `<a href="/login">Log in</a>`;

// A whole page scan each: slow when the machine is busy.
vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => { route = () => new Error("unset"); });

describe("pages the site links are found where the site keeps them", () => {
  it("credits an About page, a help centre and docs under the site's own names", async () => {
    const at = await scan(`${LOGIN}<a href="/pages/our-story">Our story</a><a href="https://help.acme.com/en">Help</a><a href="https://docs.acme.com">Docs</a><a href="/whats-new">New</a>`);
    for (const key of ["about_page", "contact_page", "documentation", "changelog", "support_channel"]) {
      expect(at(key)?.status, key).toBe("PASS");
    }
  });
  it("an email link is a way to get in touch", async () => {
    const at = await scan(`<a href="mailto:hi@acme.com">Email us</a>`);
    expect(at("contact_page")?.status).toBe("PASS");
    expect(at("support_channel")?.status).toBe("PASS");
  });
  it("still reports a product with none of them, and another company's page is not credited", async () => {
    const at = await scan(`${LOGIN}<a href="https://support.google.com/x">Google</a><a href="/blog/about-pricing">Post</a>`);
    for (const key of ["about_page", "contact_page", "documentation", "changelog", "support_channel"]) {
      expect(["WARN", "FAIL"], key).toContain(at(key)?.status);
    }
  });
});

describe("a site is not faulted for lacking what only a product needs", () => {
  it("a brochure site owes no sign-in, pricing, docs, changelog or status page", async () => {
    const at = await scan(`<a href="/contact">Contact</a>`);
    for (const key of ["auth_ui_signals", "pricing_page", "documentation", "changelog", "status_page"]) {
      expect(["WARN", "FAIL"], key).not.toContain(at(key)?.status);
    }
  });
  it("a service people sign in to is still told it has no status page", async () => {
    expect((await scan(LOGIN))("status_page")?.status).toBe("WARN");
  });
  it("an accessibility statement is owed by public bodies and shops, and optional for others", async () => {
    expect((await scan(""))("accessibility_statement")?.status).toBe("NOT_APPLICABLE");
    expect((await scan(`<a href="/products/shoe">Shoe</a><a href="/cart">Basket</a>`))("accessibility_statement")?.status).toBe("WARN");
    expect((await scan("", { host: "www.example.gov.uk" }))("accessibility_statement")?.status).toBe("WARN");
  });
});

describe("cookie_consent needs a cookie to consent to", () => {
  it("no tracker and no banner is not a finding", async () => {
    expect((await scan(""))("cookie_consent")?.status).toBe("INCONCLUSIVE");
  });
  it("a tracker loaded with no banner still is, and says which", async () => {
    const c = (await scan("", { head: `<script async src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>` }))("cookie_consent");
    expect(c?.status).toBe("WARN");
    expect(c?.evidence).toMatch(/Google/);
  });
});

describe("subresource_integrity asks only about files a hash can pin", () => {
  it("vendor loaders and the site's own asset host are left alone", async () => {
    const at = await scan("", { head: `<script src="https://js.stripe.com/v3/"></script><script src="https://www.googletagmanager.com/gtm.js"></script><script src="https://cdn.acme.com/app.js"></script>` });
    expect(at("subresource_integrity")?.status).toBe("NOT_APPLICABLE");
  });
  it("a versioned public CDN file with no hash is still reported, with one it passes", async () => {
    const tag = (extra: string) => `<script src="https://cdnjs.cloudflare.com/ajax/libs/jquery/3.7.1/jquery.min.js"${extra}></script>`;
    const c = (await scan("", { head: tag("") }))("subresource_integrity");
    expect(c?.status).toBe("WARN");
    expect(c?.evidence).toContain("jquery/3.7.1");
    expect((await scan("", { head: tag(` integrity="sha512-abc" crossorigin="anonymous"`) }))("subresource_integrity")?.status).toBe("PASS");
  });
  it("polyfill.io fails, a floating version warns, and an unknown host is left open", async () => {
    const at = async (src: string) => (await scan("", { head: `<script src="${src}"></script>` }))("subresource_integrity");
    expect((await at("https://polyfill.io/v3/polyfill.min.js"))?.status).toBe("FAIL");
    expect((await at("https://cdn.jsdelivr.net/npm/lodash@latest/lodash.min.js"))?.status).toBe("WARN");
    const unknown = await at("https://lib.somebody.example/lib.js");
    expect(unknown?.status).toBe("INCONCLUSIVE");
    expect(unknown?.detail).toContain("lib.somebody.example");
  });
  it("a floating version cannot be pinned", () => {
    expect(pinnableSubresources(`<script src="https://unpkg.com/htmx.org@2"></script>`)).toEqual([]);
    expect(pinnableSubresources(`<script src="https://unpkg.com/htmx.org@2.0.1"></script>`)).toHaveLength(1);
  });
});

describe("harmless page details", () => {
  it("a wildcard CORS header on a public page is not a finding; with credentials it is", async () => {
    expect((await scan("", { headers: { "access-control-allow-origin": "*" } }))("cors_not_wildcard")?.status).toBe("NOT_APPLICABLE");
    expect((await scan("", { headers: { "access-control-allow-origin": "*", "access-control-allow-credentials": "true" } }))("cors_not_wildcard")?.status).toBe("WARN");
  });
  it("`#/` in a script or an outside link is not this site's router; its own links are", async () => {
    expect((await scan(`<script>var x="#/definitions/a"</script><a href="https://stats.example.org/#/x">Stats</a>`))("no_hash_routing")?.status).toBe("PASS");
    expect((await scan(`<a href="#/settings">Settings</a>`))("no_hash_routing")?.status).toBe("WARN");
    expect((await scan(`<a href="/app#/settings">Settings</a>`))("no_hash_routing")?.status).toBe("WARN");
  });
  it("a support period is not a money-back guarantee", async () => {
    expect((await scan(`<p>30-day post-launch support</p>`))("money_back_signal")?.status).not.toBe("PASS");
    expect((await scan(`<p>30-day money-back guarantee</p>`))("money_back_signal")?.status).toBe("PASS");
  });
});

describe("terms_of_service is owed to people who sign up or pay", () => {
  it("an agency site with neither is not failed for having no terms", async () => {
    expect((await scan(`<a href="/privacy">Privacy</a>`))("terms_of_service")?.status).toBe("NOT_APPLICABLE");
  });
  it("a product with accounts still is", async () => {
    expect((await scan(LOGIN))("terms_of_service")?.status).toBe("FAIL");
  });
});

describe("asked only where it applies, and only once it was looked at", () => {
  it("analytics that may load after consent, and an FAQ beside a contact page, are not findings", async () => {
    const at = await scan(`<a href="/contact">Contact</a>`);
    expect(at("analytics_present")?.status).toBe("INCONCLUSIVE");
    expect(at("faq_page")?.status).toBe("NOT_APPLICABLE");
    expect(at("cookie_policy_page")?.status).toBe("NOT_APPLICABLE");
    expect(at("country_region_selector")?.status).toBe("NOT_APPLICABLE");
  });
  it("a shop with no help at all, or a tracker with no cookie policy, still is", async () => {
    const at = await scan(`<a href="/products/shoe">Shoe</a>`, { head: `<script async src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>` });
    expect(at("faq_page")?.status).toBe("WARN");
    expect(at("cookie_policy_page")?.status).toBe("WARN");
    expect(at("country_region_selector")?.status).toBe("WARN");
  });
  it("a source map is a finding only when it can be downloaded", async () => {
    const html = `<!DOCTYPE html><html lang="en"><head><title>Acme</title></head><body><h1>Acme</h1><script>var a=1;//# sourceMappingURL=https://cdn.acme.com/app.js.map\n</script></body></html>`;
    const at = async (map: Response) => {
      route = (url) => (url.endsWith("app.js.map") ? map : new URL(url).pathname === "/" ? res(200, html) : res(404, "not found"));
      return (await runUrlChecks("https://acme.com", "WEB_APP")).checks.find((c) => c.checkKey === "no_exposed_source_maps")?.status;
    };
    expect(await at(res(403, "Forbidden"))).toBe("PASS");
    expect(await at(res(200, `{"version":3,"sources":["a.ts"],"mappings":"AAAA"}`))).toBe("WARN");
    expect(await at(res(503, "busy"))).toBe("INCONCLUSIVE");
  });
  it("a template inside a script does not unbalance the page's own markup", async () => {
    expect((await scan(`<script>var t="${"<div>".repeat(9)}"</script>`))("valid_html_parsing")?.status).toBe("PASS");
    expect((await scan("<div>".repeat(9)))("valid_html_parsing")?.status).toBe("WARN");
  });
});

describe("accessibility checks read the page's own markup", () => {
  it("an image in a script's text, or one whose alt a framework fills in, is not missing its alt", async () => {
    const at = await scan(`<script>var ad="<img src=\\"https://x.test/a.svg\\" />"</script><img :src='item.image' :alt='item.title'><img v-bind:alt="t" src="/b.png">`);
    expect(at("images_have_alt")?.status).toBe("PASS");
  });
  it("a real image with no alt still fails", async () => {
    expect((await scan(`<img src="/hero.png">`))("images_have_alt")?.status).toBe("FAIL");
  });
});

describe("custom_404_page judges only what was seen", () => {
  const html = `<!DOCTYPE html><html lang="en"><head><title>Acme</title><script src="/_next/static/app.js"></script></head><body><h1>Acme</h1></body></html>`;
  const at = async (key: string, bundle: string, missing: () => Response | Error) => {
    route = (url) => {
      const p = new URL(url).pathname;
      if (p === "/") return res(200, html);
      if (p === "/_next/static/app.js") return res(200, bundle, { "content-type": "application/javascript" });
      return p.includes("this-page-does-not-exist") ? missing() : res(404, "not found", { "content-type": "text/plain" });
    };
    return (await runUrlChecks("https://acme.com", "WEB_APP")).checks.find((c) => c.checkKey === key)?.status;
  };
  it("no answer for the missing page is not a missing 404 page; a bare one is", async () => {
    expect(await at("custom_404_page", "", () => new Error("timeout"))).toBe("INCONCLUSIVE");
    expect(await at("custom_404_page", "", () => res(503, "busy"))).toBe("INCONCLUSIVE");
    expect(await at("custom_404_page", "", () => res(404, "nope"))).toBe("WARN");
    expect(await at("custom_404_page", "", () => res(404, `<h1>Page not found</h1>${"<p>Try the menu.</p>".repeat(20)}`))).toBe("PASS");
  });
});
