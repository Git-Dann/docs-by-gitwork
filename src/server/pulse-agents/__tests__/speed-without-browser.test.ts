// A page held up by one company and only decorated by another, in real Chromium. Skipped where
// there is no browser; what the times mean has pure tests in src/server/pulse-speed/__tests__/.
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "puppeteer-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchHeadlessBrowser } from "@/server/headless-browser";
import { measureWithout } from "../speed-without-agent";

const executable = process.env.PUPPETEER_EXECUTABLE_PATH || (existsSync("/Applications/Google Chrome.app") ? "mac" : "");

describe.skipIf(!executable)("the page without one company", () => {
  let browser: Browser, server: Server, port = 0;
  beforeAll(async () => {
    server = createServer((req, res) => {
      const send = (type: string, body: string, delay = 0) => setTimeout(() => { res.writeHead(200, { "content-type": type }); res.end(body); }, delay);
      if (req.url === "/blocker.js") return void send("text/javascript", "window.x=1", 2_500);
      if (req.url === "/quiet.js") return void send("text/javascript", "window.y=1");
      return void send("text/html", `<!doctype html><title>Shop</title><script src="http://blocker-company.com:${port}/blocker.js"></script><h1 style="font-size:40px">Welcome to the shop</h1><script async src="http://quiet-company.com:${port}/quiet.js"></script>`);
    });
    await new Promise<void>((r) => { server.listen(0, "127.0.0.1", r); });
    port = (server.address() as AddressInfo).port;
    browser = await launchHeadlessBrowser({ defaultViewport: null, extraArgs: ["--no-proxy-server", "--host-resolver-rules=MAP * 127.0.0.1"] });
  }, 60_000);
  afterAll(async () => { await browser?.close(); server?.close(); });

  it("finds the one that holds the page up, clears the one that does not, and sees what an outage does", async () => {
    const { results } = await measureWithout(browser, `http://www.corner-shop.co.uk:${port}/`, [
      { name: "blocker-company.com", purpose: null }, { name: "quiet-company.com", purpose: null },
    ], { isSafe: async () => undefined, outageWatchMs: 12_000 });
    const [blocker, quiet] = results;
    expect(blocker.changes?.[0]).toMatchObject({ what: "main-content" });
    expect(blocker.changes![0].withMs - blocker.changes![0].withoutMs).toBeGreaterThan(1_500);
    expect(blocker.outage).toBe("BLANK");
    expect(quiet.changes).toEqual([]);
    expect(quiet.outage).toBe("SHOWS");
  }, 200_000);
});
