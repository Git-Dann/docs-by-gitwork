// Listens to what the browser itself complains about while a page opens: uncaught errors, its own
// files that are missing, and the issues Chrome's DevTools would list. It adds no visit of its own
// except a second look at a page where something serious was seen once (rendered-a11y-agent.ts).
//
// Listening stops before the page is measured: resizing it and pressing Tab forty times is not what
// a visitor did. Collect-only; the verdicts are in pulse-checks/page-problems.ts.
//
// The page is a stranger's: every list is capped, every text is clipped, addresses lose their
// query, and long tokens are cut out before anything is kept.

import type { CDPSession, HTTPRequest, HTTPResponse, Page } from "puppeteer-core";
import { isChallengePage, siteHost } from "@/server/pulse-checks/site-crawl";
import { registrableDomain } from "@/server/pulse-lite/registrable-domain";
import type { BrowserNote, PageProblems, ScriptError } from "@/server/pulse-checks/page-problems";

const MAX_EACH = 40;

/** Paths on the site's own address that belong to its host or CDN, not to the site. */
const HOST_PLUMBING = /^\/(?:cdn-cgi|_vercel\/(?:insights|speed-insights)|\.netlify\/scripts|_next\/webpack-hmr|_Incapsula_Resource|akam|__zenedge|cdn\/(?:shopifycloud|wpm))(?:\/|$)/i;

/** Messages a framework writes while carrying on as designed: nothing for the site to fix. */
const FRAMEWORK_CHATTER = /hydrat|failed to load resource|failed to fetch RSC payload|^Shopify's Google Analytics stub|^\[?object\b|\[object \w+\]$|consent/i;

/** Two hosts run by the same people: the same registered name, or the same host where that is not known. */
export function sameOwner(url: string, page: string): boolean {
  try {
    const a = new URL(url), b = new URL(page);
    if (siteHost(a.hostname) === siteHost(b.hostname)) return true;
    const ra = registrableDomain(a.hostname);
    return ra !== null && ra === registrableDomain(b.hostname);
  } catch { return false; }
}

const bare = (url: string) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? `${u.origin}${u.pathname}`.slice(0, 200) : ""; } catch { return ""; } };

