// ─────────────────────────────────────────────────────────────────────────────
// ERRORS THE BROWSER ITSELF REPORTS: the verdicts. The listening is in
// pulse-agents/page-problems-agent.ts, on the visits the rendered pass already makes.
//
// The honesty rules, because a browser's log is mostly noise:
//   - FAIL is for two things only: the site's OWN script stopping with an error, and one of the
//     site's OWN scripts or stylesheets being missing. Everything else is information.
//   - It must be there twice. An error seen on one visit and not on the next is a race, or us.
//   - Nothing Pulse could have caused counts. When a script was refused to Pulse, or the request
//     guard turned one away, whatever then broke on that page is not held against the site.
//   - Headless Chromium has no graphics card, no sound and no permissions, so an error about one
//     of those is about our browser.
// ─────────────────────────────────────────────────────────────────────────────

import { CATEGORIES } from "./categories";
import { siteHost } from "./site-crawl";
import type { PulseScanCheckInput } from "@/types/pulse";

export const PAGE_PROBLEM_KEYS = ["rendered_no_script_errors", "rendered_own_files_load", "rendered_browser_log_clean"] as const;
export type PageProblemKey = (typeof PAGE_PROBLEM_KEYS)[number];

export const PAGE_PROBLEM_LABELS: Record<PageProblemKey, string> = {
  rendered_no_script_errors: "No script of the site's own stops with an error",
  rendered_own_files_load: "The site's own scripts and stylesheets all load",
  rendered_browser_log_clean: "The browser reports no other problems on the page",
};

/** One uncaught exception or unhandled promise rejection, as the browser reported it. */
export interface ScriptError {
  message: string;
  /** "TypeError", "ReferenceError", or "" when what was thrown was not an error. */
  name: string;
  /** Nobody handled a promise that failed, rather than a script stopping part-way. */
  rejection: boolean;
  /** Address of the script (no query), or of the page for a script written into it. "" = unknown. */
  file: string;
  line: number | null;
  column: number | null;
  /** The site's own code, somebody else's, or code added to the page while it ran. */
  owner: "own" | "other" | "injected" | "unknown";
}

export interface MissingFile { url: string; kind: "script" | "stylesheet"; why: string }
export interface BrowserNote { kind: "mixed" | "csp" | "cookie" | "deprecated" | "console" | "request"; text: string }

export interface PageProblems {
  url: string;
  errors: ScriptError[];
  missing: MissingFile[];
  notes: BrowserNote[];
  /** Files that did not reach Pulse for a reason a visitor may not share. Non-empty = blame nothing. */
  withheld: string[];
}

// ── What an error is worth ──────────────────────────────────────────────────

/** Known to mean nothing: the browser says it, and nothing a visitor sees changes. */
const HARMLESS = /ResizeObserver loop|^(?:Uncaught )?Script error\.?$|AbortError|\babort(?:ed)?\b|cancell?ed|Non-Error promise rejection/i;
/** Things our own browser lacks: graphics, sound, permissions, a person to click. */
const OUR_BROWSER = /webgl|webgpu|\bgpu\b|GL context|getExtension|getShaderPrecisionFormat|getParameter|createShader|clearColor|createTexture|service ?worker|notification|permission|NotAllowed|NotSupported|play\(\)|AudioContext|MediaSource|codec|widevine|speechSynthesis|geolocation|clipboard|user gesture|user activation|requestStorageAccess|QuotaExceeded|headless/i;
/** A request that did not come back. The file or the answer is the finding, not the script. */
const NETWORK = /failed to fetch|load failed|networkerror|network error|network request failed|loading (?:css )?chunk|dynamically imported module|importing a module|timed? ?out|ERR_|status code \d{3}|unexpected token '?</i;
/** React and friends notice the server's page differs from theirs, redraw it and carry on. */
const HYDRATION = /Minified React error #(?:418|419|421|422|423|425)\b|hydrat|did not match|server rendered HTML/i;
const PROGRAMMING = /^(?:TypeError|ReferenceError|SyntaxError|RangeError)$/;

