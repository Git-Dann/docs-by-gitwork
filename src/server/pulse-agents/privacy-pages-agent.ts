/**
 * The privacy questions that need more than the first page: what other pages store on a visitor's
 * device, what the site's cookie policy says, and who is sent what is typed into its forms.
 * Works from the pages the crawl found. Internal scans only, like the crawl.
 */
import { launchHeadlessBrowser } from "@/server/headless-browser";
import { guardBrowserRequests, rememberedLookup } from "@/server/pulse-lite/url-guard";
import { classifyPage, isSameSite, pageIdentity, pageKind, type CrawlObservation } from "@/server/pulse-checks/site-crawl";
import type { PolicyPage, StoredReading } from "@/server/pulse-privacy/cookies";
import { typedDataUnavailable } from "@/server/pulse-privacy/typed-data";
import type { PulseScanCheckInput } from "@/types/pulse";
import type { Browser } from "puppeteer-core";
import { COOKIE_WATCH_SCRIPT } from "./cookie-watch-script";
import { readStored, watchCookieHeaders } from "./stored-items";
import { desktopAgent, runTypedDataAgent } from "./typed-data-agent";

/** Pages opened only to see what they store, the cookie policy included. */
const MAX_TOUR_PAGES = 4;
const TOUR_BUDGET_MS = 30_000;
const PAGE_WAIT_MS = 2_500;
const NAV_TIMEOUT_MS = 9_000;
const MAX_POLICY_TEXT = 200_000;
/** The words of a page, folded-away sections included, without its code. */
const READ_TEXT_SCRIPT = `(() => {
  if (!document.body) return "";
  const copy = document.body.cloneNode(true);
  for (const el of copy.querySelectorAll("script,style,noscript,template,svg")) el.remove();
  return copy.textContent.replace(/\\s+/g, " ").slice(0, ${MAX_POLICY_TEXT});
})()`;

export interface PrivacyPagesResult {
  checks: PulseScanCheckInput[];
  readings: StoredReading[];
  policy: PolicyPage | null;
  collectorError?: string;
}

interface Candidate { url: string; html: string | null }

/** Pages that answered: the ones read in full first, then links that were only checked. */
function candidates(obs: CrawlObservation): Candidate[] {
  const ctx = { home: obs.home, catchAllBody: obs.catchAll?.status === 200 ? obs.catchAll.body : null, rendered: obs.rendered };
  const home = obs.home.finalUrl || obs.home.url;
  const read = [obs.home, ...obs.pages.map((p) => p.fetch), ...(obs.trustPages ?? []).map((t) => t.fetch)]
    .filter((p) => p === obs.home || classifyPage(p, ctx) === "page").map((p) => ({ url: p.finalUrl || p.url, html: p.body }));
  const linked = obs.linkChecks.filter((l) => l.status === 200 && isSameSite(l.url, home)).map((l) => ({ url: l.url, html: null }));
  const seen = new Set<string>();
  return [...read, ...linked].filter((c) => { const id = pageIdentity(c.url); return !seen.has(id) && Boolean(seen.add(id)); });
}

