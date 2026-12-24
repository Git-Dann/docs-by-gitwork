// @vitest-environment node
//
// The policy Pulse hands out, enforced in a real browser on the page it was written from: nothing
// on the page is stopped, and an address the scan never saw is.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, HTTPRequest } from "puppeteer-core";
import { buildFixKit, kitFiles } from "@/lib/pulse-fix-kit";
import { emptyFixFacts, type FixFacts } from "@/lib/pulse-fix-kit/facts";
import { launchHeadlessBrowser } from "@/server/headless-browser";
import { createFactCollector } from "../fix-facts";

const suite = process.env.PUPPETEER_EXECUTABLE_PATH ? describe : describe.skip;

const SITE = "https://www.fixture-shop.com";
const CDN = "https://cdn.fixture-assets.com";
const API = "https://api.fixture-shop.com";
const FRAME = "https://widget.fixture-frames.com";
const UNSEEN = "https://unseen.fixture-other.com";
const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const GIF = Buffer.from(PIXEL.split(",")[1]!, "base64");

const home = (inline: string, extra = "") => `<!doctype html><html><head><title>Home | Fixture Shop</title>
<link rel="stylesheet" href="${CDN}/site.css"><style>h1{color:#123}</style><script src="${CDN}/lib.js"></script><script>${inline}</script></head>
<body><h1 style="margin:0">Fixture shop</h1><img src="${CDN}/a.gif"><img src="${PIXEL}" alt=""><input type="email" placeholder="Your email">
<iframe src="${FRAME}/w" title="w"></iframe><script src="/app.js"></script>${extra}</body></html>`;

const BODIES: Record<string, [type: string, body: string | Buffer]> = {
  [`${CDN}/site.css`]: ["text/css", `body{background:url(${CDN}/bg.gif)}`],
  [`${CDN}/lib.js`]: ["text/javascript", "window.lib=1"],
  [`${CDN}/a.gif`]: ["image/gif", GIF], [`${CDN}/bg.gif`]: ["image/gif", GIF],
  [`${SITE}/app.js`]: ["text/javascript", `fetch("${API}/v1").then(()=>{window.api=1})`],
  [`${API}/v1`]: ["application/json", "{}"],
  // What another site loads in its own frame is its own business.
  [`${FRAME}/w`]: ["text/html", `<script src="${UNSEEN}/inside-frame.js"></script>`],
  [`${UNSEEN}/inside-frame.js`]: ["text/javascript", ""],
};

