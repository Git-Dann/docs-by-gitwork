/**
 * Types made-up details into a site's forms and watches who they would be sent to.
 *
 * These are real sites, so the promise is absolute: nothing Pulse types leaves this browser.
 *   1. The page loads normally, through a proxy that is the browser's only way out.
 *   2. The proxy is cut. From here no connection of any kind can be made, by anyone
 *      (cut-off-gateway.ts). It cannot be reopened.
 *   3. Only then does Pulse type. It never presses Enter and never clicks.
 *   4. Each request the page tries is written down and answered from here, never passed on.
 *   5. The browser is killed, not closed, so nothing saved for "when the page closes" runs.
 * typed-data-browser.test.ts checks this against a page that does all it can to submit itself.
 *
 * Collect-only: the verdict is evaluateTypedData. Never part of the free public scan.
 */
import type { Browser, HTTPRequest, Page } from "puppeteer-core";
import { launchHeadlessBrowser } from "@/server/headless-browser";
import { companyFor } from "@/server/pulse-speed/third-parties";
import { evaluateTypedData, madeUpValue, typedDataUnavailable, type FieldKind, type OutgoingAttempt, type TypedField, type TypedPage } from "@/server/pulse-privacy/typed-data";
import type { PulseScanCheckInput } from "@/types/pulse";
import { openCutOffGateway, type ApproveHost } from "./cut-off-gateway";
import { FIND_FIELDS_SCRIPT, focusScript, heldScript, leaveScript, SOCKET_WATCH_SCRIPT } from "./typed-data-scripts";
import { COOKIE_WATCH_SCRIPT } from "./cookie-watch-script";
import { readStored, watchCookieHeaders, type StoredRaw } from "./stored-items";

export const MAX_FORM_PAGES = 3;
const PAGE_BUDGET_MS = 26_000;
const TOTAL_BUDGET_MS = 60_000;
const NAV_TIMEOUT_MS = 12_000;
/** For scripts and forms that arrive after the page does. */
const SETTLE_MS = 2_500;
/** For scripts that wait for the first sign of a person before they load. */
const WARM_UP_MS = 1_500;
/** How long after the last field a tool that saves up its messages has to send them. */
const WATCH_MS = 4_000;
const MAX_ATTEMPTS = 600;

const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

export interface TypedDataResult {
  checks: PulseScanCheckInput[];
  pages: TypedPage[];
  /** What these pages had stored before a choice, for the cookie table. */
  stored: { url: string; items: StoredRaw[] }[];
  collectorError?: string;
}

/** Refuse a page that tries to leave with this, never the default: any other reason puts Chromium's error page in its place, and the form goes with it. */
const STAY = "aborted";

const EMPTY_REPLY = { status: 200, contentType: "text/plain", body: "" };

/** Answers a request from here. It never goes anywhere. */
async function answerFromHere(request: HTTPRequest, ownSite: boolean): Promise<void> {
  // Another company's script is told all is well, so it goes on to send what it would have sent.
  // The site's own request fails, so a page that saves drafts does not go on to its next step.
  if (ownSite || request.isNavigationRequest()) return request.abort(STAY).catch(() => undefined);
  const origin = request.headers().origin;
  await request.respond({ ...EMPTY_REPLY, headers: { "access-control-allow-origin": origin ?? "*", "access-control-allow-credentials": "true", "access-control-allow-headers": "*" } }).catch(() => undefined);
}

