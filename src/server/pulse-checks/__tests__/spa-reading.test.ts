// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { PulseScanCheckInput } from "@/types/pulse";
import type { ExtendedCheckContext } from "@/server/pulse-checks/_types";
import type { PageRenderer, RenderedPage } from "@/server/pulse-agents/render-agent";

// Client-rendered sites (Lovable, Bolt, Vite): what a visitor sees is read from the rendered
// page, what arrives before JavaScript is read from the served HTML, and the crawl opens the
// site's pages in a browser instead of reading the same empty shell for every address.
// No network: fetches answer from a table and the browser is a stub.

const HOME = "https://spa.example/";
const SHELL = `<!doctype html><html lang="en"><head><title>Spa</title><meta name="description" content="Template text."><meta name="viewport" content="width=device-width"><script type="module" src="/assets/index-abc123.js"></script></head><body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div></body></html>`;
const NAV = `<nav><a href="/">Home</a><a href="/plans">Plans</a><a href="/work">Work</a><a href="/about">About</a></nav>`;
const words = (topic: string) => Array.from({ length: 60 }, (_, i) => `${topic}${i}`).join(" ");
const drawn = (title: string, body: string, head = "") =>
  `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="Template text."><meta name="viewport" content="width=device-width">${head}</head><body><div id="root">${NAV}${body}</div></body></html>`;
const page = (title: string, topic: string) =>
  drawn(title, `<main><h1>${title}</h1><p>${words(topic)}</p></main>`, `<meta name="description" content="About ${topic}." data-rh="true">`);
const NOT_FOUND = (path: string) => drawn("Page not found | Spa", `<h1>Page not found</h1><p>${path}</p>`);

const network = new Map<string, { status: number; body: string; type?: string }>();
vi.mock("@/server/pulse-lite/url-guard", async (orig) => ({
  ...(await orig<typeof import("@/server/pulse-lite/url-guard")>()),
  assertScannableUrl: async (url: string) => ({ url }),
  fetchScannableUrl: async (url: string) => {
    const hit = network.get(url) ?? { status: 200, body: SHELL };
    if (hit.status === -1) throw new Error(hit.body);
    return new Response(hit.body, { status: hit.status, headers: { "content-type": hit.type ?? "text/html" } });
  },
}));

const { assertHostResponding, recordTimeout, resetHostBreaker } = await import("@/server/pulse-checks/host-breaker");
const { runSiteCrawlAgent } = await import("@/server/pulse-agents/site-crawl-agent");
const { saysNotFound, isUndrawn } = await import("@/server/pulse-checks/site-crawl");
const { crawlEvidencePages, upgradeFromCrawl } = await import("@/server/pulse-checks/crawl-evidence");
const { visitorView } = await import("@/server/pulse-scan-extended");
const { runWcagChecks } = await import("@/server/pulse-checks/wcag");
const { runSocialMarketingChecks } = await import("@/server/pulse-checks/social-marketing");
const { applyAbsencePolicy } = await import("@/server/pulse-checks/absence-policy");
const { oneElementPerLine } = await import("@/server/pulse-agents/render-agent");
const { isEmptyShell } = await import("@/server/pulse-lite/spa-detect");

function site(pages: Record<string, string>) {
  const opened: string[] = [];
  let closed = 0;
  const renderer: PageRenderer = {
    read: async (url): Promise<RenderedPage> => {
      const path = new URL(url).pathname;
      opened.push(path);
      return { finalUrl: url, status: 200, headers: { "content-type": "text/html", "x-frame-options": "DENY" }, html: pages[path] ?? NOT_FOUND(path) };
    },
    close: async () => { closed += 1; },
  };
  return { renderer, opened, closed: () => closed };
}
const SITE = { "/": page("Spa home", "home"), "/plans": page("Plans | Spa", "plan"), "/work": page("Work | Spa", "work"), "/about": page("About | Spa", "about") };
const row = (checks: PulseScanCheckInput[], key: string) => checks.find((c) => c.checkKey === key)!;

