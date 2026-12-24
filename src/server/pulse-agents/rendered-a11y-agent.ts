// Rendered-page accessibility collector.
//
// Loads the page once in headless Chromium (the shared launcher, so it runs on the
// VPS's native binary — headless-browser.ts) and measures what HTML text cannot:
// a real Tab walk, focus styles, painted contrast, and control sizes at phone width.
// One page load serves every measurement; phone and tablet resize the same page.
//
// With `capture` it also photographs the page at each width and keeps where each problem is
// drawn, then opens up to three more important pages (pricing, sign up, contact, product) one
// after another IN THE SAME BROWSER, for the parts that need no keyboard walk. It never signs
// in, so no picture can show anything a stranger could not see. A cookie notice will be in shot:
// that is what a first visit looks like.
//
// Collect-only. The verdicts are pure functions in pulse-checks/rendered-a11y.ts and
// pulse-checks/rendered-layout.ts.
// Any failure becomes INCONCLUSIVE checks plus a `collectorError` — never a PASS.

import type { HTTPResponse, Page } from "puppeteer-core";
import { launchHeadlessBrowser } from "@/server/headless-browser";
import { assertScannableUrl, fetchScannableUrl, guardBrowserRequests, rememberedLookup } from "@/server/pulse-lite/url-guard";
import { evaluatePageProblems, pageProblemsUnavailable, pagesToConfirm, type PageProblems } from "@/server/pulse-checks/page-problems";
import { watchPageProblems } from "./page-problems-agent";
import { isSameSite, pageKind, parseRobots, selectPages, type PageKind, type RobotsRules } from "@/server/pulse-checks/site-crawl";
import {
  contrastAcross,
  evaluateLayout,
  evidenceItems,
  mergeContrast,
  renderedLayoutUnavailable,
  targetsAcross,
  type LayoutRead,
  type PageRead,
  type WidthRead,
} from "@/server/pulse-checks/rendered-layout";
import { SHOT_WIDTHS, type CapturedImage, type ScanEvidence } from "@/types/pulse-evidence";
import { confirmFaintText } from "@/server/pulse-checks/contrast-pixels";
import { CONFIRM_MAX_HEIGHT, encodePixels, readPixels, SHOT_BYTES, SHOT_MAX_HEIGHT, type Pixels } from "./page-shots";
import {
  contrastFailures,
  evaluateRenderedA11y,
  renderedA11yUnavailable,
  walkState,
  type ContrastSample,
  type ElementRef,
  type FocusSample,
  type InventoryItem,
  type RenderedA11yObservation,
  type SkipLinkObservation,
  type StyleSignature,
  type TargetItem,
  type WalkObservation,
} from "@/server/pulse-checks/rendered-a11y";
import {
  activeScript,
  CONTRAST_SCRIPT,
  CONTROL_BOXES_SCRIPT,
  FREEZE_SCRIPT,
  IN_DIALOG_SCRIPT,
  LAYOUT_SCRIPT,
  LINKS_SCRIPT,
  MANAGED_TABINDEX_SCRIPT,
  PAGE_SIZE_SCRIPT,
  primeScript,
  SETUP_SCRIPT,
  skipLinkFindScript,
  skipLinkFocusScript,
  skipLinkResultScript,
  TARGETS_SCRIPT,
} from "./rendered-a11y-scripts";
import type { PulseScanCheckInput } from "@/types/pulse";
import type { FactCollector } from "./fix-facts";

