/**
 * Walks one journey in a real browser and says exactly which step broke.
 *
 * Deterministic: the steps are fixed, the browser is driven by script, no AI is involved.
 *
 * Three answers, never two. PASSED and FAILED are about the product. COULD_NOT_RUN means Pulse
 * was stopped before it could tell (a bot check, no browser, no connection) and is never
 * reported as either.
 *
 * Safety, in the order it applies:
 *   1. every request goes through the shared SSRF guard (url-guard.ts);
 *   2. the page may only go to its own site, its sign-in service or a hosted checkout (origins.ts);
 *   3. a step that would send a form is refused before the press unless it is ticked as one that
 *      sends something, and the send itself is stopped if a page tries it anyway;
 *   4. a saved secret is typed only into this site or its sign-in page, and is taken out of every
 *      word and picture that is kept (scrub.ts, maskScript).
 */
import type { Browser, CDPSession, ElementHandle, Frame, HTTPRequest, HTTPResponse, Page } from "puppeteer-core";
import { BrowserBusyError, launchHeadlessBrowser } from "@/server/headless-browser";
import { NO_TURN } from "./due";
import { assertScannableUrl, fetchScannableUrl, guardBrowserRequests } from "@/server/pulse-lite/url-guard";
import {
  DEFAULT_STEP_SECONDS,
  defaultSeconds,
  MAX_STEP_SECONDS,
  describeStep,
  describeTarget,
  type JourneyConsoleError,
  type JourneyFailedRequest,
  type JourneyStep,
  type JourneyStepResult,
  type Viewport,
} from "@/lib/pulse-journeys/steps";
import { pagesToFollow, productFrom, searchWord, type SeenPage, type SuggestInput } from "@/lib/pulse-journeys/templates";
import { OriginFamily, cleanUrl, sameSite } from "./origins";
import { makeScrub, scrubDeep, type Scrub } from "./scrub";
import {
  CLEAR_SCRIPT, COVERED_SCRIPT, FIELD_SCRIPT, HUMAN_CHECK_SCRIPT, ONE_TAB_SCRIPT, TICKED_SCRIPT,
  INVENTORY_SCRIPT, chooseScript, findOptionScript, findScript, markScript, maskScript, pressCheckScript, textScript,
  type FindQuery, type FindResult, type PressCheck,
} from "./page-scripts";
import { FIND_CONTROLS_SCRIPT } from "@/server/pulse-checks/consent-tracking";

export const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true } as const;
export const DESKTOP = { width: 1280, height: 800, deviceScaleFactor: 1 } as const;
/** The whole walk, whatever the steps ask for. */
export const TOTAL_MS = 150_000;
const POLL_MS = 150;
/** Nothing here gives up while it waits, so a journey can wait longer than a scan's agents do. */
const LAUNCH_WAIT_MS = 60_000;
const MAX_LOG = 25;

export interface JourneyInput {
  baseUrl: string;
  steps: readonly JourneyStep[];
  viewport: Viewport;
  secrets: Readonly<Record<string, string>>;
}

export interface JourneyOutcome {
  status: "PASSED" | "FAILED" | "COULD_NOT_RUN";
  failedStep: number | null;
  message: string | null;
  steps: JourneyStepResult[];
  consoleErrors: JourneyConsoleError[];
  failedRequests: JourneyFailedRequest[];
  finalUrl: string | null;
  failureShot: Buffer | null;
  endShot: Buffer | null;
  durationMs: number;
}

export interface JourneyOptions {
  /** Called as each step starts and ends, with the scrubbed results so far. */
  onProgress?: (steps: JourneyStepResult[]) => void | Promise<void>;
  totalMs?: number;
  /**
   * TESTS ONLY: origins let past the SSRF guard, which rightly refuses the local fixture shop.
   * No route, job or setting can reach this.
   */
  allowOriginsForTest?: readonly string[];
  launch?: typeof launchHeadlessBrowser;
  /** Is Pulse itself online? Asked before blaming a site that didn't answer. */
  online?: () => Promise<boolean>;
}

/** The step didn't work: something about the product, said in plain words. */
class StepFailed extends Error {}
/** Pulse was stopped before it could tell. */
class CouldNotRun extends Error {}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const q = (s: string) => `"${s.replace(/\s+/g, " ").trim()}"`;
const list = (names: string[]) => names.map(q).join(", ");