describe("the crawl opens a client-rendered site in a browser", () => {
  it("reads the drawn pages, so titles, descriptions and links are judged", async () => {
    network.clear();
    const s = site(SITE);
    const { checks, observation } = await runSiteCrawlAgent(HOME, { openRenderer: async () => s.renderer });
    expect(observation?.rendered).toBe(true);
    expect(row(checks, "crawl_pages_read").status).toBe("PASS");
    expect(row(checks, "crawl_pages_read").detail).toContain("opened in a browser");
    // The template's description is on every page beside each page's own: not a duplicate.
    expect(row(checks, "crawl_meta_descriptions").status).toBe("PASS");
    expect(row(checks, "crawl_page_titles").status).toBe("PASS");
    expect(row(checks, "crawl_broken_internal_links").status).toBe("PASS");
    expect(s.closed()).toBe(1);
  });

  it("a link that opens the site's own not-found page is reported, after a second look", async () => {
    network.clear();
    const s = site({ ...SITE, "/about": undefined as unknown as string });
    const { checks } = await runSiteCrawlAgent(HOME, { openRenderer: async () => s.renderer });
    const links = row(checks, "crawl_broken_internal_links");
    expect(links.status).toBe("WARN");
    expect(links.detail).toContain("https://spa.example/about");
    expect(s.opened.filter((p) => p === "/about")).toHaveLength(2);
  });

  it("the same screen for every signed-out address is not a broken link", async () => {
    network.clear();
    const wall = drawn("Sign in | Spa", "<h1>Sign in</h1><form><input type=email><button>Continue</button></form>");
    const renderer = site({ "/": SITE["/"], "/plans": SITE["/plans"], "/work": SITE["/work"], "/about": wall }).renderer;
    const read = renderer.read;
    renderer.read = async (url, t) => (/__pulse_crawl_/.test(url) ? { ...(await read(url, t)), html: wall } : read(url, t));
    const { checks } = await runSiteCrawlAgent(HOME, { openRenderer: async () => renderer });
    expect(row(checks, "crawl_broken_internal_links").status).toBe("INCONCLUSIVE");
  });

  it("with nothing to compare against, a not-found page is left out but no link is called broken", async () => {
    network.clear();
    const renderer = site({ ...SITE, "/about": NOT_FOUND("/about") }).renderer;
    const read = renderer.read;
    renderer.read = async (url, t) => (/__pulse_crawl_/.test(url) ? { finalUrl: url, status: 0, headers: {}, html: "" } : read(url, t));
    const { checks } = await runSiteCrawlAgent(HOME, { openRenderer: async () => renderer });
    expect(row(checks, "crawl_broken_internal_links").status).toBe("INCONCLUSIVE");
    expect(row(checks, "crawl_pages_read").detail).toContain("Read 3 pages");
    expect(row(checks, "crawl_page_titles").status).toBe("PASS");
  });

  it("with no browser it says it could not look", async () => {
    network.clear();
    const { checks, observation } = await runSiteCrawlAgent(HOME, { openRenderer: async () => { throw new Error("no chromium"); } });
    expect(observation?.rendered).toBeUndefined();
    expect(checks.filter((c) => c.status !== "INCONCLUSIVE")).toEqual([]);
  });

  it("a browser that draws nothing is treated the same way", async () => {
    network.clear();
    const s = site({ "/": SHELL });
    const { observation } = await runSiteCrawlAgent(HOME, { openRenderer: async () => s.renderer });
    expect(observation?.rendered).toBeUndefined();
    expect(s.closed()).toBe(1);
  });

  it("a server-rendered site never starts a browser", async () => {
    network.clear();
    const body = (t: string) => `<html lang="en"><head><title>${t}</title></head><body>${NAV}<p>${words(t)} ${words(`${t}b`)}</p></body></html>`;
    for (const p of ["", "plans", "work", "about"]) network.set(`${HOME}${p}`, { status: 200, body: body(p || "home") });
    const openRenderer = vi.fn();
    const { observation } = await runSiteCrawlAgent(HOME, { openRenderer });
    expect(openRenderer).not.toHaveBeenCalled();
    expect(observation?.pages).toHaveLength(3);
  });

  it("pages it drew answer the checks the homepage could not", async () => {
    network.clear();
    const { observation } = await runSiteCrawlAgent(HOME, { openRenderer: async () => site(SITE).renderer });
    const held = (checkKey: string): PulseScanCheckInput => ({ category: "Missing Pages", checkKey, label: checkKey, status: "INCONCLUSIVE", detail: "?" });
    const [about, faq] = upgradeFromCrawl([held("about_page"), held("faq_page")], crawlEvidencePages(observation!));
    expect(about.status).toBe("PASS");
    expect(about.detail).toContain('Found at https://spa.example/about, titled "About | Spa"');
    expect(faq.status).toBe("INCONCLUSIVE");
  });
});