/** For the scanned page. The other pages have their own allowance after it. */
const HARD_TIMEOUT_MS = 45_000;
const NAV_TIMEOUT_MS = 15_000;
const SETTLE_MS = 600;
/** Tab presses. Enough for most pages' full tab order; the verdict states partial coverage. */
export const MAX_TAB_STEPS = 120;
/** Focus styles captured for the first N distinct controls. */
const MAX_FOCUS_SAMPLES = 40;
const HEIGHTS: Record<number, number> = { 390: 844, 768: 1024, 1440: 900 };
const DESKTOP = 1440;
const PHONE = 390;
/** Time for the extra pages, all together. The crawl runs beside this and usually takes longer. */
const MORE_PAGES_MS = 18_000;
const MORE_PAGES = 3;
/** Pages worth a second look, in order: where people decide, sign up or get in touch. */
const MORE_KINDS: PageKind[] = ["pricing", "signup", "contact", "product", "checkout", "login"];

export interface RenderedA11yResult {
  checks: PulseScanCheckInput[];
  observation: RenderedA11yObservation | null;
  /** Milliseconds spent measuring after the page loaded (navigation excluded). */
  measureMs: number | null;
  /** Null when nothing was captured (`capture` off, or no page). */
  evidence: ScanEvidence | null;
  images: CapturedImage[];
  collectorError?: string;
}

export interface RenderedA11yOptions {
  /** Take the pictures and open the extra pages. Off: every check still runs on the scanned page. */
  capture?: boolean;
  /** Listens to each page as it loads and reads it before it is measured (fix-facts.ts). */
  facts?: FactCollector;
}

/** What each visit reported about the page itself, by the order the pages were opened. */
type Problems = PageProblems[];

interface ActiveRead {
  i: number;
  ref?: ElementRef;
  before?: StyleSignature | null;
  after?: StyleSignature;
  obscured?: boolean | null;
  inDialog?: boolean;
}

async function walkKeyboard(page: Page, inventory: InventoryItem[], mouseOnly: ElementRef[]): Promise<WalkObservation> {
  const sequence: number[] = [];
  const focusSamples: FocusSample[] = [];
  const sampled = new Set<number>();
  let cycle: WalkObservation["cycle"] = null;
  const byI = new Map(inventory.map((x) => [x.i, x]));

  for (let step = 0; step < MAX_TAB_STEPS; step++) {
    await page.keyboard.press("Tab");
    const capture = focusSamples.length < MAX_FOCUS_SAMPLES;
    const read = (await page.evaluate(activeScript(capture))) as ActiveRead;
    sequence.push(read.i);
    if (read.i >= 0 && read.after && !sampled.has(read.i)) {
      sampled.add(read.i);
      if (read.obscured) {
        // Looked at again once any scrolling or late-arriving banner has settled.
        await wait(350);
        const again = (await page.evaluate(activeScript(true))) as ActiveRead;
        read.obscured = again.i === read.i ? (again.obscured ?? null) : null;
      }
      focusSamples.push({ i: read.i, ref: byI.get(read.i)?.ref ?? { selector: "", text: "", tag: "" }, before: read.before ?? null, after: read.after, obscured: read.obscured ?? null });
    }
    const { state, cycleFrom } = walkState(sequence);
    if (state === "wrapped" || state === "stuck") break;
    if (state === "cycle") {
      const members = [...new Set(sequence.slice(cycleFrom).filter((v) => v >= 0))];
      const inDialog = Boolean(await page.evaluate(IN_DIALOG_SCRIPT));
      // The way out of a widget that legitimately holds focus.
      await page.keyboard.press("Escape");
      await page.keyboard.press("Tab");
      const a = (await page.evaluate(activeScript(false))) as ActiveRead;
      await page.keyboard.press("Tab");
      const b = (await page.evaluate(activeScript(false))) as ActiveRead;
      const escapeReleased = [a.i, b.i].some((v) => !members.includes(v));
      cycle = { members, inDialog, escapeReleased };
      break;
    }
  }
  // A page that takes its other controls out of the Tab order while one is open (an accordion, a
  // tab list) is moving focus on purpose: stripe.com's customer stories do. Not a skipped control.
  const managed = new Set((await page.evaluate(MANAGED_TABINDEX_SCRIPT).catch(() => [])) as number[]);
  const visited = new Set(sequence);
  return { inventory: inventory.filter((x) => visited.has(x.i) || !managed.has(x.i)), sequence, mouseOnly, cycle, focusSamples };
}