const FORM_PATH = /(?:^|\/)(?:contact(?:-us)?|get-in-touch|enquir(?:y|e|ies)|sign-?up|register|join|get-started|create-account|start-free|free-trial|trial|checkout|basket|cart|quote|get-a-quote|book(?:-a-(?:demo|call))?|demo|request-(?:a-)?demo|newsletter|subscribe)(?:[/.]|$)/i;
/** A field for a person's details in the page's own HTML. Bounded, so it stays linear. */
const PERSONAL_FIELD = /<input\b[^>]{0,600}(?:type=["']?(?:email|tel)\b|name=["']?[\w[\]-]{0,40}(?:e-?mail|phone))/i;

/** Pages that look like they hold a contact, sign-up or checkout form, best first. */
export function formPages(obs: CrawlObservation): string[] {
  const scored = candidates(obs).map((c) => {
    const path = new URL(c.url).pathname;
    const looks = FORM_PATH.test(path);
    const field = c.html !== null && PERSONAL_FIELD.test(c.html);
    // A page read in full, with a form's name and no field in it, may still draw one by script.
    return { url: c.url, score: looks && field ? 4 : looks && c.html !== null ? 2 : looks ? 3 : field ? 1 : 0 };
  }).filter((c) => c.score > 0).sort((a, b) => b.score - a.score);
  // One of each address shape: /quote/a and /quote/b are the same form twice. And one page that only
  // has a field on it, because that is the newsletter box every page of the site carries.
  const shapes = new Set<string>();
  let plain = 0;
  return scored.filter((c) => {
    const shape = new URL(c.url).pathname.replace(/^\/[a-z]{2}(?:-[a-z]{2})?(?=\/|$)/i, "").split("/").slice(0, 2).join("/").replace(/\/$/, "");
    if (shapes.has(shape) || (c.score === 1 && plain > 0)) return false;
    if (c.score === 1) plain += 1;
    return Boolean(shapes.add(shape));
  }).map((c) => c.url).slice(0, 10);
}

/** The site's cookie policy, or its privacy policy when that is where it writes about cookies. */
export function policyPage(obs: CrawlObservation): string | null {
  const all = candidates(obs);
  const cookie = all.find((c) => /cookie/i.test(new URL(c.url).pathname) && !/\/(?:blog|news|articles?|products?|recipes?)\//i.test(c.url));
  if (cookie) return cookie.url;
  return all.find((c) => c.html !== null && /privacy|datenschutz/i.test(new URL(c.url).pathname) && /cookie/i.test(c.html))?.url ?? null;
}

function tourPages(obs: CrawlObservation, skip: ReadonlySet<string>): string[] {
  const kinds = new Set<string>();
  return candidates(obs).slice(1).filter((c) => c.html !== null && !skip.has(c.url)).filter((c) => {
    const kind = pageKind(c.url) ?? "other";
    return !kinds.has(kind) && Boolean(kinds.add(kind));
  }).map((c) => c.url);
}

async function tour(urls: string[], policyUrl: string | null): Promise<{ readings: StoredReading[]; policy: PolicyPage | null }> {
  const readings: StoredReading[] = [];
  let policy: PolicyPage | null = null;
  const started = Date.now();
  let browser: Browser | null = null;
  let over = false;
  let timer: NodeJS.Timeout | undefined;
  const walk = async () => {
    // One visitor walking through the site, who never answers the cookie banner.
    browser = await launchHeadlessBrowser({ defaultViewport: { width: 1280, height: 900 } });
    const page = await browser.newPage();
    await page.setUserAgent({ userAgent: await desktopAgent(browser) });
    await page.evaluateOnNewDocument(COOKIE_WATCH_SCRIPT);
    const headers = watchCookieHeaders(page);
    page.on("dialog", (d) => void d.dismiss().catch(() => undefined));
    await guardBrowserRequests(page, rememberedLookup());
    for (const url of urls) {
      if (over || Date.now() - started > TOUR_BUDGET_MS - NAV_TIMEOUT_MS / 2) break;
      const opened = await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS }).catch(() => null);
      if (!opened || opened.status() >= 400) continue;
      await new Promise((r) => { setTimeout(r, PAGE_WAIT_MS); });
      readings.push({ url: page.url(), when: "BEFORE_CHOICE", items: await readStored(page, headers) });
      if (url === policyUrl) {
        const texts = await Promise.all(page.frames().slice(0, 6).map((f) => Promise.race([
          f.evaluate(READ_TEXT_SCRIPT).catch(() => ""),
          new Promise<string>((r) => { setTimeout(() => r(""), 2_000); }),
        ]) as Promise<string>));
        const text = texts.join("\n").slice(0, MAX_POLICY_TEXT);
        if (/cookie/i.test(text) && text.length > 400) policy = { url: page.url(), text };
      }
    }
  };
  try {
    // A page can jam the browser so that no question to it is ever answered. What was read by then counts.
    const work = walk();
    work.catch(() => undefined);
    await Promise.race([work, new Promise<void>((r) => { timer = setTimeout(r, TOUR_BUDGET_MS + 5_000); })]);
    if (readings.length === 0 && urls.length > 0 && Date.now() - started >= TOUR_BUDGET_MS) throw new Error("the pages took too long");
  } catch (error) {
    // What was read before the browser failed still counts. With nothing read, say why.
    if (readings.length === 0) throw error;
  } finally {
    over = true;
    clearTimeout(timer);
    const open = browser as Browser | null;
    if (open) {
      await Promise.race([open.close().catch(() => undefined), new Promise((r) => { setTimeout(r, 4_000); })]);
      open.process()?.kill("SIGKILL");
    }
  }
  return { readings, policy };
}

export async function runPrivacyPagesAgent(obs: CrawlObservation | null): Promise<PrivacyPagesResult> {
  if (!obs) return { checks: [typedDataUnavailable("the pages of this site could not be read, so no form was found to try.")], readings: [], policy: null };
  if (obs.pages.length === 0 && classifyPage(obs.home, { home: obs.home, catchAllBody: null, rendered: obs.rendered }) !== "page") {
    return { checks: [typedDataUnavailable("the site did not show Pulse its pages, so no form was found to try.")], readings: [], policy: null };
  }
  const forms = formPages(obs);
  const policyUrl = policyPage(obs);
  const urls = [...new Set([...(policyUrl ? [policyUrl] : []), ...tourPages(obs, new Set([...forms.slice(0, 3), policyUrl ?? ""]))])].slice(0, MAX_TOUR_PAGES);
  let failed: string | undefined;
  const walked = urls.length > 0
    ? await tour(urls, policyUrl).catch((error: unknown) => { failed = (error instanceof Error ? error.message : "the browser could not start").slice(0, 160); return { readings: [], policy: null }; })
    : { readings: [], policy: null };
  const typed = await runTypedDataAgent(forms);
  const readings = [...walked.readings, ...typed.stored.map((s) => ({ ...s, when: "BEFORE_CHOICE" as const }))];
  const collectorError = typed.collectorError ?? failed;
  return { checks: typed.checks, readings, policy: walked.policy, ...(collectorError ? { collectorError } : {}) };
}
