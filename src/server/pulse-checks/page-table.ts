/**
 * The pages behind a scan, one row each: what every page the crawl asked for answered, and what
 * is wrong on it. The crawl_* checks say "3 pages have no title"; this says which, in one place.
 *
 * Same rules as `evaluateSiteCrawl` (site-crawl.ts), read the other way round, and one more on
 * top: `keepReported` drops anything whose check did not come out as a problem, so the table can
 * never accuse a page of something the findings do not. Pure.
 */
import {
  analysePage,
  classifyPage,
  isUndrawn,
  pageIdentity,
  pageKind,
  saysNotFound,
  isSameSite,
  externalLinkIsDead,
  type ClassifyContext,
  type CrawlObservation,
  type FetchedPage,
  type PageKind,
  type PageVerdict,
} from "./site-crawl";
import { staticTextWordCount } from "@/server/pulse-lite/spa-detect";
import type { PageOutcome, PageProblem, ScanEvidence, ScanPageRow, ScanPages } from "@/types/pulse-evidence";

/** Rows and problems per row that are stored. The crawl reads fewer pages than this. */
const MAX_ROWS = 40;
const MAX_PROBLEMS = 15;

const KIND_WORDS: Record<PageKind, string> = {
  pricing: "Pricing", signup: "Sign up", login: "Sign in", contact: "Contact", about: "About",
  product: "Product", article: "Article", blog: "Blog", checkout: "Checkout", docs: "Help",
};
const SHOULD_INDEX = new Set<PageKind>(["pricing", "product", "article", "blog", "about", "docs"]);

/** What a rendered problem is called when it is counted on a page. */
const RENDERED_WORDS: Record<string, [one: string, many: string]> = {
  rendered_text_contrast: ["piece of text too faint to read easily", "pieces of text too faint to read easily"],
  touch_target_size: ["control too small to tap", "controls too small to tap"],
  rendered_focus_visible: ["control that looks the same when focused", "controls that look the same when focused"],
  rendered_focus_not_obscured: ["control covered when focused", "controls covered when focused"],
  rendered_keyboard_reachable: ["control the keyboard cannot reach", "controls the keyboard cannot reach"],
  rendered_no_keyboard_trap: ["control in a keyboard trap", "controls in a keyboard trap"],
  rendered_no_sideways_scroll: ["thing wider than the screen", "things wider than the screen"],
  rendered_text_not_cut_off: ["piece of text cut off", "pieces of text cut off"],
  rendered_controls_not_covered: ["button or link under another one", "buttons and links under another one"],
  rendered_images_load: ["picture that does not load", "pictures that do not load"],
};

const OUTCOME: Record<PageVerdict, PageOutcome> = {
  page: "read", not_found: "missing", soft_404: "unread", shell_echo: "undrawn", redirect_home: "redirected",
  offsite: "redirected", challenge: "blocked", unreadable: "blocked", failed: "unread", not_html: "unread",
};

const pathOf = (url: string) => { try { const u = new URL(url); return u.pathname + u.search; } catch { return url; } };
const landed = (p: FetchedPage) => p.finalUrl || p.url;

