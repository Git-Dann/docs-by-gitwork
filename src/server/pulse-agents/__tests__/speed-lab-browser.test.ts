// The speed lab against a page built to be slow and the same page built properly, in real
// Chromium. Skipped where there is no browser (CI); the analysis has pure tests of its own in
// src/server/pulse-speed/__tests__/.

import { existsSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser } from "puppeteer-core";
import type { SpeedLab } from "@/types/pulse-speed";
import { SPEED_LAB_MAX_BYTES } from "@/server/pulse-speed/analyse";
import { measureSpeed } from "../speed-lab";

const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const executable = process.env.PUPPETEER_EXECUTABLE_PATH || (existsSync(MAC_CHROME) ? MAC_CHROME : "");

const filler = (n: number) => Array.from({ length: n }, (_, i) => `function unused_${i}(a,b){var c=a*${i}+b;return c%${i + 3}===0?"${(i * 7919) % 100003}":String(c)}`).join("\n");
const rules = (n: number) => Array.from({ length: n }, (_, i) => `.never-${i}{color:#${(i * 4099 % 0xffffff).toString(16).padStart(6, "0")};margin:${i % 13}px}`).join("\n");

const SLOW = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Slow</title><meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/slow.css"><script src="/blocking.js"></script></head>
  <body style="margin:0;font:16px sans-serif"><h1>Slow page</h1><img src="/jumper.png" style="width:100%" alt="Jumper">
  <p id="below">This paragraph is pushed down when the picture above it arrives.</p>
  <img id="hero" src="/hero.png" loading="lazy" width="390" height="300" alt="Hero"><script src="/busy.js"></script>
  <script src="/lib-a/jquery.js"></script><script src="/lib-b/jquery.js"></script></body></html>`;

const FAST = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fast</title><meta name="viewport" content="width=device-width,initial-scale=1">
  <style>body{margin:0;font:16px sans-serif}</style></head><body><h1>Fast page</h1>
  <img src="/small.webp" fetchpriority="high" width="390" height="200" alt="Small"><p>Everything here is quick.</p><script defer src="/tiny.js"></script></body></html>`;