suite("the generated Content-Security-Policy, enforced", () => {
  let browser: Browser;
  beforeAll(async () => { browser = await launchHeadlessBrowser({}); }, 30_000);
  afterAll(async () => { await browser?.close(); });

  async function open(html: string, headers: Record<string, string>, before?: (p: Awaited<ReturnType<Browser["newPage"]>>) => void) {
    const page = await browser.newPage();
    const asked: string[] = [];
    await page.setRequestInterception(true);
    page.on("request", (req: HTTPRequest) => {
      const url = req.url();
      if (url.startsWith("data:")) return void req.continue();
      asked.push(url);
      if (url === `${SITE}/`) return void req.respond({ status: 200, contentType: "text/html", headers, body: html });
      const hit = BODIES[url];
      void req.respond(hit ? { status: 200, contentType: hit[0], headers: { "access-control-allow-origin": "*" }, body: hit[1] } : { status: 404, body: "" });
    });
    await page.evaluateOnNewDocument(`window.stopped=[];document.addEventListener("securitypolicyviolation",(e)=>window.stopped.push(e.effectiveDirective+" "+e.blockedURI))`);
    before?.(page);
    await page.goto(`${SITE}/`, { waitUntil: "networkidle0", timeout: 15_000 });
    return { page, asked, stopped: (await page.evaluate("window.stopped")) as string[] };
  }

  /** Reads the page as a scan does, then takes the policy out of the file the kit writes. */
  async function policyFor(html: string, refetched: string | null) {
    const collector = createFactCollector(async () => refetched);
    const { page } = await open(html, {}, (p) => collector.watchPage(p));
    await collector.readPage(page);
    await page.close();
    const facts: FixFacts = { ...emptyFixFacts(), ...(await collector.finish()) };
    const kit = buildFixKit({ projectName: "Fixture", inputUrl: SITE, techStack: [], checks: [{ checkKey: "csp_header", status: "FAIL" }], facts }, { stack: "generic" });
    const line = kitFiles(kit).map((f) => f.content).join("\n").split("\n").find((l) => l.startsWith("Content-Security-Policy-Report-Only: "))!;
    return { facts, policy: line.slice(line.indexOf(": ") + 2) };
  }

  it("stops nothing on the page it was written from, with inline scripts allowed by hash", async () => {
    const html = home("window.ready=1");
    const { facts, policy } = await policyFor(html, html);
    expect(facts.resourceOrigins).toMatchObject({ script: [CDN, SITE], style: [CDN], frame: [FRAME], connect: [API] });
    expect(facts.site!.unlabelledFields).toHaveLength(1);
    expect(policy).toMatch(/script-src [^;]*'sha256-/);
    expect(policy).not.toMatch(/script-src [^;]*unsafe-inline/);
    expect(policy).not.toContain(UNSEEN);

    const { page, asked, stopped } = await open(html, { "content-security-policy": policy });
    expect(stopped).toEqual([]);
    expect(await page.evaluate("[window.lib,window.ready,window.api,document.images[0].naturalWidth,document.images[1].naturalWidth]")).toEqual([1, 1, 1, 1, 1]);
    for (const u of [`${CDN}/site.css`, `${CDN}/bg.gif`, `${FRAME}/w`]) expect(asked).toContain(u);
    await page.close();
  }, 60_000);

  it("stops a script, a picture, a request and an inline script that the scan never saw", async () => {
    const html = home("window.ready=1");
    const { policy } = await policyFor(html, html);
    const attacked = home("window.ready=1", `<script src="${UNSEEN}/x.js"></script><img src="${UNSEEN}/x.gif"><script>window.injected=1</script><script src="${CDN}/lib.js"></script>`);
    const { page, asked, stopped } = await open(attacked, { "content-security-policy": policy });
    await page.evaluate(`fetch("${UNSEEN}/steal").catch(()=>{})`);
    expect(await page.evaluate("[typeof window.injected,window.ready]")).toEqual(["undefined", 1]);
    expect(asked.filter((u) => u.startsWith(UNSEEN) && !u.endsWith("inside-frame.js"))).toEqual([]);
    expect(stopped.map((s) => s.split(" ")[0]).sort()).toEqual(["img-src", "script-src-elem", "script-src-elem"]);
    await page.close();
  }, 60_000);

  it("allows inline scripts by name when the page writes a new one on every visit", async () => {
    const { facts, policy } = await policyFor(home("window.ready=111"), home("window.ready=222"));
    expect(facts.resourceOrigins!.inlineScriptHashes).toBeNull();
    expect(policy).toMatch(/script-src [^;]*'unsafe-inline'/);
    const { page, stopped } = await open(home("window.ready=333"), { "content-security-policy": policy });
    expect(stopped).toEqual([]);
    expect(await page.evaluate("window.ready")).toBe(333);
    await page.close();
  }, 60_000);

  it("reads a real answer's cookies by name and flags, never by value", async () => {
    const server = createServer((_, res) => {
      res.setHeader("set-cookie", ["sid=secret-value; Path=/", "b=secret-value; Secure; HttpOnly"]);
      res.setHeader("content-type", "text/html");
      res.end("<html><body>hello</body></html>");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const collector = createFactCollector(async () => null);
    const page = await browser.newPage();
    collector.watchPage(page);
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await collector.readPage(page);
    const got = await collector.finish();
    await page.close();
    server.close();
    expect(got.site!.cookies).toEqual([{ name: "sid", secure: false, httpOnly: false, sameSite: null }, { name: "b", secure: true, httpOnly: true, sameSite: null }]);
    expect(JSON.stringify(got)).not.toContain("secret-value");
  }, 60_000);

  it("Report-Only stops nothing, as the steps say", async () => {
    const html = home("window.ready=1");
    const { policy } = await policyFor(html, html);
    const { page } = await open(home("window.ready=1", `<script>window.extra=1</script>`), { "content-security-policy-report-only": policy });
    expect(await page.evaluate("window.extra")).toBe(1);
    await page.close();
  }, 60_000);
});