async function testSkipLink(page: Page, sequence: number[]): Promise<SkipLinkObservation | null> {
  const firstStops = [...new Set(sequence.filter((v) => v >= 0))].slice(0, 8);
  if (firstStops.length === 0) return null;
  const found = (await page.evaluate(skipLinkFindScript(firstStops))) as
    | { i: number; id: string; text: string; selector: string; targetExists: boolean }
    | null;
  if (!found) return null;
  const link: ElementRef = { selector: found.selector, text: found.text, tag: "a" };
  const position = firstStops.indexOf(found.i) + 1;
  if (!found.targetExists) return { link, position, target: found.id, targetExists: false, moved: null };
  let moved: boolean | null = null;
  try {
    const focused = await page.evaluate(skipLinkFocusScript(found.i));
    if (focused) {
      await page.keyboard.press("Enter");
      await new Promise((r) => setTimeout(r, 150));
      await page.keyboard.press("Tab");
      moved = (await page.evaluate(skipLinkResultScript(found.id))) as boolean | null;
    }
  } catch {
    moved = null;
  }
  return { link, position, target: found.id, targetExists: true, moved };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 140);

/** Keep how each picture was answered, by the address the page asked for (before redirects). */
function watchImages(page: Page): Map<string, { status: number; type: string }> {
  const answers = new Map<string, { status: number; type: string }>();
  page.on("response", (res: HTTPResponse) => {
    const req = res.request();
    if (req.resourceType() !== "image" || answers.size > 2_000) return;
    const status = res.status();
    if (status >= 300 && status < 400) return;
    answers.set(req.redirectChain()[0]?.url() ?? req.url(), { status, type: res.headers()["content-type"] ?? "" });
  });
  return answers;
}

interface Collected { observation: RenderedA11yObservation; read: PageRead; images: CapturedImage[] }

/**
 * Measure an already-loaded page at every width, desktop first because the keyboard walk is
 * done there. Exported for the browser tests, which load fixture markup with setContent (the
 * SSRF guard rightly refuses local pages).
 */