export type ErrorWeight = "fail" | "note" | "ignore";

export function weighError(e: ScriptError): ErrorWeight {
  const text = `${e.name}: ${e.message}`;
  if (HARMLESS.test(text) || OUR_BROWSER.test(text)) return "ignore";
  if (e.owner !== "own") return e.owner === "unknown" ? "ignore" : "note";
  // A request that failed on the way: a blocked tracker, or our own connection. One the site's
  // server refused is noted from its answer instead.
  if (NETWORK.test(text)) return "ignore";
  if (HYDRATION.test(text)) return "note";
  // A promise nobody handled stops nothing by itself; a mistake in the code does.
  if (e.rejection) return PROGRAMMING.test(e.name) ? "fail" : "note";
  return e.name ? "fail" : "note";
}

const pathOf = (url: string) => { try { const u = new URL(url); return u.pathname === "/" ? "the home page" : u.pathname; } catch { return url; } };
/** A build puts a new fingerprint in the file name each time; the error is the same one. */
const fileKey = (file: string) => file.replace(/[.-][A-Za-z0-9_-]{8,40}(?=\.(?:m?js|css)$)/, "");
/** The same error on another page or another visit: numbers and quoted values vary, the rest does not. */
export const errorKey = (e: ScriptError) => `${e.rejection ? "p" : "u"}|${e.message.replace(/\d+/g, "#").slice(0, 160)}|${/\.m?js$/.test(e.file) ? fileKey(e.file) : "page"}`;

// ── Which pages need a second look ──────────────────────────────────────────

/** Pages holding something serious that has been seen on one visit only. */
export function pagesToConfirm(pages: PageProblems[]): string[] {
  const seen = new Map<string, Set<string>>();
  const note = (key: string, url: string) => seen.set(key, (seen.get(key) ?? new Set()).add(url));
  for (const p of pages) {
    if (p.withheld.length === 0) for (const e of p.errors) if (weighError(e) === "fail") note(errorKey(e), p.url);
    for (const m of p.missing) note(m.url, p.url);
  }
  return [...new Set([...seen.values()].filter((urls) => urls.size === 1).map((urls) => [...urls][0]))];
}

// ── Verdicts ────────────────────────────────────────────────────────────────

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);
const MAX_NAMED = 4;

function row(key: PageProblemKey, status: PulseScanCheckInput["status"], detail: string, evidence?: unknown): PulseScanCheckInput {
  const sure = status !== "INCONCLUSIVE";
  return {
    category: CATEGORIES.CODE_QUALITY,
    checkKey: key,
    label: PAGE_PROBLEM_LABELS[key],
    status,
    detail,
    confidence: sure ? "HIGH" : "LOW",
    confidenceReason: sure ? "Reported by the browser while it opened the page." : "The visits did not settle it.",
    ...(sure ? { evidenceStrength: "VERIFIED" as const } : {}),
    ...(evidence !== undefined ? { evidence: JSON.stringify(evidence).slice(0, 2000) } : {}),
  };
}

export function pageProblemsUnavailable(why: string): PulseScanCheckInput[] {
  return PAGE_PROBLEM_KEYS.map((key) => row(key, "INCONCLUSIVE", `Not checked: ${why} This is a gap in the scan, not a finding about the site.`));
}

interface Found<T> { item: T; urls: string[]; confirmed: boolean }

/**
 * `again` is the second look, by address. A thing counts when it was on two separate visits:
 * two pages, or the same page twice.
 */