describe("the crawl's own reading of whether a site answers", () => {
  const served = (t: string) => `<html lang="en"><head><title>${t}</title></head><body>${NAV}<p>${words(t)} ${words(`${t}b`)}</p></body></html>`;

  it("reads a site whose odd paths timed out for other checks", async () => {
    network.clear();
    for (const p of ["", "plans", "work", "about"]) network.set(`${HOME}${p}`, { status: 200, body: served(p || "home") });
    recordTimeout(`${HOME}robots.txt`);
    recordTimeout(`${HOME}.well-known/security.txt`);
    expect(() => assertHostResponding(HOME)).toThrow();
    const { observation, collectorError } = await runSiteCrawlAgent(HOME);
    resetHostBreaker();
    expect(collectorError).toBeUndefined();
    expect(observation?.pages).toHaveLength(3);
  });

  it("when the homepage really does not answer, the error says why", async () => {
    network.clear();
    network.set(HOME, { status: -1, body: "getaddrinfo ENOTFOUND spa.example" });
    const { checks, collectorError } = await runSiteCrawlAgent(HOME);
    expect(collectorError).toBe("homepage did not answer: getaddrinfo ENOTFOUND spa.example");
    expect(checks.every((c) => c.status === "INCONCLUSIVE")).toBe(true);
  });
});

describe("telling a drawn page from an empty one", () => {
  it("a short sign-in page the browser drew is a page; the shell is not", () => {
    const signIn = SHELL.replace(`<div id="root"></div>`, `<div id="root"><h1>Sign in</h1><input><button>Go</button></div>`);
    expect(isUndrawn(signIn, true)).toBe(false);
    expect(isUndrawn(SHELL, true)).toBe(true);
  });
  it("only a page that says so is a not-found page", () => {
    expect(saysNotFound(NOT_FOUND("/x"))).toBe(true);
    expect(saysNotFound(SITE["/plans"])).toBe(false);
  });
  it("a mount point after a long <head> is still an empty shell", () => {
    const long = SHELL.replace("</head>", `<style>${".a{color:red}".repeat(600)}</style></head>`);
    expect(isEmptyShell(long)).toBe(true);
    // A short server-rendered page with the same marker holds its content already.
    expect(isEmptyShell(long.replace(`<div id="root"></div>`, `<div id="root"><h1>Sign in</h1><form><input></form></div>`))).toBe(false);
  });
});