export async function collectPage(
  page: Page,
  url: string,
  opts: { index?: number; capture?: boolean; keyboard?: boolean; widths?: readonly number[]; imageAnswers?: PageRead["imageAnswers"]; until?: number; onProgress?: (soFar: () => Collected) => void } = {},
): Promise<Collected> {
  const { index = 0, capture = false, keyboard = true } = opts;
  const widths = opts.widths ?? [DESKTOP, PHONE, 768];
  const stepErrors: Record<string, string> = {};
  const images: CapturedImage[] = [];
  const reads: WidthRead[] = [];
  let walk: WalkObservation | null = null;
  let skipLink: SkipLinkObservation | null = null;
  let title = "";

  await page.setViewport({ width: widths[0], height: HEIGHTS[widths[0]] ?? 900 });
  await page.evaluate(primeScript(CONFIRM_MAX_HEIGHT)).catch(() => undefined);
  type Setup = { inventory: InventoryItem[]; mouseOnly: ElementRef[]; words: number };
  const setup = await page.evaluate(SETUP_SCRIPT).catch(async (e) => {
    // Some pages send the visitor on after loading (bbc.co.uk to bbc.com). Start again where it lands.
    if (!/context was destroyed|navigation|detached/i.test(msg(e))) throw e;
    await page.waitForFunction("document.readyState === 'complete'", { timeout: 8_000 }).catch(() => undefined);
    await wait(SETTLE_MS);
    return page.evaluate(SETUP_SCRIPT);
  }) as Setup;
  const soFar = (): Collected => ({
    observation: { url, renderedWords: setup.words, walk, contrast: mergeContrast(reads), targets: reads.find((r) => r.targets)?.targets ?? null, skipLink, stepErrors },
    read: { url, title, widths: reads, imageAnswers: opts.imageAnswers ?? new Map() },
    images,
  });
  opts.onProgress?.(soFar);

  for (const width of widths) {
    // A heavy page on a busy machine: the last width is worth less than everything read so far.
    if (width !== widths[0] && width !== PHONE && opts.until && Date.now() > opts.until) continue;
    if (width !== widths[0]) {
      // CSS media queries respond to a resize without a reload.
      await page.setViewport({ width, height: HEIGHTS[width] ?? 900 });
      await wait(350);
    }
    const read: WidthRead = { width, contrast: null, targets: null, layout: null, controls: new Map(), mouse: new Map() };
    reads.push(read);
    await page.evaluate(FREEZE_SCRIPT).catch(() => undefined);
    let pixels: Pixels | null = null;
    /** The page at this width as pixels, taken once and only if something needs it. */
    const photograph = async (): Promise<{ pixels: Pixels; pageHeight: number }> => {
      const size = (await page.evaluate(PAGE_SIZE_SCRIPT)) as { height: number; title: string };
      title = size.title;
      const height = Math.min(CONFIRM_MAX_HEIGHT, Math.max(200, Math.round(size.height)));
      const png = await page.screenshot({ type: "png", optimizeForSpeed: true, clip: { x: 0, y: 0, width, height }, captureBeyondViewport: true });
      pixels = await readPixels(Buffer.from(png));
      return { pixels, pageHeight: Math.round(size.height) };
    };
    if (capture) {
      try {
        const { pixels: px, pageHeight } = await photograph();
        const shot = await encodePixels(px, SHOT_MAX_HEIGHT, index === 0 ? SHOT_BYTES.first[width as 390] : SHOT_BYTES.other[width as 390]);
        images.push({ key: `${index}-${width}`, page: index, pageUrl: url, width, height: shot.height, pageHeight, contentType: "image/webp", bytes: shot.bytes });
        const boxes = (await page.evaluate(CONTROL_BOXES_SCRIPT)) as Record<"nodes" | "mouse", [number, number, number, number, number][]>;
        read.controls = new Map(boxes.nodes.map(([i, x, y, w, h]) => [i, { x, y, w, h }]));
        read.mouse = new Map(boxes.mouse.map(([i, x, y, w, h]) => [i, { x, y, w, h }]));
      } catch (e) { stepErrors[`picture-${width}`] = msg(e); }
    }
    try {
      read.layout = (await page.evaluate(LAYOUT_SCRIPT)) as LayoutRead;
      read.layout.width = width;
    } catch (e) { stepErrors.layout = msg(e); }
    try {
      const contrast = (await page.evaluate(CONTRAST_SCRIPT)) as { samples: ContrastSample[]; unmeasurable: number };
      if (contrastFailures(contrast.samples).failures.length > 0) {
        const px = pixels ?? (await photograph()).pixels;
        // Faint text the picture does not bear out was not measured, whatever the styles say.
        const kept = contrast.samples.filter((s) => {
          const f = contrastFailures([s]).failures[0];
          return !f || confirmFaintText(px, f, f.line).verdict === "confirmed";
        });
        contrast.unmeasurable += contrast.samples.length - kept.length;
        contrast.samples = kept;
      }
      read.contrast = contrast;
    } catch (e) { stepErrors.contrast = msg(e); }
    if (width === PHONE) {
      try {
        read.targets = (await page.evaluate(TARGETS_SCRIPT)) as { viewportWidth: number; items: TargetItem[] };
      } catch (e) { stepErrors.targets = msg(e); }
    }
    // The page went somewhere else while it was being read (bbc.co.uk sends visitors on after it has
    // loaded). What was read at this width is of neither page, so none of it is kept.
    if (!(await page.evaluate("!!window.__pa").catch(() => false))) {
      reads.pop();
      if (images.at(-1)?.key === `${index}-${width}`) images.pop();
      break;
    }
    if (width === DESKTOP && keyboard) {
      // Last at this width: pressing Tab can open a menu, and the picture is of the page at rest.
      try {
        walk = await walkKeyboard(page, setup.inventory, setup.mouseOnly);
      } catch (e) { stepErrors.walk = msg(e); }
      if (walk) {
        try { skipLink = await testSkipLink(page, walk.sequence); } catch (e) { stepErrors.skip = msg(e); }
      }
      await page.evaluate("document.activeElement && document.activeElement.blur && document.activeElement.blur(); window.scrollTo(0, 0)").catch(() => undefined);
    }
  }

  return soFar();
}