function gather<T>(pages: PageProblems[], again: ReadonlyMap<string, PageProblems>, read: (p: PageProblems) => T[], keyOf: (x: T) => string): Found<T>[] {
  const out = new Map<string, Found<T>>();
  for (const p of pages) {
    for (const item of read(p)) {
      const key = keyOf(item);
      const f = out.get(key) ?? { item, urls: [], confirmed: false };
      if (!f.urls.includes(p.url)) f.urls.push(p.url);
      const second = again.get(p.url);
      if (f.urls.length > 1 || (second && read(second).some((x) => keyOf(x) === key))) f.confirmed = true;
      out.set(key, f);
    }
  }
  return [...out.values()].sort((a, b) => b.urls.length - a.urls.length);
}

const where = (e: ScriptError) => {
  const at = e.line === null ? "" : ` line ${e.line}${e.column !== null && e.column > 200 ? `, column ${e.column}` : ""}`;
  return `${/\.m?js$/.test(e.file) || !e.file ? pathOf(e.file) || "a script" : `the script written into ${pathOf(e.file)}`}${at}`;
};

export function evaluatePageProblems(pages: PageProblems[], again: ReadonlyMap<string, PageProblems> = new Map()): PulseScanCheckInput[] {
  if (pages.length === 0) return pageProblemsUnavailable("no page could be read in a browser; the site refused it, or a bot check answered.");
  const opened = `${plural(pages.length, "page")} opened in a browser (${list(pages.map((p) => pathOf(p.url)))})`;
  const on = (urls: string[]) => (pages.length === 1 ? "" : ` on ${urls.length === pages.length ? "every page opened" : list(urls.map(pathOf))}`);
  const rows: PulseScanCheckInput[] = [];

  // ── The site's own scripts stopping ──
  {
    const fair = pages.filter((p) => p.withheld.length === 0);
    const serious = gather(fair, again, (p) => (p.withheld.length ? [] : p.errors.filter((e) => weighError(e) === "fail")), errorKey);
    const sure = serious.filter((f) => f.confirmed);
    const doubted = pages.filter((p) => p.withheld.length > 0 && p.errors.some((e) => weighError(e) === "fail"));
    if (sure.length > 0) {
      const hit = new Set(sure.flatMap((f) => f.urls));
      rows.push(row("rendered_no_script_errors", "FAIL",
        `${sure.length === 1 ? "One of the site's own scripts stops" : `${sure.length} of the site's own scripts stop`} with an error on ${pages.length === 1 ? "the page opened" : `${hit.size} of the ${pages.length} pages opened`}: ${sure.slice(0, MAX_NAMED).map((f) => `"${f.item.message}" in ${where(f.item)}${on(f.urls)}`).join("; ")}${sure.length > MAX_NAMED ? ` and ${sure.length - MAX_NAMED} more` : ""}. Whatever that script was going to do next does not happen, so a menu, form or list it sets up may not work for a visitor. Seen on two separate visits.`,
        { errors: sure.slice(0, 10).map((f) => ({ ...f.item, pages: f.urls })) }));
    } else if (serious.length > 0) {
      rows.push(row("rendered_no_script_errors", "INCONCLUSIVE",
        `A script error was seen on one visit and not confirmed by a second: "${serious[0].item.message}" in ${where(serious[0].item)}${on(serious[0].urls)}. It may depend on what loads first. ${opened}.`));
    } else if (doubted.length > 0) {
      rows.push(row("rendered_no_script_errors", "INCONCLUSIVE",
        `Script errors were seen on ${list(doubted.map((p) => pathOf(p.url)))}, but ${list([...new Set(doubted.flatMap((p) => p.withheld))].slice(0, 3))} did not load for Pulse, which may be the cause, so they are not held against the site.`));
    } else {
      rows.push(row("rendered_no_script_errors", "PASS", `No script of the site's own stopped with an error. ${opened}, without clicking anything.`));
    }
  }

  // ── The site's own files missing ──
  {
    const siteOf = (url: string) => { try { return siteHost(new URL(url).hostname); } catch { return ""; } };
    const refusedUs = [...new Set(pages.flatMap((p) => p.withheld.filter((u) => /\.(?:m?js|css)$/i.test(u) && siteOf(u) === siteOf(p.url))))];
    const files = gather(pages, again, (p) => p.missing, (m) => m.url);
    const sure = files.filter((f) => f.confirmed);
    if (sure.length > 0) {
      const styles = sure.some((f) => f.item.kind === "stylesheet");
      const scripts = sure.some((f) => f.item.kind === "script");
      rows.push(row("rendered_own_files_load", "FAIL",
        `${plural(sure.length, "file")} the site asks for ${sure.length === 1 ? "is" : "are"} not there: ${sure.slice(0, MAX_NAMED).map((f) => `${pathOf(f.item.url)} (${f.item.why})${on(f.urls)}`).join("; ")}${sure.length > MAX_NAMED ? ` and ${sure.length - MAX_NAMED} more` : ""}. ${styles && scripts ? "Visitors lose the styling and the features those files hold." : styles ? "Visitors see the page without the styling that file holds." : "Visitors lose whatever that script does."} Asked for on two separate visits.`,
        { missing: sure.slice(0, 20).map((f) => ({ ...f.item, pages: f.urls })) }));
    } else if (files.length > 0) {
      rows.push(row("rendered_own_files_load", "INCONCLUSIVE", `${pathOf(files[0].item.url)} did not load on one visit (${files[0].item.why}) and that was not confirmed by a second. ${opened}.`));
    } else if (refusedUs.length > 0) {
      rows.push(row("rendered_own_files_load", "INCONCLUSIVE", `None of the site's own files was found missing, but ${plural(refusedUs.length, "file")} did not reach Pulse, so it cannot say they all load: ${refusedUs.slice(0, 2).map(pathOf).join("; ")}. ${opened}.`));
    } else {
      rows.push(row("rendered_own_files_load", "PASS", `Every script and stylesheet of the site's own that the browser asked for was there. ${opened}.`));
    }
  }

  // ── Everything else ──
  {
    const all = gather(pages, again, (p) => p.notes, (n) => `${n.kind}|${n.text}`);
    // What a script chose to write in the log can be anything, so it is passed on, not judged.
    const said = all.filter((f) => f.item.kind === "console");
    const notes = all.filter((f) => f.item.kind !== "console");
    const own = gather(pages, again, (p) => p.errors.filter((e) => e.owner === "own" && weighError(e) === "note"), errorKey);
    const others = gather(pages, again, (p) => p.errors.filter((e) => e.owner !== "own" && weighError(e) === "note"), errorKey);
    const items = [
      ...notes.map((f) => `${f.item.text}${on(f.urls)}`),
      ...own.map((f) => `${HYDRATION.test(f.item.message) ? "the page drawn in the browser differs from the one the server sent, so it is drawn twice" : `"${f.item.message}" in ${where(f.item)}`}${on(f.urls)}`),
    ];
    const elsewhere = others.length ? ` ${plural(others.length, "error")} came from other companies' scripts or tags (${list([...new Set(others.map((f) => { try { return f.item.owner === "injected" ? "a tag added while the page ran" : new URL(f.item.file).hostname; } catch { return "unknown"; } }))].slice(0, 3))}), which the site cannot fix itself.` : "";
    const logged = said.length ? ` For information: ${said.slice(0, 3).map((f) => `${f.item.text}${on(f.urls)}`).join("; ")}.` : "";
    rows.push(items.length > 0
      ? row("rendered_browser_log_clean", "WARN", `The browser reported ${plural(items.length, "smaller problem")}: ${items.slice(0, 5).join("; ")}${items.length > 5 ? ` and ${items.length - 5} more` : ""}.${elsewhere}${logged} ${opened}.`, { items: items.slice(0, 15) })
      : row("rendered_browser_log_clean", "PASS", `The browser reported nothing else to fix on the site itself.${elsewhere}${logged} ${opened}.`));
  }
  return rows;
}
