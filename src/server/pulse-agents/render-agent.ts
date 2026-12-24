// Wave A0 — Render agent.
//
// Fetches a page's HTML **after** its JavaScript has run, so the content and SEO checks can
// read a client-rendered app instead of declaring it unassessable.
//
// Why this exists: Pulse fetches raw HTML. A Lovable/Bolt/v0/Vite app serves an empty shell —
// one measured target had 6 words, 0 headings and 0 links in its source and a complete page in
// the browser — and that population is precisely who Pulse is sold to. Before this, the honest
// outcome for them was INCONCLUSIVE on every content control: not wrong, but not an assessment
// either.
//
// ⚠️ It runs ONLY when the static HTML already looks like a shell. Rendering a server-rendered
// page costs a browser launch to learn nothing, and a scanner that boots Chromium for every URL
// is a scanner nobody runs on a schedule.

import { launchHeadlessBrowser } from "@/server/headless-browser";
import { assertScannableUrl, guardBrowserRequests } from "@/server/pulse-lite/url-guard";
import { staticTextWordCount } from "@/server/pulse-lite/spa-detect";

/** Hard ceiling on the whole attempt. A scan cannot hang on one slow hydration. */
const HARD_TIMEOUT_MS = 25_000;
const NAV_TIMEOUT_MS = 18_000;
/** After load, give late client-side fetches a moment to paint their content. */
const SETTLE_MS = 1_200;

/**
 * A browser gives the whole page back as one line, while served HTML has line breaks. Many
 * checks look for two words "on the same line" (`face.*id.*login`), so on one line they match
 * words from opposite ends of the page ("interFACE … provIDe … login" read as a Face ID login).
 * Start each element on its own line, as written markup does.
 */
export function oneElementPerLine(html: string): string {
  return html.replace(/>(?=<[a-z])/gi, ">\n");
}

export interface RenderResult {
  /** Post-hydration HTML, or null when rendering did not produce usable content. */
  html: string | null;
  /** Visible words in the static source, for the before/after the check details quote. */
  staticWords: number;
  /** Visible words after hydration. */
  renderedWords: number;
  /** Why there is no HTML. Null on success — never an empty string, which reads as "no reason". */
  error: string | null;
}

/**
 * The rendered DOM has to be MATERIALLY richer than the source before it is worth trusting.
 *
 * A page that hydrates to the same content it already served gains nothing, and swapping in a
 * near-identical DOM would make the scan's provenance ("measured from the rendered page") true
 * in letter and misleading in spirit. It also guards the failure that matters: a hydration that
 * errored leaves the shell in place, and without this the shell would be re-measured and its
 * emptiness reported as a confident finding — the exact false FAIL this agent exists to remove.
 */
export function isMateriallyRicher(staticWords: number, renderedWords: number): boolean {
  if (renderedWords < 30) return false;
  return renderedWords >= staticWords * 2 || renderedWords - staticWords >= 100;
}

export async function runRenderAgent(url: string): Promise<RenderResult> {
  const out: RenderResult = { html: null, staticWords: 0, renderedWords: 0, error: null };
  let browser: import("puppeteer-core").Browser | null = null;

  const deadline = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("Rendering timed out.")), HARD_TIMEOUT_MS).unref?.(),
  );

  try {
    const work = (async () => {
      const safeUrl = (await assertScannableUrl(url)).url;
      browser = await launchHeadlessBrowser({ defaultViewport: { width: 1280, height: 900 } });
      const page = await browser.newPage();
      // Same SSRF rule for every subresource the page pulls, not just the navigation —
      // a rendered page fetches whatever it likes, from inside our network.
      await guardBrowserRequests(page);
      await page.goto(safeUrl, { waitUntil: "networkidle2", timeout: NAV_TIMEOUT_MS });
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      return page.content();
    })();

    const html = await Promise.race([work, deadline]);
    out.renderedWords = staticTextWordCount(html);
    out.html = html;
    return out;
  } catch (error) {
    out.error = error instanceof Error ? error.message : "Rendering failed.";
    return out;
  } finally {
    await (browser as import("puppeteer-core").Browser | null)?.close().catch(() => {});
  }
}