describe.skipIf(!executable)("the speed lab in Chromium", () => {
  let browser: Browser;
  let server: Server;
  let base = "";
  const pictures = new Map<string, Buffer>();
  const lab: { slow?: SpeedLab; fast?: SpeedLab } = {};

  beforeAll(async () => {
    const puppeteer = (await import("puppeteer-core")).default;
    browser = await puppeteer.launch({ executablePath: executable, headless: true, args: ["--no-sandbox"], defaultViewport: null });
    // Real picture files, drawn by the browser: a busy gradient, so PNG is a poor choice for them.
    const page = await browser.newPage();
    const draw = async (w: number, h: number, type: string) => Buffer.from(await page.evaluate(`(async () => {
      const c = new OffscreenCanvas(${w}, ${h}), g = c.getContext("2d"), d = g.createImageData(${w}, ${h});
      for (let i = 0; i < d.data.length; i += 4) { const x = (i / 4) % ${w}, y = (i / 4 / ${w}) | 0; d.data[i] = 128 + 90 * Math.sin(x / 31) + (x * y) % 11; d.data[i + 1] = 128 + 90 * Math.cos(y / 23) ; d.data[i + 2] = y % 256; d.data[i + 3] = 255; }
      g.putImageData(d, 0, 0);
      const b = new Uint8Array(await (await c.convertToBlob({ type: ${JSON.stringify(type)}, quality: 0.7 })).arrayBuffer());
      let s = ""; for (let i = 0; i < b.length; i += 1) s += String.fromCharCode(b[i]); return btoa(s);
    })()`) as string, "base64");
    pictures.set("/hero.png", await draw(1100, 846, "image/png"));
    pictures.set("/jumper.png", await draw(500, 140, "image/png"));
    pictures.set("/small.webp", await draw(720, 370, "image/webp"));
    await page.close();

    const jquery = `/*! jQuery v3.6.0 | (c) OpenJS Foundation */\n${filler(200)}`;
    const files: Record<string, { type: string; body: string; delay?: number }> = {
      "/slow": { type: "text/html; charset=utf-8", body: SLOW },
      "/fast": { type: "text/html; charset=utf-8", body: FAST },
      "/slow.css": { type: "text/css", body: `h1{color:#123}\n${rules(2500)}`, delay: 700 },
      // Long enough to be "poor" (over 4 s) with a second to spare: at 900 a fast machine read 3.97 s.
      "/blocking.js": { type: "text/javascript", body: `window.x=1;\n${filler(2500)}`, delay: 2000 },
      "/busy.js": { type: "text/javascript", body: "addEventListener('load',function(){setTimeout(function busyWork(){var t=performance.now();while(performance.now()-t<500){}},50)});" },
      "/lib-a/jquery.js": { type: "text/javascript", body: jquery },
      "/lib-b/jquery.js": { type: "text/javascript", body: jquery },
      "/tiny.js": { type: "text/javascript", body: "document.title='Fast page';" },
    };
    const send = (res: ServerResponse, headers: Record<string, string>, body: Buffer) => { res.writeHead(200, { ...headers, "content-length": String(body.length) }); res.end(body); };
    server = createServer((req, res) => {
      const path = (req.url ?? "/").split("?")[0];
      const picture = pictures.get(path);
      const good = path === "/fast" || path === "/tiny.js" || path === "/small.webp";
      const cache: Record<string, string> = good && path !== "/fast" ? { "cache-control": "public, max-age=31536000, immutable" } : {};
      // The jumper turns up after the text is on screen, so the text moves.
      if (picture) return void setTimeout(() => send(res, { "content-type": path.endsWith("webp") ? "image/webp" : "image/png", ...cache }, picture), path === "/jumper.png" ? 4000 : 0);
      const f = files[path];
      if (!f) { res.writeHead(404); return void res.end(); }
      setTimeout(() => send(res, { "content-type": f.type, ...cache, ...(good ? { "content-encoding": "gzip" } : {}) }, good ? gzipSync(f.body) : Buffer.from(f.body)), f.delay ?? 0);
    });
    await new Promise<void>((r) => { server.listen(0, "127.0.0.1", r); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    lab.slow = await measureSpeed(browser, `${base}/slow`);
    lab.fast = await measureSpeed(browser, `${base}/fast`);
  }, 120_000);
  afterAll(async () => { await browser?.close(); server?.close(); });

  const finding = (which: "slow" | "fast", id: string) => lab[which]!.findings.find((f) => f.id === id);

  it("times the slow page as slow and the fast one as fast", () => {
    expect(lab.slow!.runs).toBeGreaterThanOrEqual(2);
    expect(lab.slow!.metrics.lcp.rating).toBe("poor");
    expect(lab.slow!.metrics.tbt.value).toBeGreaterThan(300);
    expect(lab.slow!.metrics.cls.value).toBeGreaterThan(0.05);
    expect(lab.fast!.metrics.lcp.rating).toBe("good");
    expect(lab.fast!.metrics.fcp.rating).toBe("good");
    expect(lab.fast!.metrics.tbt.rating).toBe("good");
    expect(lab.fast!.metrics.cls.value).toBe(0);
  });

  it("names the file behind each problem", () => {
    const blocking = finding("slow", "render-blocking")!;
    expect(blocking.items.map((i) => i.label).sort()).toEqual(["blocking.js", "slow.css"]);
    expect(blocking.savedMs).toBeGreaterThan(500);
    expect(finding("slow", "uncompressed")!.items.map((i) => i.label)).toContain("blocking.js");
    expect(finding("slow", "unused-js")!.items[0].label).toBe("blocking.js");
    expect(finding("slow", "unused-css")!.items[0].label).toBe("slow.css");
    expect(finding("slow", "images-oversized")!.items[0].label).toBe("hero.png");
    expect(finding("slow", "images-format")!.savedBytes).toBeGreaterThan(20_000);
    expect(finding("slow", "short-cache")!.repeatVisitsOnly).toBe(true);
    expect(finding("slow", "duplicate-libraries")!.items[0].note).toContain("loaded 2 times");
    expect(finding("slow", "main-thread")!.items[0].label).toBe("busy.js");
    expect(lab.slow!.shifts[0].cause).toContain("jumper.png");
  });

  it("names the main element, and adds its wait up", () => {
    const { lcp, metrics } = lab.slow!;
    expect(lcp!.url).toBe(`${base}/hero.png`);
    expect(lcp!.lazy).toBe(true);
    const p = lcp!.parts!;
    expect(Math.abs(p.serverMs + p.loadDelayMs + p.loadMs + p.renderDelayMs - metrics.lcp.value!)).toBeLessThanOrEqual(3);
  });

  it("accuses the fast page of nothing", () => {
    expect(lab.fast!.findings.map((f) => f.id)).toEqual([]);
  });

  it("keeps a filmstrip that starts blank and ends drawn, inside the size limit", () => {
    const film = lab.slow!.filmstrip!;
    expect(film.frames).toHaveLength(8);
    expect(film.frames[0].image).toBeNull();
    expect(film.frames[7].image).not.toBeNull();
    expect(Buffer.from(film.images[0], "base64").subarray(0, 2).toString("hex")).toBe("ffd8");
    expect(Buffer.byteLength(JSON.stringify(lab.slow))).toBeLessThanOrEqual(SPEED_LAB_MAX_BYTES);
  });

  it("refuses to measure an error page", async () => {
    await expect(measureSpeed(browser, `${base}/missing`)).rejects.toThrow("404");
  }, 30_000);
});