export async function desktopAgent(browser: Browser): Promise<string> {
  const major = /\/(\d+)\./.exec(await browser.version())?.[1] ?? "140";
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 Gitwork-Pulse/1.0`;
}

export interface TypeOptions {
  /** Replaced by the browser test, whose pages are on this machine. */
  approve?: ApproveHost;
  watchMs?: number;
}

/** Opens one page in a browser of its own, types, watches, and kills the browser. */
export async function typeIntoPage(url: string, options: TypeOptions = {}): Promise<TypedPage & { stored: StoredRaw[] }> {
  const out: TypedPage & { stored: StoredRaw[] } = { url, typed: [], refused: [], attempts: [], formProviders: [], stored: [] };
  const gateway = await openCutOffGateway(options.approve);
  let browser: Browser | null = null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const work = (async () => {
      browser = await launchHeadlessBrowser({ defaultViewport: { width: 1280, height: 900 }, extraArgs: gateway.browserArgs });
      const page = await browser.newPage();
      await fill(page, await desktopAgent(browser), out, gateway.cut, options.watchMs ?? WATCH_MS);
    })();
    work.catch(() => undefined);
    await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("the page took too long")), PAGE_BUDGET_MS); })]);
  } catch (error) {
    out.problem = (error instanceof Error ? error.message : "the browser could not open the page").split("\n")[0].slice(0, 140);
  } finally {
    clearTimeout(timer);
    // In this order: no way out, then no browser. A browser closed politely runs the page's "on close" code.
    gateway.cut();
    const running = browser as Browser | null;
    running?.process()?.kill("SIGKILL");
    await Promise.race([running?.close().catch(() => undefined), wait(2_000)]);
    await gateway.close();
  }
  return out;
}

async function fill(page: Page, userAgent: string, out: TypedPage & { stored: StoredRaw[] }, cut: () => void, watchMs: number): Promise<void> {
  let sealed = false;
  await page.setUserAgent({ userAgent });
  await page.setBypassServiceWorker(true);
  await page.evaluateOnNewDocument(COOKIE_WATCH_SCRIPT);
  await page.evaluateOnNewDocument(SOCKET_WATCH_SCRIPT);
  page.on("dialog", (d) => void d.dismiss().catch(() => undefined));
  const headerCookies = watchCookieHeaders(page);
  await page.setRequestInterception(true);
  const reading: Promise<void>[] = [];
  page.on("request", (request) => {
    if (/^(?:data|blob|about):/i.test(request.url())) return void request.continue().catch(() => undefined);
    if (!sealed) {
      // A page that posts itself somewhere while loading is not something to take part in.
      if (request.isNavigationRequest() && request.method() !== "GET") return void request.abort(STAY).catch(() => undefined);
      return void request.continue().catch(() => undefined);
    }
    const own = companyFor(request.url(), page.url()) === null;
    if (out.attempts.length < MAX_ATTEMPTS) {
      const attempt: OutgoingAttempt = { url: request.url(), method: request.method(), body: null };
      out.attempts.push(attempt);
      if (request.hasPostData()) reading.push(Promise.race([request.content().then((b) => { attempt.body = b ? Buffer.from(b) : null; }, () => undefined), wait(800)]).then(() => answerFromHere(request, own)));
      else void answerFromHere(request, own);
    } else void request.abort(STAY).catch(() => undefined);
  });

  const response = await page.goto(out.url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
  if (response && response.status() >= 400) throw new Error(`the page answered with an error (${response.status()})`);
  await wait(SETTLE_MS);
  out.url = page.url();
  let form = (await page.evaluate(FIND_FIELDS_SCRIPT)) as { fields: { kind: FieldKind; label: string }[]; providers: string[]; blocked: boolean };
  if (form.blocked) throw new Error("the site showed a bot check instead of the page");
  // Someone is here: scripts that wait for a movement before they load now do, while there is still a connection.
  await page.mouse.move(200, 200);
  await page.mouse.move(420, 380, { steps: 6 });
  await page.evaluate("window.scrollBy(0, 200)");
  if (form.fields.length > 0) await page.evaluate(focusScript(0));
  await page.keyboard.press("Shift");
  await wait(WARM_UP_MS);
  form = (await page.evaluate(FIND_FIELDS_SCRIPT)) as typeof form;
  out.formProviders = form.providers;
  out.stored = await readStored(page, headerCookies);
  if (form.fields.length === 0) return;

  sealed = true;
  cut();
  const taken = new Set<string>();
  for (const [n, field] of form.fields.entries()) {
    const { value, token } = madeUpValue(field.kind, taken);
    taken.add(token);
    const typed: TypedField = { ...field, value, token };
    if (!(await page.evaluate(focusScript(n)))) { out.refused.push(field.label); continue; }
    await page.keyboard.type(value, { delay: 12 });
    const keeps = (held: unknown) => (field.kind === "phone" ? String(held).replace(/\D/g, "").includes(token.slice(-8)) : String(held).toLowerCase().includes(token));
    // A window the page opens takes the keyboard for a moment, and a letter or two goes with it
    // (§499). So look before leaving the field, and once only, type over what's there.
    if (!keeps(await page.evaluate(heldScript(n))) && (await page.evaluate(focusScript(n, true)))) await page.keyboard.type(value, { delay: 12 });
    if (keeps(await page.evaluate(leaveScript(n)))) out.typed.push(typed);
    else out.refused.push(field.label);
    await wait(150);
  }
  await wait(watchMs);
  await Promise.race([Promise.all(reading), wait(1_000)]);
  for (const frame of page.frames()) {
    const sockets = (await Promise.race([frame.evaluate("window.__pulseSockets || []").catch(() => []), wait(1_000).then(() => [])])) as { url: string; data: string }[];
    for (const s of sockets) out.attempts.push({ url: s.url.replace(/^ws/i, "http"), method: "WEBSOCKET", body: Buffer.from(s.data) });
  }
}

/** `urls`: pages that look like they hold a contact, sign-up or checkout form, best first. */
export async function runTypedDataAgent(urls: string[], options: TypeOptions = {}): Promise<TypedDataResult> {
  const pages: TypedPage[] = [];
  const stored: TypedDataResult["stored"] = [];
  const started = Date.now();
  try {
    let tried = 0;
    for (const url of urls) {
      if (pages.length >= MAX_FORM_PAGES || Date.now() - started > TOTAL_BUDGET_MS - PAGE_BUDGET_MS / 2) break;
      tried += 1;
      const { stored: items, ...page } = await typeIntoPage(url, options);
      if (items.length > 0) stored.push({ url: page.url, items });
      pages.push(page);
    }
    const problem = pages.length > 0 && pages.every((p) => p.problem) ? pages[0].problem : undefined;
    return { checks: [evaluateTypedData({ pages, notTried: urls.length - tried })], pages, stored, ...(problem ? { collectorError: problem } : {}) };
  } catch (error) {
    const why = (error instanceof Error ? error.message : "the browser could not start").slice(0, 140);
    return { checks: [typedDataUnavailable(`the browser could not start (${why}).`)], pages, stored, collectorError: why };
  }
}