// ── Reading several pages of one site ───────────────────────────────────────

/** One page as the browser drew it. status 0 = it did not open, or never drew anything. */
export interface RenderedPage {
  finalUrl: string;
  /** Status of the document request the browser made, after redirects. */
  status: number;
  /** Lower-cased response header names. */
  headers: Record<string, string>;
  /** The DOM after the page's JavaScript ran, serialised. */
  html: string;
}

export interface PageRenderer {
  /** Never throws: a page that does not open comes back with status 0. */
  read(url: string, timeoutMs: number): Promise<RenderedPage>;
  close(): Promise<void>;
}

/** After the network goes quiet, a moment for the last state update to paint. */
const CRAWL_SETTLE_MS = 400;
/** Sites with polling or sockets never go quiet; do not wait for them for ever. */
const CRAWL_IDLE_MS = 3_500;

/**
 * One browser, opened once, for reading several pages of a client-rendered site (the site
 * crawl). Same guards as the single-page render above: every navigation and every
 * subresource goes through the SSRF check, and service workers are bypassed so that no
 * request is made outside the interception. Throws when no browser can be started.
 */
export async function openPageRenderer(): Promise<PageRenderer> {
  const browser = await launchHeadlessBrowser({ defaultViewport: { width: 1280, height: 900 } });

  const read = async (url: string, timeoutMs: number): Promise<RenderedPage> => {
    const nothing: RenderedPage = { finalUrl: url, status: 0, headers: {}, html: "" };
    let context: import("puppeteer-core").BrowserContext | null = null;
    // The page as last read, for one that is still changing when its time is up.
    let latest = nothing;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cut = new Promise<RenderedPage>((resolve) => {
      timer = setTimeout(() => resolve(latest), timeoutMs);
    });
    const work = (async () => {
      const started = Date.now();
      const safeUrl = (await assertScannableUrl(url)).url;
      // A context of its own gives the page its own window. A second tab in a shared window is
      // a background tab, where requestAnimationFrame never fires, and React Helmet sets the
      // page's title, description and canonical in one: every page then seems to keep the
      // homepage's title.
      context = await browser.createBrowserContext();
      const page = await context.newPage();
      await page.setBypassServiceWorker(true);
      // An alert() would otherwise hold the page open until the timeout.
      page.on("dialog", (dialog) => void dialog.dismiss().catch(() => undefined));
      await guardBrowserRequests(page);
      const response = await page.goto(safeUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
      const left = () => timeoutMs - (Date.now() - started) - CRAWL_SETTLE_MS - 300;
      await page
        .waitForNetworkIdle({ idleTime: 500, concurrency: 2, timeout: Math.max(500, Math.min(CRAWL_IDLE_MS, left())) })
        .catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, CRAWL_SETTLE_MS));
      // Two painted frames, so nothing queued for the next frame is missed.
      const painted = await Promise.race([
        page.evaluate(() => new Promise<boolean>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2_000)),
      ]);
      if (!painted) return nothing;
      // Read until two looks agree: a client-side redirect or a late fetch can still be landing.
      const answer = { status: response?.status() ?? 0, headers: response?.headers() ?? {} };
      latest = { ...answer, finalUrl: page.url(), html: await page.content() };
      for (let look = 0; look < 3 && left() > 0; look += 1) {
        await new Promise((resolve) => setTimeout(resolve, CRAWL_SETTLE_MS));
        const next: RenderedPage = { ...answer, finalUrl: page.url(), html: await page.content() };
        const steady = next.finalUrl === latest.finalUrl && Math.abs(next.html.length - latest.html.length) <= latest.html.length * 0.02;
        latest = next;
        if (steady) break;
      }
      return latest;
    })().catch(() => latest);
    try {
      return await Promise.race([work, cut]);
    } finally {
      clearTimeout(timer);
      await (context as import("puppeteer-core").BrowserContext | null)?.close().catch(() => undefined);
    }
  };

  return { read, close: () => browser.close().catch(() => undefined) };
}