/** Safe to show: one line, no queries, no long tokens, no email addresses, not long. */
export function cleanText(raw: string, max = 160): string {
  return raw.slice(0, 2_000)
    .replace(/\?[^\s"')]{1,1000}/g, "")
    .replace(/[^\s@"'<>]{1,64}@[^\s@"'<>]{1,200}/g, "…")
    .replace(/[A-Za-z0-9+/_=-]{32,}/g, (m) => (/\d/.test(m) && !m.includes("/") ? "…" : m))
    .replace(/\s+/g, " ").trim().slice(0, max);
}

/** Is this place in the served page inside one of its own script elements? A tag manager's additions are not. */
export function writtenIntoPage(html: string, line: number, column: number): boolean {
  let at = 0;
  for (let i = 0; i < line; i++) {
    const next = html.indexOf("\n", at);
    if (next < 0) return false;
    at = next + 1;
  }
  at += column;
  if (at >= html.length) return false;
  const before = html.slice(0, at + 1).toLowerCase();
  const open = before.lastIndexOf("<script");
  return open >= 0 && before.lastIndexOf("</script") < open && before.indexOf(">", open) >= 0;
}

interface Frame { url?: string; lineNumber?: number; columnNumber?: number }
interface ExceptionDetails {
  text?: string; url?: string; lineNumber?: number; columnNumber?: number;
  stackTrace?: { callFrames?: Frame[] };
  exception?: { className?: string; subtype?: string; description?: string; value?: unknown };
}

/** A shared library's own address: the fault is in whoever called it. */
const LIBRARY_HOST = /(?:^|\.)(?:cdnjs\.cloudflare\.com|jsdelivr\.net|unpkg\.com|ajax\.googleapis\.com|code\.jquery\.com|esm\.sh|ajax\.aspnetcdn\.com)$/i;

export function readException(d: ExceptionDetails, page: string, html: string): ScriptError {
  const rejection = /in promise/i.test(d.text ?? "");
  const isError = d.exception?.subtype === "error";
  const first = (d.exception?.description ?? String(d.exception?.value ?? d.text ?? "")).split("\n")[0];
  const name = isError ? (/^([A-Z]\w{0,60})(?::|$)/.exec(first)?.[1] ?? d.exception?.className ?? "Error") : "";
  const frames = [...(d.stackTrace?.callFrames ?? []), { url: d.url, lineNumber: d.lineNumber, columnNumber: d.columnNumber }].filter((f) => f.url);
  const hostOf = (u: string) => { try { return new URL(u).hostname; } catch { return ""; } };
  const at = frames.find((f) => !LIBRARY_HOST.test(hostOf(f.url!))) ?? frames[0];
  const file = at?.url ? bare(at.url) : "";
  let owner: ScriptError["owner"] = "unknown";
  if (file) {
    if (!sameOwner(file, page) || HOST_PLUMBING.test(new URL(file).pathname)) owner = "other";
    else if (file !== bare(page) || writtenIntoPage(html, at!.lineNumber ?? 0, at!.columnNumber ?? 0)) owner = "own";
    else owner = "injected";
  }
  // Code with no address of its own: a tag added while the page ran, or text run as code. Whoever
  // added it is next on the list, and is not where it broke.
  if (d.stackTrace?.callFrames?.[0] && !d.stackTrace.callFrames[0].url) owner = "injected";
  return {
    message: cleanText(first || "An unnamed error"), name: name.slice(0, 40), rejection, file,
    line: typeof at?.lineNumber === "number" ? at.lineNumber + 1 : null,
    column: typeof at?.columnNumber === "number" ? at.columnNumber + 1 : null,
    owner,
  };
}

interface Issue {
  code?: string;
  details?: {
    mixedContentIssueDetails?: { resolutionStatus?: string; insecureURL?: string; resourceType?: string };
    contentSecurityPolicyIssueDetails?: { blockedURL?: string; violatedDirective?: string; isReportOnly?: boolean; contentSecurityPolicyViolationType?: string };
    cookieIssueDetails?: { cookie?: { name?: string; domain?: string }; cookieExclusionReasons?: string[] };
    deprecationIssueDetails?: { type?: string; sourceCodeLocation?: { url?: string } };
  };
}

/** One of Chrome's own issues in plain words, or null when it is not about this site. */
export function readIssue(issue: Issue, page: string): BrowserNote | null {
  const mixed = issue.details?.mixedContentIssueDetails;
  if (mixed?.resolutionStatus === "MixedContentBlocked") {
    return { kind: "mixed", text: `${bare(mixed.insecureURL ?? "") || "a file"} was blocked because it is asked for over http on an https page` };
  }
  const csp = issue.details?.contentSecurityPolicyIssueDetails;
  if (csp && !csp.isReportOnly) {
    const what = csp.blockedURL ? bare(csp.blockedURL) : csp.contentSecurityPolicyViolationType === "kInlineViolation" ? "a script or style written into the page" : "";
    return what ? { kind: "csp", text: `the site's own security policy blocked ${what} (${cleanText(csp.violatedDirective ?? "", 40)})` } : null;
  }
  const cookie = issue.details?.cookieIssueDetails;
  if (cookie?.cookie?.name && cookie.cookieExclusionReasons?.length && cookie.cookie.domain && sameOwner(`https://${cookie.cookie.domain.replace(/^\./, "")}/`, page)) {
    return { kind: "cookie", text: `the browser refused the site's cookie "${cleanText(cookie.cookie.name, 40)}" (${cookie.cookieExclusionReasons[0].replace(/^Exclude/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()})` };
  }
  const old = issue.details?.deprecationIssueDetails;
  // Inline code is as likely a tag manager's as the site's, so only a file of its own counts.
  if (old?.type && old.sourceCodeLocation?.url && bare(old.sourceCodeLocation.url) !== bare(page) && sameOwner(old.sourceCodeLocation.url, page) && !HOST_PLUMBING.test(new URL(old.sourceCodeLocation.url).pathname)) {
    return { kind: "deprecated", text: `${pathName(old.sourceCodeLocation.url)} uses a browser feature that is being removed (${cleanText(old.type, 60)})` };
  }
  return null;
}
const pathName = (url: string) => { try { return new URL(url).pathname; } catch { return url; } };

export interface PageWatch {
  /** Stop listening and say what was seen. Throws when what opened was a bot check. */
  finish(): Promise<PageProblems>;
}

/**
 * Attach to a page before it navigates. `refused` is filled by the caller's request guard with
 * hosts it turned away, so what breaks because of us is never blamed on the site.
 */
export async function watchPageProblems(page: Page, refused: ReadonlySet<string> = new Set()): Promise<PageWatch> {
  const cdp: CDPSession = await page.createCDPSession();
  const exceptions: ExceptionDetails[] = [];
  const issues: Issue[] = [];
  const consoleErrors: { text: string; url: string }[] = [];
  const missing = new Map<string, PageProblems["missing"][number]>();
  const withheld = new Set<string>();
  const failedCalls = new Map<string, number>();
  let main: HTTPResponse | null = null;
  let on = true;

  cdp.on("Runtime.exceptionThrown", (e: { exceptionDetails: ExceptionDetails }) => { if (on && exceptions.length < MAX_EACH) exceptions.push(e.exceptionDetails); });
  cdp.on("Runtime.consoleAPICalled", (e: { type: string; args?: { value?: unknown; description?: string }[]; stackTrace?: { callFrames?: Frame[] } }) => {
    if (!on || e.type !== "error" || consoleErrors.length >= MAX_EACH) return;
    const text = (e.args ?? []).slice(0, 3).map((a) => (typeof a.value === "string" ? a.value : a.description ?? "")).join(" ");
    consoleErrors.push({ text, url: e.stackTrace?.callFrames?.[0]?.url ?? "" });
  });
  cdp.on("Audits.issueAdded", (e: { issue: Issue }) => { if (on && issues.length < 200) issues.push(e.issue); });

  const framed = (req: HTTPRequest) => { const f = req.frame(); return f !== null && f !== page.mainFrame(); };
  const response = (res: HTTPResponse) => {
    if (!on) return;
    const req = res.request();
    const status = res.status();
    if (status >= 300 && status < 400) return;
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) { main = res; return; }
    if (framed(req)) return;
    const type = req.resourceType();
    const url = req.redirectChain()[0]?.url() ?? req.url();
    const home = main?.url() ?? page.url();
    const own = sameOwner(url, home) && !HOST_PLUMBING.test(pathName(url));
    if (type === "script" || type === "stylesheet") {
      const html = status === 200 && /^text\/html/i.test(res.headers()["content-type"] ?? "");
      if (own && (status === 404 || status === 410 || status >= 500 || html)) {
        if (missing.size < MAX_EACH) missing.set(bare(url), { url: bare(url), kind: type, why: html ? "answers with a web page instead" : status >= 500 ? `the server failed, ${status}` : `missing, ${status}` });
      } else if (type === "script" && status >= 400 && status !== 404 && status !== 410 && withheld.size < MAX_EACH) {
        withheld.add(bare(url));
      }
    } else if ((type === "xhr" || type === "fetch") && own) {
      if (status === 403 || status === 429) withheld.add(bare(url));
      else if ((status === 404 || status >= 500) && failedCalls.size < MAX_EACH) failedCalls.set(bare(url), status);
    }
  };
  const failed = (req: HTTPRequest) => {
    if (!on || framed(req)) return;
    const why = req.failure()?.errorText ?? "";
    // A request the page gave up on, or one its own policy or an unencrypted address stopped.
    if (/ERR_ABORTED|BLOCKED_BY_CSP|blocked:(?:csp|mixed)|BLOCKED_BY_(?:ORB|RESPONSE)/i.test(why)) return;
    const type = req.resourceType();
    let host = "";
    try { host = new URL(req.url()).hostname; } catch { return; }
    const apart = type === "xhr" || type === "fetch" ? sameOwner(req.url(), main?.url() ?? page.url()) : type === "script" || type === "stylesheet";
    if ((apart || (type !== "image" && refused.has(host))) && withheld.size < MAX_EACH) withheld.add(bare(req.url()) || host);
  };
  page.on("response", response);
  page.on("requestfailed", failed);
  await Promise.all([cdp.send("Runtime.enable"), cdp.send("Audits.enable")]);

  return {
    async finish() {
      // Issues arrive a moment after the thing they are about.
      on = false;
      page.off("response", response);
      page.off("requestfailed", failed);
      const url = bare(page.url()) || page.url();
      const html = main ? await Promise.race([(main as HTTPResponse).text().catch(() => ""), new Promise<string>((r) => setTimeout(() => r(""), 2_000))]) : "";
      // What a bot check did in the browser says nothing about the site behind it.
      const answered = main as HTTPResponse | null;
      if (answered && isChallengePage({ status: answered.status(), body: html, headers: answered.headers() })) throw new Error("a bot check answered instead of the page");
      void cdp.detach().catch(() => undefined);
      const notes: BrowserNote[] = issues.flatMap((i) => readIssue(i, url) ?? []);
      for (const [call, status] of failedCalls) notes.push({ kind: "request", text: `the page asked for ${pathName(call)} and got ${status}` });
      for (const c of consoleErrors) {
        if (c.url && sameOwner(c.url, url) && !HOST_PLUMBING.test(pathName(c.url)) && c.text.trim() && !FRAMEWORK_CHATTER.test(c.text)) {
          notes.push({ kind: "console", text: `${pathName(c.url) === "/" ? "the page" : pathName(c.url)} logged "${cleanText(c.text, 120)}"` });
        }
      }
      const seen = new Set<string>();
      return {
        url,
        errors: exceptions.map((e) => readException(e, url, html)),
        missing: [...missing.values()],
        notes: notes.filter((n) => !seen.has(n.text) && Boolean(seen.add(n.text))).slice(0, MAX_EACH),
        withheld: [...withheld],
      };
    },
  };
}
