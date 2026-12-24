// Pulse's speed lab: loads a page the way a mid-range phone on a slow connection would,
// several times, and says what made it slow.
//
// Two kinds of load:
//   1. One inspection at full speed: every file, what of it was used, every image's true size.
//      What a page is made of does not depend on the connection, and this warms the server's
//      caches, so the first timed load is not the odd one out.
//   2. Two to five timed loads on the emulated phone, each with an empty cache. The middle one
//      is reported, with the spread.
//
// This file only collects. Every figure and every finding is worked out in
// src/server/pulse-speed/, which is pure. It runs after the scan's other browsers, one lab at
// a time in this process: two would slow each other down and both would be wrong.

import { gzipSync } from "node:zlib";
import type { Browser, BrowserContext, CDPSession, Page } from "puppeteer-core";
import { launchHeadlessBrowser } from "@/server/headless-browser";
import { assertScannableUrl, guardBrowserRequests, rememberedLookup } from "@/server/pulse-lite/url-guard";
import { analyseSpeed } from "@/server/pulse-speed/analyse";
import { librariesIn, scriptCoverage, styleCoverage, type ScriptCoverage } from "@/server/pulse-speed/code";
import { neededWidth, OVERSIZE } from "@/server/pulse-speed/findings";
import { isSteady, LAB_CONDITIONS } from "@/server/pulse-speed/metrics";
import type { ImageProbe, Inspection, PageImage, PageReading, TimedRun } from "@/server/pulse-speed/raw";
import { blockingTime, readTrace, type TraceEvent, type TraceReading } from "@/server/pulse-speed/trace";
import type { SpeedLab } from "@/types/pulse-speed";
import type { QuickLoad } from "@/server/pulse-speed/without";
import { NetRecorder } from "./speed-lab-net";
import { convertScript, HOST_SPEED_SCRIPT, INSPECT_SCRIPT, OBSERVE_SCRIPT, RESULT_SCRIPT, STATE_SCRIPT } from "./speed-lab-scripts";

/** The whole lab, however slow the page. */
export const LAB_BUDGET_MS = 45_000;
const INSPECT_CAP_MS = 12_000;
const INSPECT_WORK_MS = 7_000;
const RUN_CAP_MS = 13_000;
const OUT_OF_TIME = "the speed lab ran out of time";
const MIN_RUNS = 3;
const MAX_RUNS = 5;
/** How long to wait for another scan's lab before measuring anyway, and saying so. */
const QUEUE_WAIT_MS = 90_000;
const FRAME = { width: 160, height: 320 };
const TRACE_CATEGORIES = ["-*", "devtools.timeline", "disabled-by-default-devtools.timeline", "v8.execute", "v8", "disabled-by-default-v8.compile", "blink.user_timing"];

export interface SpeedLabResult {
  lab: SpeedLab | null;
  collectorError?: string;
}

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
/** The answer, or null once the time is up. A frozen page never answers. */
export async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const cut = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), Math.max(1, ms)); });
  try {
    return await Promise.race([work.catch(() => null), cut]);
  } finally {
    clearTimeout(timer);
  }
}

/** Like `within`, but the caller hears what went wrong. */
async function limit<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const cut = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(OUT_OF_TIME)), Math.max(1, ms)); });
  work.catch(() => undefined);
  try {
    return await Promise.race([work, cut]);
  } finally {
    clearTimeout(timer);
  }
}

export type Guard = (page: Page) => Promise<void>;

/** Chrome on Android, with the scanner's name on the end. "HeadlessChrome" is turned away by some hosts. */
async function phoneAgent(browser: Browser): Promise<{ userAgent: string; major: string }> {
  const major = /\/(\d+)\./.exec(await browser.version())?.[1] ?? "140";
  return { major, userAgent: `Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36 Gitwork-Pulse/1.0` };
}

interface Tab {
  context: BrowserContext;
  page: Page;
  recorder: NetRecorder;
  client: CDPSession;
}