/** The scanned page alone, as one observation. */
export async function collectRenderedA11y(page: Page, url: string): Promise<RenderedA11yObservation> {
  return (await collectPage(page, url)).observation;
}

async function openPage(browser: import("puppeteer-core").Browser, url: string, timeout: number, facts?: FactCollector): Promise<{ page: Page; status: number; imageAnswers: PageRead["imageAnswers"]; problems: PageProblems | null }> {
  const page = await browser.newPage();
  await page.setViewport({ width: DESKTOP, height: HEIGHTS[DESKTOP] });
  // Hosts the guard could not approve: what a page loses because of them is not the site's doing.
  const refused = new Set<string>();
  let resolve = rememberedLookup();
  const watch = await watchPageProblems(page, refused).catch(() => null);
  await guardBrowserRequests(page, async (host) => {
    try { return await resolve(host); } catch (e) { refused.add(host); resolve = rememberedLookup(); throw e; }
  });
  // A page that opens an alert() would otherwise stop here for good.
  page.on("dialog", (d) => { d.dismiss().catch(() => undefined); });
  const imageAnswers = watchImages(page);
  facts?.watchPage(page);
  let status = 0;
  try {
    status = (await page.goto(url, { waitUntil: "load", timeout }))?.status() ?? 0;
  } catch (e) {
    // A page that never fires `load` (a stuck tracker) may still be fully drawn.
    const words = await page.evaluate("document.body ? document.body.innerText.length : 0").catch(() => 0);
    if (!words) throw e;
  }
  await wait(SETTLE_MS);
  const problems = status < 400 && watch ? await watch.finish().catch(() => null) : null;
  if (facts && status < 400) await facts.readPage(page).catch(() => undefined);
  return { page, status, imageAnswers, problems };
}

async function readRobots(origin: string): Promise<RobotsRules | null> {
  try {
    const res = await fetchScannableUrl(`${origin}/robots.txt`, { signal: AbortSignal.timeout(3_000), headers: { "User-Agent": "Gitwork-Pulse/1.0" } });
    const text = res.status === 200 ? await res.text() : "";
    return text && !/<html\b/i.test(text.slice(0, 500)) ? parseRobots(text) : null;
  } catch {
    return null;
  }
}

/** Time for the second look, all pages together. Only taken when something serious was seen once. */
const CONFIRM_MS = 8_000;

/** Open each page holding something serious again, side by side, and say what was there this time. */
async function lookAgain(browser: import("puppeteer-core").Browser, problems: Problems): Promise<Map<string, PageProblems>> {
  const again = new Map<string, PageProblems>();
  let timer: NodeJS.Timeout | undefined;
  const looks = pagesToConfirm(problems).slice(0, 3).map(async (url) => {
    let opened: Page | null = null;
    try {
      const { page, problems: second } = await openPage(browser, (await assertScannableUrl(url)).url, CONFIRM_MS);
      opened = page;
      if (second) again.set(url, second);
    } catch { /* no second look: the verdict says it was seen once */ } finally {
      await (opened as Page | null)?.close().catch(() => undefined);
    }
  });
  if (looks.length > 0) await Promise.race([Promise.all(looks), new Promise((r) => { timer = setTimeout(r, CONFIRM_MS + 1_000); })]);
  clearTimeout(timer);
  return again;
}

