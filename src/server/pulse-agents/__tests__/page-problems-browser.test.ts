// @vitest-environment node
//
// What a real browser reports about a page with known faults, and about the same page put right.

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser } from "puppeteer-core";
import { launchHeadlessBrowser } from "@/server/headless-browser";
import { evaluatePageProblems } from "@/server/pulse-checks/page-problems";
import { watchPageProblems } from "../page-problems-agent";

const suite = process.env.PUPPETEER_EXECUTABLE_PATH ? describe : describe.skip;

const FILES: Record<string, [string, string]> = {
  "/bad": ["text/html", `<!doctype html><title>Bad</title><link rel="stylesheet" href="/gone.css">
<script src="/menu.js"></script><script src="/spa-chunk.js"></script>
<p>words</p>
<script>
document.querySelector("#nope").focus();
</script>
<script>const s = document.createElement("script"); s.textContent = "undefinedTagManagerThing()"; document.head.append(s);</script>
<script>fetch("/api/missing"); console.error("basket empty for jo@example.com"); Promise.reject({ a: 1 });</script>`],
  "/good": ["text/html", `<!doctype html><title>Good</title><link rel="stylesheet" href="/ok.css"><script src="/ok.js"></script><p>words</p>`],
  "/menu.js": ["text/javascript", "// menu\nwindow.menu = undefined;\nwindow.menu.open();\n"],
  "/spa-chunk.js": ["text/html", "<!doctype html><title>App</title>"],
  "/ok.css": ["text/css", "p{color:#111}"],
  "/ok.js": ["text/javascript", "new ResizeObserver(() => {}).observe(document.documentElement); fetch('/ok.css').then((r) => r.text());"],
};

suite("listening to the browser", () => {
  let browser: Browser, server: Server, base = "";
  beforeAll(async () => {
    server = createServer((req, res) => {
      const f = FILES[req.url ?? ""];
      res.writeHead(f ? 200 : 404, { "content-type": f?.[0] ?? "text/plain" });
      res.end(f?.[1] ?? "no");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await launchHeadlessBrowser({});
  }, 30_000);
  afterAll(async () => { await browser?.close(); server?.close(); });

  const look = async (path: string) => {
    const page = await browser.newPage();
    const watch = await watchPageProblems(page);
    await page.goto(base + path, { waitUntil: "load" });
    await new Promise((r) => setTimeout(r, 400));
    const got = await watch.finish();
    await page.close();
    return got;
  };

  it("names the script, the line and the missing files, and knows which code is the page's own", async () => {
    const got = await look("/bad");
    const at = (file: string) => got.errors.find((e) => e.file.endsWith(file) && e.owner === "own");
    expect(at("/menu.js")).toMatchObject({ name: "TypeError", line: 3, rejection: false });
    expect(at("/bad")).toMatchObject({ name: "TypeError", line: 5 });
    expect(got.errors.find((e) => e.message.includes("undefinedTagManagerThing"))?.owner).toBe("injected");
    expect(got.missing.map((m) => new URL(m.url).pathname).sort()).toEqual(["/gone.css", "/spa-chunk.js"]);
    expect(got.notes.map((n) => n.text).join(" ")).toContain("/api/missing and got 404");
    expect(JSON.stringify(got)).not.toContain("jo@example.com");

    const rows = evaluatePageProblems([got], new Map([[got.url, await look("/bad")]]));
    expect(rows.map((r) => [r.checkKey, r.status])).toEqual([["rendered_no_script_errors", "FAIL"], ["rendered_own_files_load", "FAIL"], ["rendered_browser_log_clean", "WARN"]]);
  }, 30_000);

  it("has nothing to say about a healthy page", async () => {
    const got = await look("/good");
    expect(got).toMatchObject({ errors: [], missing: [], notes: [], withheld: [] });
    expect(evaluatePageProblems([got]).every((r) => r.status === "PASS")).toBe(true);
  }, 30_000);
});