async function openTab(browser: Browser, guard: Guard): Promise<Tab> {
  // A context of its own: empty cache, no cookies, no warm connections.
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    const { userAgent, major } = await phoneAgent(browser);
    const { viewport } = LAB_CONDITIONS;
    await page.setViewport({ width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.scale, isMobile: true, hasTouch: true });
    await page.setUserAgent({
      userAgent,
      userAgentMetadata: { brands: [{ brand: "Chromium", version: major }, { brand: "Google Chrome", version: major }], fullVersion: `${major}.0.0.0`, platform: "Android", platformVersion: "11", architecture: "", model: "moto g power (2022)", mobile: true },
    });
    await page.setBypassServiceWorker(true);
    page.on("dialog", (d) => void d.dismiss().catch(() => undefined));
    await guard(page);
    await page.evaluateOnNewDocument(OBSERVE_SCRIPT);
    const { recorder, client } = await NetRecorder.start(page);
    return { context, page, recorder, client };
  } catch (error) {
    await context.close().catch(() => undefined);
    throw error;
  }
}

interface PageState { now: number; loadEnd: number; fcp: number | null; lastTaskEnd: number }

/**
 * Opens the page and waits for it to finish: loaded, network quiet, processor quiet. A page
 * still blank at `capMs` gets until `blankCapMs` to draw something: that wait is the finding.
 */
async function loadPage(tab: Tab, url: string, capMs: number, blankCapMs = capMs): Promise<{ endMs: number; cutShort: boolean }> {
  const started = Date.now();
  let failure: Error | null = null;
  let opened = false;
  const nav = tab.page.goto(url, { waitUntil: "domcontentloaded", timeout: Math.max(capMs, blankCapMs) }).then(() => { opened = true; }, (e: Error) => { failure = e; });
  let quietSince = 0;
  let state: PageState | null = null;
  const spent = () => Date.now() - started;
  while (spent() < capMs || (spent() < blankCapMs && (state?.fcp == null || state.now - state.fcp < 1_500))) {
    await wait(200);
    if (failure && !tab.recorder.document()) throw failure;
    if (!opened) continue;
    state = await within(tab.page.evaluate(STATE_SCRIPT) as Promise<PageState>, 2_000);
    const calm = state !== null && state.loadEnd > 0 && state.now - state.loadEnd > 800 && state.now - state.lastTaskEnd > 800 && tab.recorder.busy(Date.now()) <= 1;
    if (!calm) { quietSince = 0; continue; }
    quietSince ||= Date.now();
    if (Date.now() - quietSince >= 600) {
      await nav;
      return { endMs: state!.now, cutShort: false };
    }
  }
  return { endMs: state?.now ?? Date.now() - started, cutShort: true };
}

/** What the server sent has to be the page, not a refusal, before anything is measured on it. */
function refusal(tab: Tab): string | null {
  const doc = tab.recorder.document();
  if (!doc) return "the page did not answer the lab's browser in time";
  if (doc.status >= 400) return `the page answered the lab's browser with an error (${doc.status})`;
  if (doc.mime && !/html/i.test(doc.mime)) return "the address does not open a web page";
  return null;
}

interface PageResult { timeOrigin: number; url: string; blocking: string[]; page: PageReading }

async function timedRun(browser: Browser, url: string, guard: Guard, capMs: number, blankCapMs: number): Promise<TimedRun> {
  const tab = await openTab(browser, guard);
  let tracing = false;
  try {
    const { page, client, recorder } = tab;
    const shots: { wall: number; data: string }[] = [];
    client.on("Page.screencastFrame", (f) => {
      void client.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => undefined);
      if (f.metadata.timestamp && shots.length < 400) shots.push({ wall: f.metadata.timestamp * 1000, data: f.data });
    });
    await client.send("Page.startScreencast", { format: "jpeg", quality: 35, maxWidth: FRAME.width, maxHeight: FRAME.height }).catch(() => undefined);
    tracing = await page.tracing.start({ categories: TRACE_CATEGORIES }).then(() => true, () => false);
    const { network, cpuSlowdown } = LAB_CONDITIONS;
    await page.emulateNetworkConditions({ latency: network.latencyMs, download: (network.downKbps * 1000) / 8, upload: (network.upKbps * 1000) / 8 });
    await page.emulateCPUThrottling(cpuSlowdown);

    const { endMs, cutShort } = await loadPage(tab, url, capMs, blankCapMs);
    const refused = refusal(tab);
    if (refused) throw new Error(refused);
    // Back to full speed before reading anything out.
    await page.emulateCPUThrottling(null).catch(() => undefined);
    await client.send("Page.stopScreencast").catch(() => undefined);
    const result = await within(page.evaluate(RESULT_SCRIPT) as Promise<PageResult>, 4_000);
    if (!result) throw new Error("the page stopped responding while it was being measured");
    let trace: TraceReading | null = null;
    if (tracing) {
      tracing = false;
      trace = parseTrace(await within(page.tracing.stop(), 6_000), result.url);
    }
    return {
      page: result.page, net: recorder.requests(result.timeOrigin, result.blocking), trace, endMs, cutShort,
      frames: shots.map((x) => ({ atMs: x.wall - result.timeOrigin, data: x.data })),
    };
  } finally {
    if (tracing) await within(tab.page.tracing.stop(), 2_000);
    await within(tab.context.close(), 3_000);
  }
}