/** Which other pages to open: one of each kind that matters, from the page's own links. */
export function pickMorePages(links: string[], home: string, robots: RobotsRules | null): string[] {
  const { selected } = selectPages(links.map((url) => ({ url, source: "link" as const })), home, 40, robots);
  return MORE_KINDS.flatMap((kind) => selected.filter((p) => (p.kind ?? pageKind(p.url)) === kind).slice(0, 1)).slice(0, MORE_PAGES).map((p) => p.url);
}

export async function runRenderedA11yAgent(url: string, options: RenderedA11yOptions = {}): Promise<RenderedA11yResult> {
  const capture = options.capture ?? false;
  let browser: import("puppeteer-core").Browser | null = null;
  let timer: NodeJS.Timeout | undefined;
  const deadline = <T>(ms: number, what: string): Promise<T> => new Promise<never>((_, reject) => {
    clearTimeout(timer);
    timer = setTimeout(() => reject(new Error(what)), ms);
    timer.unref?.();
  });

  try {
    const started = Date.now();
    let soFar: (() => Collected) | null = null;
    let landed = "";
    const problems: Problems = [];
    const work = (async () => {
      const safeUrl = (await assertScannableUrl(url)).url;
      browser = await launchHeadlessBrowser({ defaultViewport: { width: DESKTOP, height: HEIGHTS[DESKTOP] } });
      const { page, imageAnswers, problems: heard } = await openPage(browser, safeUrl, NAV_TIMEOUT_MS, options.facts);
      if (heard) problems.push(heard);
      const t0 = Date.now();
      landed = page.url() || safeUrl;
      const links = capture ? ((await page.evaluate(LINKS_SCRIPT).catch(() => [])) as string[]) : [];
      const collect = () => collectPage(page, landed, { capture, imageAnswers, until: started + HARD_TIMEOUT_MS * 0.6, onProgress: (f) => { soFar = f; } });
      let first = await collect();
      if (first.read.widths.length === 0) {
        await wait(SETTLE_MS);
        landed = page.url() || landed;
        first = await collect();
        if (first.read.widths.length === 0) throw new Error("The page kept sending the visitor on.");
      }
      await page.close().catch(() => undefined);
      return { first, links, measureMs: Date.now() - t0 };
    })();
    // The deadline can win while this is still running; its later rejection is not news.
    work.catch(() => undefined);
    const { first, links, measureMs } = await Promise.race([work, deadline<never>(HARD_TIMEOUT_MS, "The rendered accessibility pass timed out.")]).catch((e) => {
      // Out of time with some of it read: keep that. Whatever was not reached says it was not measured.
      const partial = soFar?.();
      if (!partial?.read.widths.some((w) => w.contrast)) throw e;
      return { first: partial, links: [] as string[], measureMs: Date.now() - started };
    });

    const reads: PageRead[] = [first.read];
    const images = [...first.images];
    const notes: string[] = [];
    if (capture && browser && Date.now() - started < HARD_TIMEOUT_MS) await openMorePages(browser, landed, links, reads, images, notes, problems, options.facts);
    const again = browser ? await lookAgain(browser, problems) : new Map<string, PageProblems>();

    const checks = evaluateRenderedA11y(first.observation).map((c) =>
      c.checkKey === "rendered_text_contrast" ? contrastAcross(reads, c) : c.checkKey === "touch_target_size" ? targetsAcross(reads, c) : c);
    checks.push(...(first.observation.renderedWords < 5 && (first.observation.walk?.inventory.length ?? 0) === 0
      ? renderedLayoutUnavailable("the page rendered no readable content in the browser.")
      : evaluateLayout(reads)), ...evaluatePageProblems(problems, again));

    let evidence: ScanEvidence | null = null;
    if (capture && Date.now() - started >= HARD_TIMEOUT_MS && reads.length === 1) notes.push("The page was slow to measure, so no other page was opened in a browser.");
    if (capture) {
      const shots = images.map(({ key, page, width, height, pageHeight }) => ({ key, page, width, height, pageHeight }));
      const { items, totals } = evidenceItems(reads, shots, first.observation);
      const tall = shots.filter((s) => s.page === 0 && s.pageHeight > s.height + 50);
      if (tall.length) notes.push(`No picture goes further than ${Math.round(Math.max(...tall.map((s) => s.height)) / 100) * 100}px down its page. Problems further down are listed without a picture.`);
      const failed = SHOT_WIDTHS.filter((w) => !shots.some((s) => s.page === 0 && s.width === w));
      if (failed.length) notes.push(`No picture could be taken at ${failed.map((w) => `${w}px`).join(" or ")} wide.`);
      evidence = { v: 1, pages: reads.map((r) => ({ url: r.url, title: r.title })), shots, items, totals, notes };
    }
    return { checks, observation: first.observation, measureMs, evidence, images };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "the browser could not load the page.";
    const why = `the page could not be measured in a browser (${reason.slice(0, 140)}).`;
    return {
      checks: [...renderedA11yUnavailable(why), ...renderedLayoutUnavailable(why), ...pageProblemsUnavailable(why)],
      observation: null,
      measureMs: null,
      evidence: null,
      images: [],
      collectorError: reason.slice(0, 160),
    };
  } finally {
    if (timer) clearTimeout(timer);
    await (browser as import("puppeteer-core").Browser | null)?.close().catch(() => {});
  }
}