export function buildPageTable(obs: CrawlObservation, evidence: ScanEvidence | null): ScanPages {
  const ctx: ClassifyContext = { home: obs.home, catchAllBody: obs.catchAll?.status === 200 ? obs.catchAll.body : null, rendered: obs.rendered };
  const homeId = pageIdentity(landed(obs.home));
  const homeVerdict = classifyPage(obs.home, { home: obs.home, catchAllBody: null });
  const entries = [
    { fetch: obs.home, verdict: homeVerdict, kind: null as PageKind | null, label: "Home" as string | null, judged: true },
    ...obs.pages.map((p) => ({ fetch: p.fetch, verdict: classifyPage(p.fetch, ctx), kind: p.kind, label: p.kind ? KIND_WORDS[p.kind] : null, judged: true })),
    // Read for what they publish, not judged by the crawl checks, so no problems are listed on them.
    ...(obs.trustPages ?? []).map((p) => ({ fetch: p.fetch, verdict: classifyPage(p.fetch, ctx), kind: null, label: "Legal", judged: false })),
  ];
  const read = entries.map((e) => {
    const real = e.verdict === "page";
    const shell = real && isUndrawn(e.fetch.body, obs.rendered);
    return { ...e, id: pageIdentity(landed(e.fetch)), real, shell, a: real ? analysePage(e.fetch.body, e.fetch.headers) : null };
  });
  const homeNoindex = Boolean(read[0].a?.noindex);

  /** Another judged page with the same words here. Page 2 of a list repeats page 1 on purpose. */
  const twin = (me: (typeof read)[number], pick: (a: NonNullable<(typeof read)[number]["a"]>) => string | null) => {
    const mine = me.a && !me.a.noindex ? pick(me.a)?.toLowerCase() : null;
    if (!mine || /[?&](?:p|page|pg|paged|offset|start)=/i.test(landed(me.fetch))) return null;
    return read.find((o) => o.id !== me.id && o.judged && !o.shell && o.a && !o.a.noindex && o.a.lang === me.a!.lang && pick(o.a)?.toLowerCase() === mine) ?? null;
  };

  const rows = new Map<string, ScanPageRow>();
  for (const e of read) {
    if (rows.has(e.id) && e.real) continue;
    const url = landed(e.fetch);
    const problems: PageProblem[] = [];
    const add = (checkKey: string, text: string, severity: PageProblem["severity"] = "WARN") => problems.push({ checkKey, text, severity });
    if (e.a && e.judged) {
      const a = e.a;
      const https = /^https:/i.test(url);
      if (!e.shell) {
        const sameTitle = twin(e, (x) => x.title);
        const sameDescription = twin(e, (x) => x.metaDescription);
        if (!a.title) add("crawl_page_titles", "No page title");
        else if (sameTitle) add("crawl_page_titles", `Same title as ${pathOf(landed(sameTitle.fetch))}`);
        if (!a.metaDescription && !a.noindex) add("crawl_meta_descriptions", "No description for search results");
        else if (sameDescription) add("crawl_meta_descriptions", `Same description as ${pathOf(landed(sameDescription.fetch))}`);
        if (a.imagesMissingAlt) add("crawl_image_alt_text", `${a.imagesMissingAlt} of ${a.images} pictures with no alternative text`);
        const targets = a.canonicals.flatMap((c) => { try { return [new URL(c, url).toString()]; } catch { return []; } });
        const target = targets.find((t) => pageIdentity(t) === e.id) ?? targets[0];
        if (target && e.id !== homeId && pageIdentity(target) === homeId) add("crawl_canonical_tags", "Tells search engines it is a copy of the home page");
        else if (target && !isSameSite(target, landed(obs.home))) add("crawl_canonical_tags", `Tells search engines the real page is ${target}`);
      }
      if (!a.lang) add("crawl_html_lang", "Does not say what language it is in");
      if (!a.hasViewport) add("crawl_viewport_meta", "Not set up for phones, so it shows zoomed out");
      if (https && !a.upgradeInsecureRequests && a.activeMixed.length) add("crawl_mixed_content", `Loads scripts or styles over plain http, which browsers block: ${a.activeMixed[0]}`, "FAIL");
      else if (https && !a.upgradeInsecureRequests && a.passiveMixed.length) add("crawl_mixed_content", `Loads pictures or media over plain http: ${a.passiveMixed[0]}`);
      if (https && a.insecureFormActions.length) add("crawl_insecure_forms", `Has a form that sends what people type unencrypted, to ${a.insecureFormActions[0]}`, "FAIL");
      if (a.noindex && !homeNoindex && e.kind && SHOULD_INDEX.has(e.kind)) add("crawl_noindex_key_pages", "Asks search engines to leave it out");
    }
    const drawnMissing = e.verdict === "soft_404" && Boolean(obs.rendered) && ctx.catchAllBody !== null && saysNotFound(ctx.catchAllBody) && saysNotFound(e.fetch.body);
    if (drawnMissing) add("crawl_broken_internal_links", "Shows the site's own \"not found\" page");
    if (e.verdict === "not_found") add("crawl_broken_internal_links", `Linked to, but answers ${e.fetch.status}`);
    rows.set(e.real ? e.id : pageIdentity(e.fetch.url), {
      url: e.real ? url : e.fetch.url,
      kind: e.label,
      status: e.fetch.status,
      outcome: drawnMissing ? "missing" : e.shell ? "undrawn" : OUTCOME[e.verdict],
      title: e.a?.title ?? null,
      words: e.real && !e.shell ? staticTextWordCount(e.fetch.body) : null,
      ms: e.fetch.ms ?? null,
      problems,
    });
  }

  // A broken link is fixed on the page that has it, so that is the page it is listed on.
  for (const link of obs.linkChecks) {
    if (link.status !== 404 && link.status !== 410) continue;
    for (const from of link.from) rows.get(pageIdentity(from))?.problems.push({ checkKey: "crawl_broken_internal_links", text: `Links to ${pathOf(link.url)}, which answers ${link.status}`, severity: "WARN" });
  }

  for (const link of obs.externalLinks?.checks ?? []) {
    if (!externalLinkIsDead(link)) continue;
    for (const from of link.from) rows.get(pageIdentity(from))?.problems.push({ checkKey: "crawl_broken_external_links", text: link.noDomain ? `Links to ${new URL(link.url).hostname}, a domain that no longer exists` : `Links to ${link.url.slice(0, 120)}, which answers ${link.status}`, severity: "WARN" });
  }

  evidence?.pages.forEach((page, i) => {
    const id = pageIdentity(page.url);
    const row = rows.get(id) ?? { url: page.url, kind: i === 0 ? "Home" : KIND_WORDS[pageKind(page.url) ?? "product"], status: 200, outcome: "read" as const, title: page.title || null, words: null, ms: null, problems: [] };
    rows.set(id, row);
    const counts = new Map<string, number>();
    for (const item of evidence.items) if (item.page === i) counts.set(item.checkKey, (counts.get(item.checkKey) ?? 0) + 1);
    for (const [checkKey, n] of counts) {
      const words = RENDERED_WORDS[checkKey];
      if (words) row.problems.push({ checkKey, text: `${n} ${words[n === 1 ? 0 : 1]}`, severity: "WARN" });
    }
  });

  const notes: string[] = [];
  const asked = entries.length;
  const known = Math.max(obs.linksFound, obs.sitemap.urlCount);
  if (known > asked) notes.push(`Pulse read ${asked} pages. The site links to ${obs.linksFound} and its sitemap lists ${obs.sitemap.read ? obs.sitemap.urlCount : "none that could be read"}, so the rest were not looked at.`);
  if (obs.robotsBlocked) notes.push(`${obs.robotsBlocked} ${obs.robotsBlocked === 1 ? "page was" : "pages were"} left out because the site's robots.txt asks crawlers to stay away.`);
  if (obs.budgetExhausted) notes.push("Pulse ran out of time before it had read every page it picked.");
  if (evidence && evidence.pages.length < rows.size) notes.push(`Colours, layout and tap sizes were measured on ${evidence.pages.length === 1 ? "the first page" : `${evidence.pages.length} pages`} only. The keyboard was tried on the first page only.`);
  return { v: 1, rows: [...rows.values()].slice(0, MAX_ROWS), drawn: Boolean(obs.rendered), notes };
}

/**
 * Keep only what a finding stands behind: a check someone switched off, or one whose count was
 * below what is worth reporting, leaves no mark on a page or a picture either.
 */
export function keepReported(checks: { checkKey: string; status: string }[], evidence: ScanEvidence | null, pages: ScanPages | null): { evidence: ScanEvidence | null; pages: ScanPages | null } {
  const status = new Map(checks.map((c) => [c.checkKey, c.status]));
  const reported = (key: string) => status.get(key) === "FAIL" || status.get(key) === "WARN";
  return {
    evidence: evidence && { ...evidence, items: evidence.items.filter((i) => reported(i.checkKey)), totals: Object.fromEntries(Object.entries(evidence.totals).filter(([k]) => reported(k))) },
    pages: pages && {
      ...pages,
      rows: pages.rows.map((r) => ({
        ...r,
        problems: r.problems.filter((p) => reported(p.checkKey))
          .map((p) => (status.get(p.checkKey) === "FAIL" ? { ...p, severity: "FAIL" as const } : p))
          .sort((a, b) => Number(b.severity === "FAIL") - Number(a.severity === "FAIL")).slice(0, MAX_PROBLEMS),
      })),
    },
  };
}