function parseTrace(bytes: Uint8Array | null | undefined, url: string): TraceReading | null {
  // A page that never rests can record more than is sensible to read into memory.
  if (!bytes || bytes.byteLength > 120_000_000) return null;
  try {
    const { traceEvents } = JSON.parse(Buffer.from(bytes).toString("utf8")) as { traceEvents: TraceEvent[] };
    return readTrace(traceEvents, url);
  } catch {
    return null;
  }
}

/**
 * One load on the same phone and connection, without the recording a full reading needs. For
 * comparing the page with itself. A page still blank gets until `blankCapMs`.
 */
export async function loadOnce(browser: Browser, url: string, guard: Guard, capMs: number, blankCapMs = capMs): Promise<QuickLoad> {
  const tab = await openTab(browser, guard);
  try {
    const { network, cpuSlowdown } = LAB_CONDITIONS;
    await tab.page.emulateNetworkConditions({ latency: network.latencyMs, download: (network.downKbps * 1000) / 8, upload: (network.upKbps * 1000) / 8 });
    await tab.page.emulateCPUThrottling(cpuSlowdown);
    const { endMs } = await loadPage(tab, url, capMs, blankCapMs);
    const refused = refusal(tab);
    if (refused) throw new Error(refused);
    await tab.page.emulateCPUThrottling(null).catch(() => undefined);
    const result = await within(tab.page.evaluate(RESULT_SCRIPT) as Promise<PageResult>, 4_000);
    // A page waiting for a script in its head can be too stuck to answer. The time it was given still stands.
    if (!result) throw new Error("the page stopped responding while it was being measured");
    const { fcpMs, lcp, longTasks } = result.page;
    return { fcpMs, lcpMs: lcp?.ms ?? null, lcpElement: lcp?.element?.selector ?? null, busyMs: fcpMs === null ? null : blockingTime(longTasks, fcpMs, endMs), endMs };
  } finally {
    await within(tab.context.close(), 3_000);
  }
}

interface Inspected { images: PageImage[]; fonts: Inspection["fonts"]; animations: Inspection["animations"]; url: string }