describe("which HTML a check reads", () => {
  const ctxFor = (served: string, contentHtml: string): ExtendedCheckContext => ({
    pageResult: { status: 200, headers: {}, html: served, finalUrl: HOME } as unknown as ExtendedCheckContext["pageResult"],
    httpsUrl: HOME, hostname: "spa.example", platform: "WEB_APP", ctx: {} as ExtendedCheckContext["ctx"],
    htmlLower: contentHtml.toLowerCase(), catchAll200: true, contentHtml,
  });

  it("accessibility checks judge the rendered page", async () => {
    const rendered = drawn("Spa", `<a href="#main">Skip to content</a><main id="main"><img src="/a.png"></main>`);
    const before = await runWcagChecks(ctxFor(SHELL, SHELL));
    const after = await runWcagChecks(visitorView(ctxFor(SHELL, rendered)));
    expect(row(before, "skip_to_main_content").status).toBe("WARN");
    expect(row(after, "skip_to_main_content").status).toBe("PASS");
    // And a real fault that only exists once rendered is found.
    expect(row(before, "images_have_alt").status).toBe("PASS");
    expect(row(after, "images_have_alt").status).toBe("FAIL");
  });

  it("link-preview tags are judged on the served HTML, which is all a social network reads", async () => {
    const og = `<meta property="og:image" content="https://spa.example/og.png">`;
    const added = await runSocialMarketingChecks(ctxFor(SHELL, drawn("Spa", "<main></main>", og)));
    expect(row(added, "social_og_image_present").status).toBe("WARN");
    const served = await runSocialMarketingChecks(ctxFor(SHELL.replace("</head>", `${og}</head>`), drawn("Spa", "<main></main>")));
    expect(row(served, "social_og_image_present").status).toBe("PASS");
  });

  it("images hidden from assistive technology do not count as missing alt text", async () => {
    const hidden = `<img class="spacer" aria-hidden="true">`.repeat(8);
    const good = await runSocialMarketingChecks(ctxFor(SHELL, drawn("Spa", `${hidden}<img src="/a.png" alt="A">`)));
    expect(row(good, "social_image_alt_coverage").status).toBe("PASS");
    const bad = await runSocialMarketingChecks(ctxFor(SHELL, drawn("Spa", `${hidden}<img src="/a.png" alt="A"><img src="/b.png"><img src="/c.png">`)));
    expect(row(bad, "social_image_alt_coverage").status).toBe("WARN");
  });

  it("a server-rendered page is read as served, unchanged", () => {
    const ctx = ctxFor(SITE["/"], SITE["/"]);
    expect(visitorView(ctx)).toBe(ctx);
    expect(visitorView(ctxFor(SHELL, SITE["/"])).servedHtml).toBe(SHELL);
  });
});

describe("a page a browser gives back on one line", () => {
  const html = `<p>One interface</p><p>We provide support</p><a href="/login">Log in</a><button><img src="/x.svg" alt="Close"></button><button><img src="/y.svg"></button>`;
  it("does not join words from different elements", () => {
    const joined = /face.*id.*login/i;
    expect(joined.test(html)).toBe(true);
    expect(joined.test(oneElementPerLine(html))).toBe(false);
    expect(joined.test(oneElementPerLine(`<p>Use Face ID to login</p><p>x</p>`))).toBe(true);
  });
  it("an image's alt text names its button; an image without one does not", async () => {
    const out = row(await runWcagChecks({ pageResult: { status: 200, headers: {}, html, finalUrl: HOME } as unknown as ExtendedCheckContext["pageResult"], httpsUrl: HOME, hostname: "spa.example", platform: "WEB_APP", ctx: {} as ExtendedCheckContext["ctx"], htmlLower: html.toLowerCase(), catchAll200: false }), "buttons_have_names");
    expect(out.status).toBe("FAIL");
    expect(out.detail).toContain("1 button(s)");
    expect(out.evidence).toContain("/y.svg");
  });
});

describe("a row Pulse could not settle gives its own reason", () => {
  const warn = (checkKey: string): PulseScanCheckInput => ({ category: "SEO", checkKey, label: checkKey, status: "WARN", detail: "none found" });
  it("page-level things are not said to be behind sign-in", () => {
    for (const key of ["aria_roles_valid", "physical_address_footer", "search_engine_verified", "refund_policy", "google_business_profile", "keyboard_shortcuts_ui"]) {
      const out = applyAbsencePolicy(warn(key));
      expect(out.status, key).toBe("INCONCLUSIVE");
      expect(out.detail, key).not.toMatch(/sign-in|on the server/);
    }
    expect(applyAbsencePolicy(warn("search_engine_verified")).detail).toMatch(/DNS record/);
  });
  it("a page that asks not to be listed stays a FAIL", () => {
    const noindex: PulseScanCheckInput = { ...warn("meta_robots"), status: "FAIL", detail: "This page tells search engines not to list it (a robots meta tag with noindex)." };
    expect(applyAbsencePolicy(noindex)).toEqual(noindex);
    // An optional extra that is missing is still not a fault.
    expect(applyAbsencePolicy(warn("live_chat_signal")).status).not.toBe("WARN");
  });
  it("things that are behind sign-in still say so", () => {
    expect(applyAbsencePolicy(warn("password_reset")).detail).toMatch(/behind sign-in/);
  });
});