async function pulseIsOnline(): Promise<boolean> {
  try {
    const res = await fetchScannableUrl("https://www.cloudflare.com/cdn-cgi/trace", { signal: AbortSignal.timeout(6_000) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Chromium's error names, as a person would put them. */
export function plainNetworkError(raw: string): string {
  const code = /(ERR_[A-Z_]+)/.exec(raw)?.[1] ?? "";
  if (/NAME_NOT_RESOLVED|resolve that domain/i.test(raw)) return "The site's address could not be found";
  if (code === "ERR_CONNECTION_REFUSED") return "The site refused the connection";
  if (/ERR_CONNECTION_(RESET|CLOSED|ABORTED)|ERR_EMPTY_RESPONSE/.test(code)) return "The site dropped the connection";
  if (/TIMED_OUT/.test(code) || /timeout/i.test(raw)) return "The site did not answer in time";
  if (/ERR_CERT|ERR_SSL/.test(code)) return "The browser refused the site's security certificate";
  if (code === "ERR_TOO_MANY_REDIRECTS") return "The page redirects in a loop";
  return code ? `The page could not be loaded (${code})` : "The page could not be loaded";
}

const HTTP_WORDS: Record<number, string> = { 404: "page not found", 410: "page gone", 500: "server error", 502: "bad gateway", 503: "service unavailable", 504: "gateway timed out" };
const httpWords = (status: number) => `${status}${HTTP_WORDS[status] ? ` (${HTTP_WORDS[status]})` : ""}`;

export async function runJourney(input: JourneyInput, options: JourneyOptions = {}): Promise<JourneyOutcome> {
  const started = Date.now();
  const walk = new Walk(input, options, started);
  try {
    return await walk.run();
  } finally {
    await walk.close();
  }
}

/**
 * Looks round a site the way a person would before writing journeys for it: the home page, then
 * at most one sign-in, sign-up, contact and product page linked from it, then one search. It
 * reads and it searches; it never fills in or sends anything else.
 */
export async function lookAround(baseUrl: string, homePath: string, options: JourneyOptions = {}): Promise<{ input: SuggestInput } | { problem: string }> {
  const walk = new Walk({ baseUrl, steps: [], viewport: "DESKTOP", secrets: {} }, { totalMs: 75_000, ...options }, Date.now());
  try {
    return await walk.explore(homePath);
  } finally {
    await walk.close();
  }
}

class Walk {
  private browser: Browser | null = null;
  private page!: Page;
  private cdp: CDPSession | null = null;
  private readonly family: OriginFamily;
  private readonly scrub: Scrub;
  private readonly results: JourneyStepResult[];
  private readonly consoleErrors: JourneyConsoleError[] = [];
  private readonly failedRequests: JourneyFailedRequest[] = [];
  private deadline: number;
  private current = 0;
  private opened = false;
  private crashed = false;

  /** What happened during the step under way. */
  private leftSite: string | null = null;
  private blockedSend: string | null = null;
  private download = false;
  private dialogText: string | null = null;
  private navStatus: { status: number; url: string; blockedBy: string | null } | null = null;
  private navError: string | null = null;
  private mayReplaceFamily = false;
  /** The current step may send a form. */
  private sending = false;
  /** The current step is a press that isn't meant to send anything. */
  private guardingSend = false;
  /** The control being pressed is about the basket or the way to the checkout: its form may go. */
  private basketPress = false;
  private readonly inflight = new Set<HTTPRequest>();
  private lastActivity = Date.now();
  private navigating: HTTPRequest | null = null;
  /** Values this journey typed into ordinary (not search) boxes, to recognise them being sent. */
  private readonly typed: string[] = [];
  /** The frame the last thing was found in, so a key goes where the person was typing. */
  private frame: Frame | null = null;

  constructor(private readonly input: JourneyInput, private readonly options: JourneyOptions, private readonly started: number) {
    this.family = new OriginFamily(input.baseUrl);
    this.scrub = makeScrub(input.secrets);
    this.deadline = started + (options.totalMs ?? TOTAL_MS);
    this.results = input.steps.map((s, i) => ({ id: s.id, number: i + 1, label: this.scrub(describeStep(s)), status: "waiting", ms: null }));
  }

  // ── The walk ───────────────────────────────────────────────────────────────

  async run(): Promise<JourneyOutcome> {
    try {
      if (!this.trusted(this.input.baseUrl)) await assertScannableUrl(this.input.baseUrl);
    } catch (e) {
      return this.outcome("COULD_NOT_RUN", null, `${(e as Error).message}`);
    }
    try {
      await this.launch();
    } catch (e) {
      console.warn("[pulse-journeys] browser did not start:", this.scrub((e as Error).message).slice(0, 200));
      return this.outcome("COULD_NOT_RUN", null, e instanceof BrowserBusyError ? NO_TURN : "Pulse's browser did not start, so nothing was checked. Try again in a minute.");
    }

    for (let i = 0; i < this.input.steps.length; i++) {
      const step = this.input.steps[i];
      const result = this.results[i];
      this.current = i + 1;
      this.resetStep(step);
      result.status = "running";
      await this.progress();
      const t0 = Date.now();
      try {
        if (t0 >= this.deadline) throw new StepFailed(this.tooLong());
        const note = await this.within(this.perform(step), this.stepMs(step) + 12_000);
        this.afterStep(step);
        result.status = "passed";
        const notes = [note, this.dialogText ? `The page showed a message, ${q(this.dialogText)}, which Pulse closed` : null].filter(Boolean);
        if (notes.length) result.note = this.scrub(notes.join(". ")).slice(0, 300);
        result.ms = Date.now() - t0;
      } catch (e) {
        result.ms = Date.now() - t0;
        const { status, message } = await this.explain(e, step);
        result.status = "failed";
        result.message = this.scrub(message).slice(0, 600);
        for (const rest of this.results.slice(i + 1)) rest.status = "not_reached";
        const shot = this.crashed ? null : await this.photograph();
        await this.progress();
        return this.outcome(status, i + 1, `Step ${i + 1}: ${result.message}`, shot);
      }
    }
    await this.progress();
    return this.outcome("PASSED", null, null, null, await this.photograph());
  }

  async explore(homePath: string): Promise<{ input: SuggestInput } | { problem: string }> {
    let home: SeenPage;
    try {
      if (!this.trusted(this.input.baseUrl)) await assertScannableUrl(this.input.baseUrl);
      await this.launch();
      home = await this.visit(homePath);
    } catch (e) {
      const known = e instanceof StepFailed || e instanceof CouldNotRun || (e as { name?: string }).name === "UrlNotScannableError";
      return { problem: known ? (e as Error).message : "Pulse's browser could not open the site. Try again in a minute." };
    }
    const wall = await this.humanCheck().catch(() => null);
    if (wall) return { problem: `The site stopped Pulse with ${wall}, so there is nothing to suggest from. You can still add a journey by hand.` };
    const pages: SuggestInput["pages"] = {};
    for (const { kind, path } of pagesToFollow(home)) {
      if (Date.now() > this.deadline - 25_000) break;
      const seen = await this.visit(path).catch(() => null);
      if (!seen) continue;
      if (kind !== "listing") pages[kind] = seen;
      else {
        const product = productFrom(seen);
        const page = product ? await this.visit(product).catch(() => null) : null;
        if (page) pages.product = page;
      }
    }
    return { input: { home, pages, search: await this.provenSearch(home).catch(() => null) } };
  }

  private async visit(path: string): Promise<SeenPage> {
    const step: JourneyStep = { id: "look", kind: "open", value: path, seconds: 20 };
    this.resetStep(step);
    await this.open(step, Date.now() + this.stepMs(step));
    this.afterStep(step);
    let cookieBanner = false;
    for (const frame of this.frames()) {
      const found = await this.look<{ reject: unknown; accept: unknown }>(frame, FIND_CONTROLS_SCRIPT);
      if (found?.reject || found?.accept) cookieBanner = true;
    }
    const seen = await this.look<Omit<SeenPage, "cookieBanner">>(this.page.mainFrame(), INVENTORY_SCRIPT);
    if (!seen) throw new StepFailed("The page could not be read.");
    // Sign-in often lives on app.example.com. A page there is named by its whole address, and
    // links to other people's sites are dropped.
    const here = new URL(this.page.url());
    const bare = (host: string) => host.replace(/^www\./, "");
    const away = bare(here.host) !== bare(new URL(this.input.baseUrl).host);
    const whole = (path: string) => (away && path.startsWith("/") ? `${here.origin}${path}` : path);
    const links = seen.links.map((l) => ({ ...l, path: whole(l.path) })).filter((l) => l.path.startsWith("/") || sameSite(l.path, this.input.baseUrl));
    return { ...seen, path: whole(seen.path), links, cookieBanner };
  }

  /**
   * Search once for a word the site uses, and see what shows it worked: the word in the address,
   * or a line on the page that wasn't there before. Without either, nothing is suggested, because
   * the word was already on the page and a broken search would pass.
   */
  private async provenSearch(home: SeenPage): Promise<SuggestInput["search"]> {
    const field = home.forms.find((f) => f.search && f.fields.length > 0)?.fields[0];
    if (!field || Date.now() > this.deadline - 15_000) return null;
    const word = searchWord(home);
    await this.visit(home.path);
    if (home.cookieBanner) await this.cookies(Date.now() + 5_000);
    const box: JourneyStep = { id: "look", kind: "type", target: field.name, by: field.how, value: word, seconds: 6 };
    this.resetStep(box);
    await this.type(box, word, false, Date.now() + 6_000);
    const go: JourneyStep = { id: "look", kind: "press", value: "Enter" };
    this.resetStep(go);
    const before = this.page.url();
    await this.press(go, Date.now() + 10_000);
    this.afterStep(go);
    const after = this.page.url();
    if (after !== before && decoded(after).toLowerCase().includes(word)) return { word, proof: "address", value: word };
    if (after === before) return null;
    const results = await this.readsText("results");
    return results.has ? { word, proof: "text", value: "results" } : null;
  }

  async close(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    if (!browser) return;
    await Promise.race([browser.close().catch(() => undefined), sleep(5_000)]);
    // A tab stuck in a loop can keep close() waiting: never leave a browser behind.
    try {
      if (browser.process()?.exitCode === null) browser.process()?.kill("SIGKILL");
    } catch {
      /* already gone */
    }
  }

  private async outcome(status: JourneyOutcome["status"], failedStep: number | null, message: string | null, failureShot: Buffer | null = null, endShot: Buffer | null = null): Promise<JourneyOutcome> {
    if (failedStep === null && status === "COULD_NOT_RUN") for (const r of this.results) r.status = "not_reached";
    let finalUrl: string | null = null;
    try {
      finalUrl = this.page && this.opened ? cleanUrl(this.page.url()) : null;
    } catch {
      /* the tab has gone */
    }
    return {
      // The last word on secrets: everything stored goes through the scrubber once more.
      ...scrubDeep({ status, failedStep, message, steps: this.results, consoleErrors: this.consoleErrors, failedRequests: this.failedRequests, finalUrl }, this.scrub),
      failureShot,
      endShot,
      durationMs: Date.now() - this.started,
    };
  }

  private async progress(): Promise<void> {
    if (!this.options.onProgress) return;
    try {
      await this.options.onProgress(scrubDeep(structuredClone(this.results), this.scrub));
    } catch {
      /* showing progress never breaks the walk */
    }
  }

  private stepMs(step: JourneyStep): number {
    const wanted = Math.min(MAX_STEP_SECONDS, Math.max(1, step.seconds ?? defaultSeconds(step.kind))) * 1_000;
    return Math.max(500, Math.min(wanted, this.deadline - Date.now()));
  }

  private tooLong(): string {
    return `The whole journey took longer than ${Math.round((this.options.totalMs ?? TOTAL_MS) / 1000)} seconds, so Pulse stopped here.`;
  }

  private async within<T>(work: Promise<T>, ms: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    work.catch(() => undefined);
    try {
      return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new StepFailed("The page stopped responding.")), ms); })]);
    } finally {
      clearTimeout(timer);
    }
  }

  // ── The browser ────────────────────────────────────────────────────────────

  private trusted(url: string): boolean {
    if (!this.options.allowOriginsForTest?.length) return false;
    try {
      return this.options.allowOriginsForTest.includes(new URL(url).origin);
    } catch {
      return false;
    }
  }

  private async launch(): Promise<void> {
    const size = this.input.viewport === "PHONE" ? PHONE : DESKTOP;
    const asked = Date.now();
    this.browser = await (this.options.launch ?? launchHeadlessBrowser)({
      maxWaitMs: LAUNCH_WAIT_MS,
      defaultViewport: { ...size },
      extraArgs: ["--block-new-web-contents", "--disable-features=PasswordManagerOnboarding,Translate", "--mute-audio"],
    });
    // Waiting for a browser is Pulse's time, not the site's: it must not make a journey "too slow".
    this.deadline += Date.now() - asked;
    const page = await this.browser.newPage();
    this.page = page;
    page.setDefaultTimeout(DEFAULT_STEP_SECONDS * 1_000);
    await page.setViewport({ ...size });
    const version = /Chrome\/([\d.]+)/.exec(await this.browser.version())?.[1] ?? "140.0.0.0";
    // A phone's own address, so a site serves the phone its phone page. It still says it is Pulse.
    await page.setUserAgent({
      userAgent:
        this.input.viewport === "PHONE"
          ? `Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Mobile Safari/537.36 Gitwork-Pulse/1.0`
          : `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36 Gitwork-Pulse/1.0`,
    });
    await page.setExtraHTTPHeaders({ "Accept-Language": "en-GB,en;q=0.9" });
    await page.setBypassServiceWorker(true);
    await page.evaluateOnNewDocument(ONE_TAB_SCRIPT);

    // Nothing is ever downloaded, and an unencrypted socket (which the request guard can't see)
    // is never opened.
    this.cdp = await page.createCDPSession();
    await this.cdp.send("Browser.setDownloadBehavior", { behavior: "deny", eventsEnabled: true }).catch(() => undefined);
    this.cdp.on("Browser.downloadWillBegin", () => { this.download = true; });
    await this.cdp.send("Network.enable").catch(() => undefined);
    await this.cdp.send("Network.setBlockedURLs", { urls: ["ws://*"] } as never).catch(() => undefined);

    page.on("dialog", (dialog) => {
      this.dialogText ??= dialog.message().slice(0, 160);
      // "Leave this page?" is part of moving on. Everything else is answered with Cancel, the
      // answer that does nothing.
      void (dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss()).catch(() => undefined);
    });
    page.on("error", () => { this.crashed = true; });
    page.on("pageerror", (error) => this.logConsole(error instanceof Error ? error.message : String(error)));
    page.on("console", (message) => {
      // "Failed to load resource" repeats what failedRequests says better.
      if (message.type() === "error" && !/^Failed to load resource/.test(message.text())) this.logConsole(message.text());
    });
    this.browser.on("targetcreated", (target) => {
      if (target.type() === "page" && target.opener()) void target.page().then((p) => p?.close()).catch(() => undefined);
    });
    this.watchRequests(page);
    await guardBrowserRequests({
      setRequestInterception: (on) => page.setRequestInterception(on),
      on: (_event, guard) => {
        page.on("request", (request) => { void this.screen(request, guard); });
      },
    });
  }

  /** The journey's own rules first, then the shared guard decides. */
  private async screen(request: HTTPRequest, guard: (request: HTTPRequest) => void | Promise<void>): Promise<void> {
    const url = request.url();
    const ownPage = request.isNavigationRequest() && request.frame() === this.page.mainFrame();
    if (ownPage && /^https?:/i.test(url)) {
      if (!this.family.mayVisit(url)) {
        if (this.mayReplaceFamily && request.redirectChain().length > 0) this.family.add(url);
        else {
          this.leftSite = url;
          return void (await request.abort("blockedbyclient").catch(() => undefined));
        }
      }
      if (request.method() !== "GET" && !this.sending && this.guardingSend && !this.basketPress) {
        this.blockedSend = url;
        return void (await request.abort("blockedbyclient").catch(() => undefined));
      }
    } else if (this.guardingSend && !this.sending && /^(POST|PUT|PATCH)$/.test(request.method()) && this.carriesTyped(request)) {
      this.blockedSend = url;
      return void (await request.abort("blockedbyclient").catch(() => undefined));
    }
    if (this.trusted(url)) return void (await request.continue().catch(() => undefined));
    await guard(request);
  }

  /** Is this request sending what the journey typed into a form? */
  private carriesTyped(request: HTTPRequest): boolean {
    const body = request.postData();
    if (!body || this.typed.length === 0) return false;
    let plain = body;
    try {
      plain += ` ${decodeURIComponent(body.replace(/\+/g, " "))}`;
    } catch {
      /* not form-encoded */
    }
    return this.typed.some((v) => plain.includes(v));
  }

  private watchRequests(page: Page): void {
    const matters = (r: HTTPRequest) => /^(document|xhr|fetch|script|stylesheet)$/.test(r.resourceType());
    page.on("request", (r) => {
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) this.navigating = r;
      if (matters(r)) { this.inflight.add(r); this.lastActivity = Date.now(); }
    });
    const done = (r: HTTPRequest) => {
      if (this.inflight.delete(r)) this.lastActivity = Date.now();
      if (this.navigating === r) this.navigating = null;
    };
    page.on("requestfinished", done);
    page.on("requestfailed", (r) => {
      const main = r.isNavigationRequest() && r.frame() === page.mainFrame();
      const reason = r.failure()?.errorText ?? "";
      done(r);
      if (/BLOCKED_BY_CLIENT|ERR_ABORTED/.test(reason)) return; // stopped by the page or by Pulse, not broken
      if (main) this.navError = reason;
      // The guard aborts with ERR_FAILED. That is Pulse refusing a private address, not the site failing.
      this.logRequest(r, reason === "net::ERR_FAILED" ? "blocked or failed" : plainNetworkError(reason).replace(/^The site('s)? ?/, "").replace(/^./, (c) => c.toLowerCase()));
    });
    page.on("response", (response) => {
      const r = response.request();
      if (r.isNavigationRequest() && r.frame() === page.mainFrame() && !(response.status() >= 300 && response.status() < 400)) {
        this.navStatus = { status: response.status(), url: response.url(), blockedBy: botWall(response) };
      }
      // A missing tab icon breaks nothing for anyone.
      if (response.status() >= 400 && !/\/favicon\.ico$/.test(new URL(response.url()).pathname)) this.logRequest(r, `answered ${httpWords(response.status())}`);
    });
  }

  private logConsole(text: string): void {
    const clean = this.scrub(text.replace(/https?:\/\/[^\s"')]+/g, cleanUrl).replace(/\s+/g, " ").trim()).slice(0, 300);
    if (clean && this.consoleErrors.length < MAX_LOG && !this.consoleErrors.some((e) => e.text === clean)) this.consoleErrors.push({ step: this.current, text: clean });
  }

  private logRequest(r: HTTPRequest, reason: string): void {
    if (!/^https?:/i.test(r.url()) || this.failedRequests.length >= MAX_LOG) return;
    const url = this.scrub(cleanUrl(r.url()));
    if (!this.failedRequests.some((f) => f.url === url && f.reason === reason)) this.failedRequests.push({ step: this.current, method: r.method(), url, reason });
  }

  private resetStep(step: JourneyStep): void {
    this.leftSite = null; this.blockedSend = null; this.download = false; this.dialogText = null; this.navStatus = null; this.navError = null;
    this.sending = step.submits === true;
    this.guardingSend = !this.sending && ["click", "press", "choose", "tick"].includes(step.kind);
    this.mayReplaceFamily = false;
    this.basketPress = false;
  }

  // ── What went wrong ────────────────────────────────────────────────────────

  /** Things a step can cause without itself failing. */
  private afterStep(step: JourneyStep): void {
    if (this.crashed) throw new CouldNotRun("The page crashed the browser tab.");
    if (this.blockedSend) throw new StepFailed(`This would have sent what was typed to ${cleanUrl(this.blockedSend)}, so Pulse stopped it. If you mean to send it, tick "This submits something" on this step.`);
    if (this.leftSite) throw new StepFailed(`This went to ${new URL(this.leftSite).host}, which is a different site from ${this.family.name}, so the journey stopped here.`);
    if (this.download) throw new StepFailed("This started a file download. Pulse doesn't download files, so the journey stopped here.");
    if (step.kind === "open") return;
    const nav = this.navStatus;
    if (nav?.blockedBy) throw new CouldNotRun(nav.blockedBy);
    if (nav && nav.status >= 400) throw new StepFailed(`${describeStep(step)} opened a page that answered ${httpWords(nav.status)}.`);
    if (this.navError) throw new StepFailed(`${describeStep(step)} tried to open a page that didn't load. ${plainNetworkError(this.navError)}.`);
  }

  private async explain(error: unknown, step: JourneyStep): Promise<{ status: "FAILED" | "COULD_NOT_RUN"; message: string }> {
    if (this.crashed) return { status: "COULD_NOT_RUN", message: "The page crashed the browser tab, so Pulse can't say whether it works for people." };
    if (error instanceof CouldNotRun) return { status: "COULD_NOT_RUN", message: error.message };
    // A bot check explains almost any later failure, and says nothing about what people see.
    const check = await this.within(this.humanCheck(), 3_000).catch(() => null);
    if (check) return { status: "COULD_NOT_RUN", message: `The site stopped Pulse with ${check}. A person may well get through, so this says nothing about whether it works.` };
    if (error instanceof StepFailed) {
      // The real cause can be behind the symptom: "no button" because the page never arrived.
      const cause = !/answered \d|didn't load|would have sent|different site|file download/.test(error.message) ? this.cause(step) : null;
      return { status: "FAILED", message: cause ? `${error.message} ${cause}` : error.message };
    }
    if (Date.now() >= this.deadline) return { status: "FAILED", message: this.tooLong() };
    const raw = (error as Error)?.message ?? String(error);
    if (/Target closed|Session closed|Protocol error|detached/i.test(raw)) return { status: "COULD_NOT_RUN", message: "Pulse lost its browser part-way through, so this step wasn't checked." };
    console.warn("[pulse-journeys] unexpected step error:", this.scrub(raw).slice(0, 200));
    return { status: "FAILED", message: `The browser could not do this: ${raw.replace(/\s+/g, " ").slice(0, 160)}` };
  }

  private cause(step: JourneyStep): string | null {
    try {
      if (step.kind !== "open") this.afterStep(step);
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }

  private async humanCheck(): Promise<string | null> {
    return (await this.page.mainFrame().evaluate(HUMAN_CHECK_SCRIPT)) as string | null;
  }

  // ── Waiting ────────────────────────────────────────────────────────────────

  /** Wait for the page to stop moving: no page loading, and nothing fetched for a moment. */
  private async settle(until: number): Promise<void> {
    await sleep(120);
    const quietBy = Date.now() + 5_000;
    while (Date.now() < until) {
      const quiet = Date.now() - this.lastActivity >= 400 || this.inflight.size === 0;
      if (!this.navigating && (quiet || Date.now() > quietBy)) break;
      await sleep(80);
    }
    // The new page's own scripts need a moment to put it on screen.
    while (Date.now() < until) {
      const ready = await this.page.evaluate("document.readyState").catch(() => "loading");
      if (ready !== "loading") break;
      await sleep(80);
    }
  }

  /** Every frame a person would look in, the page itself first. */
  private frames(): Frame[] {
    const main = this.page.mainFrame();
    return [main, ...this.page.frames().filter((f) => f !== main && !f.detached)].slice(0, 15);
  }

  private async look<T>(frame: Frame, script: string): Promise<T | null> {
    try {
      return (await Promise.race([frame.evaluate(script), sleep(4_000).then(() => null)])) as T | null;
    } catch {
      return null; // navigating or gone; the next look will tell
    }
  }

  private queryFor(step: JourneyStep, want: FindQuery["want"]): FindQuery {
    return { want, by: step.by ?? "auto", target: step.target?.trim() ?? "", role: step.role };
  }

  private async findOnce(query: FindQuery): Promise<{ frame: Frame; hit: FindResult } | { miss: FindResult[] }> {
    let best: { frame: Frame; hit: FindResult } | null = null;
    const miss: FindResult[] = [];
    for (const frame of this.frames()) {
      const r = await this.look<FindResult>(frame, findScript(query));
      if (!r) continue;
      if (r.badSelector) throw new StepFailed(`${q(query.target)} is not a CSS selector the browser understands.`);
      if (r.score > 0) {
        if (!best || r.score > best.hit.score + 3) best = { frame, hit: r };
      } else miss.push(r);
    }
    return best ?? { miss };
  }

  /** Keep looking until it is there and usable, or say in plain words why it never was. */
  private async find(step: JourneyStep, want: FindQuery["want"], until: number): Promise<{ frame: Frame; hit: FindResult; el: ElementHandle }> {
    const query = this.queryFor(step, want);
    let last: { miss: FindResult[] } | { frame: Frame; hit: FindResult } = { miss: [] };
    for (;;) {
      last = await this.findOnce(query);
      if ("hit" in last && !(last.hit.disabled && want !== "see")) {
        const handle = await last.frame.evaluateHandle("window.__pulseFound").catch(() => null);
        const el = handle?.asElement() as ElementHandle | null | undefined;
        if (el) return { ...last, el };
      }
      if (Date.now() >= until) break;
      await sleep(POLL_MS);
    }
    if ("hit" in last) throw new StepFailed(`The ${last.hit.noun} ${q(last.hit.name)} is on the page but switched off, so nobody can use it.`);
    throw new StepFailed(this.notFound(step, want, last.miss));
  }

  private notFound(step: JourneyStep, want: FindQuery["want"], miss: FindResult[]): string {
    const what = { click: "button or link says", type: "box is called", choose: "drop-down is called", tick: "tick box says", see: "button, box, link or heading says" }[want];
    const subject = step.by === "css" ? `Nothing on the page matches the selector ${step.target}` : step.by === "role" ? `There is no ${describeTarget(step).replace(/^the /, "")}` : `No ${what} ${q(step.target ?? "")}`;
    const hidden = miss.map((m) => m.hidden).find(Boolean);
    if (hidden) return `${step.by === "css" ? `${step.target}` : q(hidden)} is in the page but nobody can see it: it is hidden.${this.input.viewport === "PHONE" ? " On a phone it may be inside a menu." : ""}`;
    const near = miss.flatMap((m) => m.near).sort((a, b) => b.like - a.like)[0];
    if (near) return `${subject}. The closest was ${q(near.name)}.`;
    const others = [...new Set(miss.flatMap((m) => m.others))].slice(0, 5);
    return `${subject}. ${others.length ? `What is there: ${list(others)}.` : "There is nothing like that on the page at all."}`;
  }

  /** Words anywhere a person can read them. */
  private async readsText(want: string): Promise<{ has: boolean; near: string; words: number }> {
    let near = "";
    let words = 0;
    for (const frame of this.frames()) {
      const r = await this.look<{ has: boolean; near: string; words: number }>(frame, textScript(want));
      if (!r) continue;
      if (r.has) return { has: true, near: "", words: r.words };
      near ||= r.near;
      words += r.words;
    }
    return { has: false, near, words };
  }

  // ── The steps ──────────────────────────────────────────────────────────────

  /** Does one step. Returns a note worth showing, or nothing. */
  private async perform(step: JourneyStep): Promise<string | void> {
    const until = Date.now() + this.stepMs(step);
    if (step.kind !== "open" && !this.opened) throw new StepFailed("No page has been opened yet. Start with an \"Open a page\" step.");
    switch (step.kind) {
      case "open": return this.open(step, until);
      case "click": return this.click(step, until);
      case "type": return this.type(step, step.value ?? "", false, until);
      case "secret": {
        const value = this.input.secrets[step.secret ?? ""];
        if (value === undefined) throw new CouldNotRun(`The saved secret ${q(step.secret ?? "")} is missing, so Pulse had nothing to type. Add it under Saved secrets.`);
        return this.type(step, value, true, until);
      }
      case "choose": return this.choose(step, until);
      case "press": return this.press(step, until);
      case "tick": return this.tick(step, until);
      case "cookies": return this.cookies(until);
      case "waitFor":
        await this.waitFor(step, until);
        return;
      case "expectVisible": {
        const { hit } = await this.find(step, "see", until);
        return hit.disabled ? "It is there, but switched off" : undefined;
      }
      case "expectText": return this.expectText(step.value ?? "", until);
      case "expectNoText": return this.expectNoText(step.value ?? "", until);
      case "expectAddress": return this.poll(until, async () => (decoded(this.page.url()).toLowerCase().includes((step.value ?? "").trim().toLowerCase()) ? null : `The address is ${cleanUrl(this.page.url())}, which doesn't contain ${q(step.value ?? "")}.`));
      case "expectTitle": return this.poll(until, async () => {
        const title = await this.page.title().catch(() => "");
        return title.replace(/\s+/g, " ").toLowerCase().includes((step.value ?? "").replace(/\s+/g, " ").trim().toLowerCase()) ? null : title ? `The page title is ${q(title.slice(0, 120))}, which doesn't contain ${q(step.value ?? "")}.` : "The page has no title.";
      });
    }
  }

  private async poll(until: number, check: () => Promise<string | null>): Promise<void> {
    for (;;) {
      const problem = await check();
      if (!problem) return;
      if (Date.now() >= until) throw new StepFailed(problem);
      await sleep(POLL_MS);
    }
  }

  private async open(step: JourneyStep, until: number): Promise<string | void> {
    const target = new URL(step.value?.trim() || "/", this.input.baseUrl).toString();
    if (!this.family.isOwn(target)) throw new StepFailed(`${new URL(target).host} is a different site from ${this.family.name}. A journey stays on its own site.`);
    if (!this.trusted(target)) await assertScannableUrl(target).catch((e: Error) => { throw /resolve that domain/.test(e.message) ? e : new StepFailed(e.message); }).catch(async (e) => { if (e instanceof StepFailed) throw e; await this.blameNetwork("ERR_NAME_NOT_RESOLVED"); });
    const first = !this.opened;
    this.mayReplaceFamily = first;
    let response: HTTPResponse | null = null;
    try {
      response = await this.page.goto(target, { waitUntil: "domcontentloaded", timeout: Math.max(1_000, until - Date.now()) });
    } catch (e) {
      const raw = (e as Error).message;
      if (this.leftSite) return; // afterStep says where it went
      if (this.download) return;
      if (/Navigation timeout/i.test(raw)) throw new StepFailed(`The page had not loaded after ${Math.round(this.stepMs(step) / 1000)} seconds.`);
      await this.blameNetwork(this.navError ?? raw);
    } finally {
      this.mayReplaceFamily = false;
    }
    this.opened = true;
    await this.settle(Math.min(until, Date.now() + 6_000));
    const wall = response ? botWall(response) : null;
    if (wall) throw new CouldNotRun(wall);
    const status = response?.status() ?? this.navStatus?.status ?? 200;
    if (status === 401) throw new CouldNotRun("The site asks for a username and password before showing anything, in the browser's own box. Pulse can't fill that in.");
    if (status === 403 || status === 429) throw new CouldNotRun(`The site refused Pulse (${status}). A person may well get through, so this says nothing about whether it works.`);
    if (status >= 400) throw new StepFailed(`${cleanUrl(target)} answered ${httpWords(status)}.`);
    const landed = cleanUrl(this.page.url());
    if (landed !== cleanUrl(target) && landed !== `${cleanUrl(target)}/`) return `It led to ${landed}`;
  }

  /** A site that didn't answer: is it them, or is it us? */
  private async blameNetwork(raw: string): Promise<never> {
    if (!(await (this.options.online ?? pulseIsOnline)())) throw new CouldNotRun("Pulse had no internet connection, so nothing was checked.");
    throw new StepFailed(`${plainNetworkError(raw)}.`);
  }

  /** Refuse a press that would send something, unless the step says that is the point. */
  private async checkSend(step: JourneyStep, frame: Frame, of: "found" | "focus"): Promise<void> {
    if (step.submits) return;
    const check = await this.look<PressCheck>(frame, pressCheckScript(of));
    if (check?.sends) throw new StepFailed(`${check.what ? q(check.what) : "This"} would send something, so Pulse didn't press it. If you mean to, tick "This submits something" on this step.`);
    this.basketPress = check?.basket === true;
  }

  private async click(step: JourneyStep, until: number): Promise<string | void> {
    let { frame, hit, el } = await this.find(step, "click", until);
    await this.checkSend(step, frame, "found");
    ({ frame, hit, el } = await this.pressable(step, "click", until, { frame, hit, el }));
    this.frame = frame;
    await el.click({ delay: 30 });
    await this.settle(until);
    if (hit.count > 1) return `${hit.count} things say ${q(hit.name)}; Pulse used the first`;
  }

  /** Wait until nothing is on top of it and it has stopped moving. */
  private async pressable(step: JourneyStep, want: FindQuery["want"], until: number, found: { frame: Frame; hit: FindResult; el: ElementHandle }) {
    let current = found;
    for (;;) {
      const cover = await this.look<{ gone: boolean; by: string | null }>(current.frame, COVERED_SCRIPT);
      if (cover && !cover.gone && !cover.by) {
        const before = await current.el.boundingBox().catch(() => null);
        await sleep(60);
        const after = await current.el.boundingBox().catch(() => null);
        if (before && after && Math.abs(before.x - after.x) < 2 && Math.abs(before.y - after.y) < 2) return current;
      }
      if (Date.now() >= until) {
        if (cover?.by) throw new StepFailed(`${q(current.hit.name)} is there, but something is on top of it: ${q(cover.by)}.${/cookie|consent|privacy/i.test(cover.by) ? " Add a \"Close the cookie banner\" step before this one." : ""}`);
        return current;
      }
      await sleep(POLL_MS);
      if (!cover || cover.gone) current = await this.find(step, want, until);
    }
  }

  private async type(step: JourneyStep, value: string, secret: boolean, until: number): Promise<string | void> {
    const found = await this.find(step, "type", until);
    const { frame, el } = await this.pressable(step, "type", until, found);
    this.frame = frame;
    const field = await this.look<{ type: string; readOnly: boolean; value: number }>(frame, FIELD_SCRIPT);
    if (field?.readOnly) throw new StepFailed(`The box ${q(found.hit.name)} can't be typed in: it is read-only.`);
    if (secret) {
      const at = frame.url();
      const where = /^https?:/i.test(at) ? at : this.page.url();
      if (!this.family.mayTypeSecret(where)) throw new StepFailed(`The box ${q(found.hit.name)} belongs to ${new URL(where).host}, not ${this.family.name}, so Pulse didn't type a saved secret into it.`);
    } else if (field?.type === "password") {
      throw new StepFailed(`${q(found.hit.name)} is a password box. Use "Type a saved secret", so the value is encrypted and never shown.`);
    }
    // Marked before the typing, so a photograph taken because the typing failed is masked too.
    await frame.evaluate(markScript(secret));
    await el.click({ delay: 20 }).catch(() => undefined);
    await frame.evaluate(CLEAR_SCRIPT);
    if (field?.value) await this.page.keyboard.press("Backspace");
    await this.page.keyboard.type(value, { delay: value.length > 80 ? 0 : 12 });
    const check = await this.look<PressCheck>(frame, pressCheckScript("focus"));
    // What goes in a search box is meant to be sent. Anything else is remembered, so a press
    // that would send it can be stopped.
    if (check?.sends && value.trim().length >= 4) this.typed.push(value);
    await this.settle(Math.min(until, Date.now() + 1_500));
    const after = await this.look<{ value: number }>(frame, FIELD_SCRIPT);
    if (after && after.value === 0 && value) throw new StepFailed(`The box ${q(found.hit.name)} stayed empty after typing in it.`);
  }

  private async choose(step: JourneyStep, until: number): Promise<string | void> {
    const { frame, el, hit } = await this.find(step, "choose", until);
    this.frame = frame;
    const want = step.value?.trim() ?? "";
    let native: { native: boolean; value?: string | null; options?: string[] } | null = null;
    await this.poll(until, async () => {
      native = await this.look(frame, chooseScript(want));
      if (!native?.native || native.value != null) return null;
      return `${q(hit.name)} has no option ${q(want)}. ${native.options?.length ? `The options are ${list(native.options)}.` : "It has no options at all."}`;
    });
    const picked = native as { native: boolean; value?: string | null } | null;
    if (picked?.native) {
      await el.select(picked.value as string);
    } else {
      await this.pressable(step, "choose", until, { frame, el, hit });
      await el.click();
      await this.poll(until, async () => {
        const r = await this.look<{ found: boolean; options: string[] }>(frame, findOptionScript(want));
        return r?.found ? null : `${q(hit.name)} opened, but has no option ${q(want)}.${r?.options.length ? ` The options are ${list(r.options)}.` : ""}`;
      });
      const option = (await frame.evaluateHandle("window.__pulseFound")).asElement() as ElementHandle | null;
      await option?.click();
    }
    await this.settle(until);
  }

  private async press(step: JourneyStep, until: number): Promise<void> {
    const key = step.value || "Enter";
    const frame = this.frame && !this.frame.detached ? this.frame : this.page.mainFrame();
    if (key === "Enter" || key === "Space") await this.checkSend(step, frame, "focus");
    await this.page.keyboard.press((key === "Space" ? " " : key) as never);
    await this.settle(until);
  }

  private async tick(step: JourneyStep, until: number): Promise<string | void> {
    const want = !step.untick;
    const found = await this.find(step, "tick", until);
    const { frame, el, hit } = await this.pressable(step, "tick", until, found);
    this.frame = frame;
    if ((await this.look<boolean>(frame, TICKED_SCRIPT)) === want) return `It was already ${want ? "ticked" : "unticked"}`;
    await el.click({ delay: 20 });
    await this.settle(Math.min(until, Date.now() + 2_000));
    const now = await this.look<boolean>(frame, TICKED_SCRIPT);
    if (now !== null && now !== want) throw new StepFailed(`${q(hit.name)} didn't stay ${want ? "ticked" : "unticked"} after being pressed.`);
  }

  /** Says no to cookies where the banner offers it, else yes, as a person would to get past it. */
  private async cookies(until: number): Promise<string> {
    const giveUp = Math.min(until, Date.now() + 4_000);
    type Controls = { reject: { text: string } | null; accept: { text: string } | null };
    for (;;) {
      let accept: { frame: Frame; text: string } | null = null;
      for (const frame of this.frames()) {
        const found = await this.look<Controls>(frame, FIND_CONTROLS_SCRIPT);
        if (found?.reject) return this.closeBanner(frame, found.reject.text, "reject", until);
        if (found?.accept) accept ??= { frame, text: found.accept.text };
      }
      if (accept) return this.closeBanner(accept.frame, accept.text, "accept", until);
      if (Date.now() >= giveUp) return "There was no cookie banner";
      await sleep(250);
    }
  }

  private async closeBanner(frame: Frame, text: string, how: "accept" | "reject", until: number): Promise<string> {
    const hit = await this.look<FindResult>(frame, findScript({ want: "click", by: "auto", target: text }));
    if (hit?.score) {
      const el = (await frame.evaluateHandle("window.__pulseFound").catch(() => null))?.asElement() as ElementHandle | null | undefined;
      await el?.click().catch(() => undefined);
      await this.settle(Math.min(until, Date.now() + 3_000));
      return `Pressed ${q(text)}${how === "accept" ? ", as the banner offers no way to refuse on its first screen" : ""}`;
    }
    return "There is a cookie banner, but Pulse couldn't press its button";
  }

  private async waitFor(step: JourneyStep, until: number): Promise<void> {
    if (step.by === "css" || step.by === "role" || step.by === "placeholder" || step.by === "label") {
      await this.find(step, "see", until);
      return;
    }
    const want = step.target ?? "";
    for (;;) {
      if ((await this.readsText(want)).has) return;
      const r = await this.findOnce(this.queryFor(step, "see"));
      if ("hit" in r) return;
      if (Date.now() >= until) throw new StepFailed(`Waited ${Math.round(this.stepMs(step) / 1000)} seconds and ${this.notFound(step, "see", r.miss).replace(/^No /, "no ")}`);
      await sleep(POLL_MS);
    }
  }

  private async expectText(want: string, until: number): Promise<void> {
    let near = "";
    let words = 0;
    for (;;) {
      const r = await this.readsText(want);
      if (r.has) return;
      near = r.near; words = r.words;
      if (Date.now() >= until) break;
      await sleep(POLL_MS);
    }
    throw new StepFailed(`The page doesn't say ${q(want)}.${near ? ` The closest was ${q(near)}.` : words < 5 ? " The page is almost empty." : ""}`);
  }

  private async expectNoText(want: string, until: number): Promise<void> {
    // Gone means gone for a second, not a gap between two pages.
    let goneSince = 0;
    for (;;) {
      const there = this.navigating !== null || (await this.readsText(want)).has;
      if (there) goneSince = 0;
      else if (!goneSince) goneSince = Date.now();
      else if (Date.now() - goneSince >= 900) return;
      if (Date.now() >= until && goneSince === 0) throw new StepFailed(`The page still says ${q(want)}.`);
      await sleep(POLL_MS);
    }
  }

  // ── The photograph ─────────────────────────────────────────────────────────

  /** What the person would have seen, with every saved secret blanked out. None if that can't be promised. */
  private async photograph(): Promise<Buffer | null> {
    if (!this.opened) return null;
    try {
      const values = Object.values(this.input.secrets).filter(Boolean);
      if (values.length > 0) {
        for (const frame of this.frames()) {
          const at = frame.url();
          // Somebody else's frame is never told the secret, even to hide it. It was never typed there.
          if (/^https?:/i.test(at) && !this.family.mayTypeSecret(at)) continue;
          if ((await this.within(frame.evaluate(maskScript(values)), 4_000)) !== true) return null;
        }
      }
      const bytes = await this.within(this.page.screenshot({ type: "jpeg", quality: 62, captureBeyondViewport: false }), 8_000);
      return Buffer.from(bytes);
    } catch {
      return null;
    }
  }
}

function decoded(url: string): string {
  try {
    return `${url} ${decodeURIComponent(url)}`;
  } catch {
    return url;
  }
}

/** A bot wall, by the marks its maker leaves in the response. Never by a bare 403, which is judged separately. */
export function botWall(response: Pick<HTTPResponse, "status" | "headers">): string | null {
  const h = response.headers();
  const status = response.status();
  const name =
    h["cf-mitigated"] ? "Cloudflare"
    : status >= 400 && h["x-datadome"] ? "DataDome"
    : status >= 400 && /akamaighost/i.test(h.server ?? "") ? "Akamai"
    : status >= 400 && h["x-iinfo"] ? "Imperva"
    : null;
  return name ? `The site's bot protection (${name}) stopped Pulse. A person may well get through, so this says nothing about whether it works.` : null;
}