async function inspect(browser: Browser, url: string, guard: Guard, notes: string[]): Promise<Inspection> {
  const tab = await openTab(browser, guard);
  try {
    const { page, client, recorder } = tab;
    const sheets: Parameters<typeof styleCoverage>[0] = [];
    client.on("CSS.styleSheetAdded", ({ header }) => { sheets.push(header as (typeof sheets)[number]); });
    await client.send("Profiler.enable");
    await client.send("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
    await client.send("DOM.enable");
    await client.send("CSS.enable");
    await client.send("CSS.startRuleUsageTracking");

    const { cutShort } = await loadPage(tab, url, INSPECT_CAP_MS);
    const refused = refusal(tab);
    if (refused) throw new Error(refused);
    if (cutShort) notes.push("The page never settled, so files it loads late may be missing from the page weight.");
    const until = Date.now() + INSPECT_WORK_MS;
    const left = () => until - Date.now();

    const js = await within(client.send("Profiler.takePreciseCoverage") as Promise<{ result: ScriptCoverage[] }>, 4_000);
    const css = await within(client.send("CSS.stopRuleUsageTracking") as unknown as Promise<{ ruleUsage: Parameters<typeof styleCoverage>[1] }>, 3_000);
    const seen = await within(page.evaluate(INSPECT_SCRIPT) as Promise<Inspected>, 4_000);
    const result = await within(page.evaluate(RESULT_SCRIPT) as Promise<PageResult>, 3_000);
    if (!seen || !result) throw new Error("the page stopped responding while it was being read");
    if (!js) notes.push("How much of the JavaScript is used could not be measured.");
    const net = recorder.requests(result.timeOrigin, result.blocking);

    // From here on, only files already downloaded are read. Nothing new is asked of the site.
    const gzipped: Inspection["gzipped"] = [];
    const libraries: Inspection["libraries"] = [];
    const sameSize = new Map<string, string[]>();
    const real = net.filter((r) => !r.skipped && r.status === 200);
    const scripts = real.filter((r) => r.type === "script" && r.bytes >= 5_000).sort((a, b) => b.bytes - a.bytes).slice(0, 40);
    for (const r of scripts) {
      if (left() < 3_500) break;
      const code = (await recorder.body(r.url))?.toString("utf8");
      if (!code) continue;
      libraries.push(...librariesIn(r.url, code, r.bytes));
      const print = `${code.length}:${hash(code)}`;
      const urls = sameSize.get(print) ?? [];
      if (!urls.includes(r.url)) sameSize.set(print, [...urls, r.url]);
    }
    const plain = real.filter((r) => !r.headers["content-encoding"] && r.decodedBytes > 1_400 && /text|javascript|json|xml|ecmascript|font\/(?:ttf|otf)|x-font-ttf/.test(r.mime)).sort((a, b) => b.bytes - a.bytes).slice(0, 15);
    for (const r of plain) {
      if (left() < 3_000) break;
      const body = await recorder.body(r.url);
      if (body && body.length <= 5_000_000) gzipped.push({ url: r.url, bytes: gzipSync(body).byteLength });
    }
    const probes = await convertImages(browser, recorder, net, seen.images, left);

    return {
      net, images: seen.images, probes, gzipped, libraries,
      js: js ? scriptCoverage(js.result, seen.url) : [],
      css: css ? styleCoverage(sheets, css.ruleUsage) : [],
      fonts: seen.fonts, animations: seen.animations,
      sameFiles: [...sameSize.values()].filter((urls) => urls.length > 1).map((urls) => ({ urls, bytes: net.find((r) => r.url === urls[1])?.bytes ?? 0 })),
      serverMs: recorder.document()?.serverMs ?? null,
    };
  } finally {
    await within(tab.context.close(), 3_000);
  }
}

/** Enough to tell two scripts of the same length apart. */
function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return h;
}

/** The heaviest pictures, converted in an empty page to see what they could weigh. */
async function convertImages(browser: Browser, recorder: NetRecorder, net: Inspection["net"], images: PageImage[], left: () => number): Promise<ImageProbe[]> {
  const heavy = [...new Map(net.filter((r) => r.type === "image" && !r.skipped && r.bytes >= 10_000 && /jpe?g|png|webp|avif/.test(r.mime)).map((r) => [r.url, r])).values()]
    .sort((a, b) => b.bytes - a.bytes).slice(0, 16);
  if (heavy.length === 0) return [];
  const probes: ImageProbe[] = [];
  const page = await browser.newPage();
  try {
    for (const r of heavy) {
      if (left() < 600) break;
      const body = await recorder.body(r.url);
      if (!body || body.length > 6_000_000) continue;
      const convert = (width: number | null) => within(page.evaluate(convertScript(body.toString("base64"), r.mime, width)) as Promise<{ pixelW: number; pixelH: number; bytes: number | null }>, 3_000);
      const full = await convert(null);
      if (!full) continue;
      const uses = images.filter((i) => i.url === r.url && i.shownW > 1 && i.shownH > 1);
      const need = uses.length > 0 ? Math.max(...uses.map((i) => neededWidth(full.pixelW, full.pixelH, i.shownW, i.shownH, i.fit))) : full.pixelW;
      const fitted = need < full.pixelW / OVERSIZE ? await convert(need) : null;
      probes.push({ url: r.url, pixelW: full.pixelW, pixelH: full.pixelH, webpBytes: full.bytes, fittedWebpBytes: fitted?.bytes ?? null });
    }
  } finally {
    await within(page.close(), 1_000);
  }
  return probes;
}

/**
 * Measures a page in a browser that is already open. Exported for the browser test, which
 * serves its pages from this machine (the address guard rightly refuses those).
 */