/** The extra pages, one at a time, until the allowance runs out. Whatever was not opened is said. */
async function openMorePages(browser: import("puppeteer-core").Browser, home: string, links: string[], reads: PageRead[], images: CapturedImage[], notes: string[], problems: Problems, facts?: FactCollector): Promise<void> {
  const until = Date.now() + MORE_PAGES_MS;
  const picks = pickMorePages(links, home, await readRobots(new URL(home).origin));
  if (picks.length === 0) {
    notes.push("No pricing, sign up, contact or product page was linked from this page, so only this page was opened in a browser.");
    return;
  }
  const missed: string[] = [];
  for (const url of picks) {
    const left = until - Date.now();
    if (left < 5_000) { missed.push(`${url} (no time left)`); continue; }
    const index = reads.length;
    let opened: Page | null = null;
    let timer: NodeJS.Timeout | undefined;
    try {
      const work = (async () => {
        const safe = (await assertScannableUrl(url)).url;
        const { page, status, imageAnswers, problems: heard } = await openPage(browser, safe, Math.min(9_000, left - 2_500), facts);
        opened = page;
        const landed = page.url() || safe;
        if (!isSameSite(landed, home)) throw new Error("it leads to another site");
        if (reads.some((r) => r.url === landed)) throw new Error("it leads to a page already opened");
        if (status >= 400) throw new Error(`it answered ${status}`);
        if (heard) problems.push(heard);
        return collectPage(page, landed, { index, capture: true, keyboard: false, widths: [DESKTOP, PHONE], imageAnswers });
      })();
      work.catch(() => undefined);
      const got = await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("no time left")), left); })]);
      if (got.observation.renderedWords < 5 || got.read.widths.length === 0) throw new Error("nothing was drawn");
      reads.push(got.read);
      images.push(...got.images);
    } catch (e) {
      const why = msg(e);
      missed.push(`${url} (${/^(?:it |no time|nothing)/.test(why) ? why : "it did not open"})`);
    } finally {
      clearTimeout(timer);
      await (opened as Page | null)?.close().catch(() => undefined);
    }
  }
  if (missed.length) notes.push(`Not opened in a browser: ${missed.join("; ")}.`);
}
