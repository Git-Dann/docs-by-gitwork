/**
 * The ONE way to launch headless Chromium. Every puppeteer caller must use this.
 *
 * Why this exists: production runs on a musl-libc **Alpine** container, and
 * `@sparticuz/chromium`'s bundled binary is glibc-linked (built for AWS Lambda's
 * Amazon Linux). It physically cannot run there — the two libc ABIs are
 * incompatible, and no installable library fixes it. So the Dockerfile installs
 * Alpine's own Chromium and sets `PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser`
 * (Puppeteer's documented fix for this exact case — https://pptr.dev/troubleshooting).
 *
 * The trap: that env var has to actually be READ at the launch site. It was
 * wired into the Docs/proposals PDF routes but not the Pulse PDF route or the
 * Pulse browser agents, so those three silently launched the unusable Lambda
 * binary — surfacing as "Navigating frame was detached" on the Pulse PDF, and
 * as quietly-missing screenshots/auth checks in the agents (they swallow
 * errors by design). Centralising the launch means a new caller can't get it
 * wrong, and the Alpine/Lambda reasoning lives in one place.
 *
 * The `@sparticuz/chromium` path is kept as the fallback for any environment
 * where no native binary is present (serverless, or a local machine).
 */

import type { Browser } from "puppeteer-core";

export interface LaunchOptions {
  /** Viewport for pages created from this browser. */
  defaultViewport?: { width: number; height: number } | null;
  /** Extra Chromium switches for a caller that drives the page rather than reading it (journeys). */
  extraArgs?: readonly string[];
  /** How long to wait for a free place. See DEFAULT_WAIT_MS before raising it. */
  maxWaitMs?: number;
}

// ── How many may run at once ─────────────────────────────────────────────────

/**
 * One limit for the whole process: the app container has 6 GB for Next and every browser together,
 * and each Chromium wants 300 to 500 MB. One site scan opens at most three or four at a time, so
 * six leaves a scan and a PDF export room beside each other. HEADLESS_BROWSER_LIMIT overrides it.
 */
export const DEFAULT_BROWSER_LIMIT = 6;
/**
 * Shorter than the shortest time a scan's browser agent allows itself (24 s): one that had already
 * given up would never close the browser it was handed afterwards. It also ends any deadlock,
 * where every place is held by someone waiting for a second one.
 */
export const DEFAULT_WAIT_MS = 20_000;
/** Longer than any caller's own budget. A browser still open by then was lost, and holds a place. */
const MAX_LIFETIME_MS = 10 * 60_000;

/** No browser came free in time. Callers treat it as any failed launch: "couldn't check". */
export class BrowserBusyError extends Error {
  status = 503;
  constructor() {
    super("Foundry's browsers are all busy. Try again in a minute.");
    this.name = "BrowserBusyError";
  }
}

export function browserLimit(raw = process.env.HEADLESS_BROWSER_LIMIT): number {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n >= 1 ? n : DEFAULT_BROWSER_LIMIT;
}

// On globalThis because Next can load a module more than once in one process.
const g = globalThis as unknown as { __headlessBrowsers?: { open: number; waiting: (() => void)[] } };
const places = () => (g.__headlessBrowsers ??= { open: 0, waiting: [] });

/** How many browsers are open or starting, and how many callers are waiting. */
export const browserLoad = (): { open: number; waiting: number } => ({ open: places().open, waiting: places().waiting.length });

/** Takes a place, first come first served. The answer gives it back, once, however often it is called. */
async function takePlace(maxWaitMs: number): Promise<() => void> {
  const p = places();
  if (p.open >= browserLimit() || p.waiting.length > 0) {
    await new Promise<void>((resolve, reject) => {
      const turn = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => {
        const i = p.waiting.indexOf(turn);
        if (i >= 0) p.waiting.splice(i, 1);
        reject(new BrowserBusyError());
      }, maxWaitMs);
      p.waiting.push(turn);
    });
    // Whoever left handed its place straight over, so `open` already counts this one.
  } else {
    p.open++;
  }
  let given = false;
  return () => {
    if (given) return;
    given = true;
    const next = p.waiting.shift();
    if (next) next();
    else p.open--;
  };
}

/**
 * Args for a native (distro-installed) Chromium running inside a container.
 * `chromium.args` from @sparticuz/chromium is tuned for Lambda and assumes its
 * own binary/paths, so it isn't the right set for the native one.
 */
const NATIVE_CONTAINER_ARGS = [
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--disable-software-rasterizer",
  "--no-zygote",
];

/**
 * Chrome on a Mac runs from a temporary copy of itself, made at start and removed at exit. When
 * several start and stop at once, one can lose its copy half way and never start (§493). Added to
 * puppeteer's own list and the caller's, not instead of them. Only a Mac has the copy.
 */
export const platformArgs = (platform: NodeJS.Platform = process.platform): string[] =>
  platform === "darwin" ? ["--disable-features=MacAppCodeSignClone"] : [];

/**
 * Launch Chromium, preferring a native binary via PUPPETEER_EXECUTABLE_PATH and
 * falling back to the bundled @sparticuz build. Caller owns `browser.close()`.
 *
 * Waits its turn when too many are open, and throws `BrowserBusyError` if none comes free. The
 * place is given back when the browser goes away, however it goes: closed, killed or crashed.
 */
export async function launchHeadlessBrowser(options: LaunchOptions = {}): Promise<Browser> {
  const giveBack = await takePlace(options.maxWaitMs ?? DEFAULT_WAIT_MS);
  try {
    const browser = await startBrowser(options);
    const lost = setTimeout(() => { browser.process()?.kill("SIGKILL"); giveBack(); }, MAX_LIFETIME_MS);
    lost.unref?.();
    // Fires on close() too, and when the process dies: the connection to it ends either way.
    browser.once("disconnected", () => { clearTimeout(lost); giveBack(); });
    if (!browser.connected) { clearTimeout(lost); giveBack(); }
    return browser;
  } catch (error) {
    giveBack();
    throw error;
  }
}

async function startBrowser(options: LaunchOptions): Promise<Browser> {
  const puppeteer = (await import("puppeteer-core")).default;
  const nativePath = process.env.PUPPETEER_EXECUTABLE_PATH;

  if (nativePath) {
    return puppeteer.launch({
      args: [...NATIVE_CONTAINER_ARGS, ...platformArgs(), ...(options.extraArgs ?? [])],
      executablePath: nativePath,
      headless: true,
      ...(options.defaultViewport !== undefined
        ? { defaultViewport: options.defaultViewport }
        : {}),
    });
  }

  const chromium = (await import("@sparticuz/chromium")).default;
  return puppeteer.launch({
    args: [...chromium.args, ...(options.extraArgs ?? [])],
    executablePath: await chromium.executablePath(),
    headless: true,
    ...(options.defaultViewport !== undefined ? { defaultViewport: options.defaultViewport } : {}),
  });
}