export async function measureSpeed(browser: Browser, url: string, options: { guard?: Guard; budgetMs?: number } = {}): Promise<SpeedLab> {
  const started = Date.now();
  const budget = options.budgetMs ?? LAB_BUDGET_MS;
  const guard = options.guard ?? (async () => undefined);
  const left = () => budget - (Date.now() - started);
  const notes: string[] = [];

  const blank = await browser.newPage();
  const hostSpeed = await within(blank.evaluate(HOST_SPEED_SCRIPT) as Promise<number>, 2_000);
  await blank.close().catch(() => undefined);

  if (hostSpeed) bestHostSpeed = Math.max(bestHostSpeed, hostSpeed);
  const hostBusy = hostSpeed !== null && (hostSpeed < bestHostSpeed / 2 || hostSpeed < SLOWEST_FREE_HOST);

  const inspection = await limit(inspect(browser, url, guard, notes), Math.min(30_000, left()));
  const runs: TimedRun[] = [];
  let failure: Error | null = null;
  let longest = 0;
  while (runs.length < MAX_RUNS && left() > Math.max(5_000, longest + 1_500)) {
    if (runs.length >= MIN_RUNS && isSteady(runs)) break;
    const t0 = Date.now();
    try {
      // Reading a load out has its own limits. This is for a browser that stops answering, so
      // the loads that did work are still used.
      const run = await limit(timedRun(browser, url, guard, Math.min(RUN_CAP_MS, left() - 2_500), left() - 2_500), left() + 5_000);
      if (run.page.fcpMs !== null) runs.push(run);
      else if (failure) break;
      else failure = new Error("nothing was drawn on the screen before the lab's time ran out");
    } catch (error) {
      // One bad load out of several is the network's doing; two is the page's.
      if (failure) break;
      failure = error instanceof Error ? error : new Error(String(error));
    }
    longest = Math.max(longest, Date.now() - t0);
  }
  if (runs.length === 0) throw failure ?? new Error("there was no time left to measure the page");
  if (runs.length === 1) notes.push("There was only time for one timed load, so treat the times as a rough guide.");
  if (runs.every((r) => r.trace === null)) notes.push("What each script cost the processor could not be measured.");
  return { ...analyseSpeed({ url, measuredAt: new Date().toISOString(), inspection, runs, hostSpeed, frameSize: FRAME, notes }), ...(hostBusy ? { hostBusy } : {}) };
}

/** The fastest this server has been since it started: how it does when nothing else is running. */
let bestHostSpeed = 0;
/** A server core that manages less than this in the fixed test is being shared, not slow. */
const SLOWEST_FREE_HOST = 5_000;

// ── One lab at a time ───────────────────────────────────────────────────────

let queue: Promise<unknown> = Promise.resolve();

export async function takeTurn(): Promise<{ shared: boolean; done: () => void }> {
  let done: () => void = () => undefined;
  const mine = new Promise<void>((resolve) => { done = resolve; });
  const before = queue;
  queue = before.then(() => mine);
  let timer: NodeJS.Timeout | undefined;
  const shared = await Promise.race([
    before.then(() => false),
    new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(true), QUEUE_WAIT_MS); }),
  ]);
  clearTimeout(timer);
  return { shared, done };
}

export async function runSpeedLab(url: string): Promise<SpeedLabResult> {
  const { shared, done } = await takeTurn();
  let browser: Browser | null = null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const safeUrl = (await assertScannableUrl(url)).url;
    browser = await launchHeadlessBrowser({ defaultViewport: null });
    const resolve = rememberedLookup();
    const work = measureSpeed(browser, safeUrl, { guard: (page) => guardBrowserRequests(page, resolve) });
    work.catch(() => undefined);
    const lab = await Promise.race([
      work,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(OUT_OF_TIME)), LAB_BUDGET_MS + 10_000); }),
    ]);
    if (shared) lab.notes.push("Another scan was being measured at the same time, so these times may be slower than usual.");
    return { lab };
  } catch (error) {
    return { lab: null, collectorError: (error instanceof Error ? error.message : "the speed lab could not run").slice(0, 160) };
  } finally {
    clearTimeout(timer);
    // A browser that is short of memory can take minutes to close. The scan does not wait for it.
    const closed = browser ? await within(browser.close().then(() => true), 5_000) : true;
    if (!closed) browser?.process()?.kill("SIGKILL");
    done();
  }
}
