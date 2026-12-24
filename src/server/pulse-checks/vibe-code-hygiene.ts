import { escapeRegex } from "@/lib/escape-regex";
import { CATEGORIES } from "./categories";
import type { PulseScanCheckInput } from "@/types/pulse";
import type { ExtendedCheckContext } from "./_types";
import { headRequest, fetchWithTimeout } from "./_types";
import { detectSpaContext } from "@/server/pulse-lite/spa-detect";
import { evaluateBuilderChecks, probeBubbleDataApi, probeBubbleVersionTest } from "./builder-platforms";
import { fetchBundleText } from "./vibe-security";
import { fetchSnippet } from "./path-probe";
import { hardcodedCredentials } from "./page-code-evidence";
import { isSameSite, pageIdentity } from "./site-crawl";

const CATEGORY = CATEGORIES.VIBE_HYGIENE;

/** Detect the AI/no-code builder a prototype was made with, from host + HTML signatures. */
export function detectAiBuilder(hostname: string, htmlLower: string): string | null {
  const h = hostname.toLowerCase();
  // The whole host or one under it: "unwix.com" is not Wix.
  const names = (host: string) => new RegExp(`(?<![a-z0-9-])${escapeRegex(host)}(?![a-z0-9-]|\\.[a-z0-9])`).test(htmlLower);
  const sig: Array<[string, boolean]> = [
    ["Lovable", h.endsWith(".lovable.app") || h.endsWith(".lovable.dev") || h.endsWith(".lovableproject.com") || htmlLower.includes("lovable-tagger") || htmlLower.includes("gptengineer") || names("gpteng.co")],
    ["Bolt (StackBlitz)", h.endsWith(".bolt.new") || h.endsWith(".bolt.host") || h.includes("stackblitz")],
    ["v0 (Vercel)", h.endsWith(".v0.dev") || htmlLower.includes("built with v0") || htmlLower.includes("data-v0-")],
    ["Replit", h.endsWith(".repl.co") || h.endsWith(".replit.app") || h.endsWith(".replit.dev")],
    ["Framer", h.endsWith(".framer.app") || h.endsWith(".framer.website") || names("framerusercontent.com")],
    ["Webflow", h.endsWith(".webflow.io") || names("webflow.com") || htmlLower.includes("data-wf-")],
    ["Wix", h.endsWith(".wixsite.com") || names("static.wixstatic.com") || names("wix.com")],
    ["Bubble", h.endsWith(".bubbleapps.io") || names("bubble.io")],
    ["Softr", h.endsWith(".softr.app") || names("softr.io")],
    ["Carrd", h.endsWith(".carrd.co")],
    ["Glide", h.endsWith(".glide.page") || names("glideapps.com")],
    ["Squarespace", names("squarespace.com") || htmlLower.includes("static1.squarespace")],
  ];
  for (const [name, matched] of sig) if (matched) return name;
  return null;
}

/** One attribute's value from a start tag, read by its exact name: otto.de's `base64-href` and a
 *  `data-href` are not `href`. */
function tagAttribute(tag: string, name: string): string | null {
  for (const m of tag.replace(/^<[^\s/>]+/, "").matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    if (m[1].toLowerCase() === name) return (m[2] ?? m[3] ?? m[4] ?? "").replace(/&amp;|&#38;|&#x26;/gi, "&").trim();
  }
  return null;
}

/**
 * The same-site pages a visitor can click through to: `<a href>` only, resolved as a browser does,
 * against `<base href>` or the page's own address. A `<link>` (a preload on a CDN, a search
 * description file) is not something anyone clicks, and nor is markup inside a comment or script.
 */
export function clickableSameSiteLinks(html: string, pageUrl: string): string[] {
  const markup = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|template|textarea)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const startTags = (name: string) =>
    markup.match(new RegExp(`<${name}(?=[\\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>`, "gi")) ?? [];
  let base = pageUrl;
  const declared = startTags("base").map((t) => tagAttribute(t, "href")).find((h) => h !== null);
  if (declared) {
    try { base = new URL(declared, pageUrl).href; } catch { /* unusable base: browsers ignore it too */ }
  }
  const found = new Map<string, string>();
  for (const tag of startTags("a")) {
    const href = tagAttribute(tag, "href");
    // An empty or fragment link stays on this page; `{{ url }}` was never filled in.
    if (!href || href.startsWith("#") || /\{\{|\$\{/.test(href)) continue;
    try {
      const url = new URL(href, base);
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      if (!isSameSite(url.href, pageUrl)) continue;
      // Cloudflare swaps an email address for this path and decodes it in the browser.
      if (url.pathname.startsWith("/cdn-cgi/")) continue;
      url.hash = "";
      const id = pageIdentity(url.href);
      if (id !== pageIdentity(pageUrl) && !found.has(id)) found.set(id, url.href);
    } catch { /* malformed */ }
  }
  return [...found.values()];
}

const PROTOTYPE_HOSTS = ["Lovable", "Bolt (StackBlitz)", "v0 (Vercel)", "Replit", "Bubble", "Softr", "Glide"];

/** The page split by who reads it: what a visitor sees, what the browser runs or loads, and
 *  what only a developer reading the source sees. */
interface PageParts {
  /** Text a visitor reads, tags and attributes removed. Code samples are left out. */
  visible: string;
  /** Inline script bodies that are code, not data (JSON-LD, JSON, framework page data). */
  scripts: string;
  /** Script and stylesheet addresses. */
  assets: string;
  /** Tags other than links, plus inline styles: where a loaded image's address appears. */
  loadedAssets: string;
  /** HTML comments, and comments inside inline scripts and styles. */
  codeComments: string;
  mailtos: string[];
}

function pageParts(html: string): PageParts {
  const comments: string[] = [];
  const scripts: string[] = [];
  const styles: string[] = [];
  const assets: string[] = [];
  const rest = html
    .replace(/<!--[\s\S]*?-->/g, (c) => {
      comments.push(c);
      return " ";
    })
    .replace(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi, (_, attrs: string, body: string) => {
      const src = /\bsrc\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1];
      if (src) assets.push(src);
      if (!/\btype\s*=\s*["']?(?:application\/(?:ld\+)?json|importmap|speculationrules|text\/(?:template|html|x-))/i.test(attrs) && !/^\s*(?:\(?self\.__next_f|self\.__next_f)/.test(body)) {
        scripts.push(body);
      }
      return " ";
    })
    .replace(/<style\b[^>]*>([\s\S]*?)<\/style\b[^>]*>/gi, (_, body: string) => {
      styles.push(body);
      return " ";
    });
  for (const code of [...scripts, ...styles]) {
    comments.push(...(code.match(/\/\*[\s\S]*?\*\/|(?<![:"'\w/])\/\/[^\n]*/g) ?? []));
  }
  const tags = rest.match(/<[a-z][^>]*>/gi) ?? [];
  for (const t of tags) {
    if (/^<link\b/i.test(t)) assets.push(/\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(t)?.[1] ?? "");
  }
  return {
    visible: rest
      .replace(/<(pre|code|textarea|noscript|template|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&(?:quot|ldquo|rdquo);/g, '"')
      .replace(/\s+/g, " "),
    scripts: scripts.join("\n"),
    assets: assets.join("\n"),
    loadedAssets: [...tags.filter((t) => /^<(?:img|source|picture|video|image|use|object|embed|iframe|link)\b/i.test(t) || /\bstyle\s*=|\bdata-(?:src|bg)/i.test(t)), ...styles].join("\n"),
    codeComments: comments.join("\n"),
    mailtos: tags.map((t) => /\bhref\s*=\s*["']?mailto:([^"'\s>?]+)/i.exec(t)?.[1] ?? "").filter(Boolean),
  };
}

const PLACEHOLDER_HOSTS = "(?:picsum\\.photos|placehold\\.co|via\\.placeholder\\.com|placeholder\\.com|placeimg\\.com|dummyimage\\.com|lorempixel\\.com|placekitten\\.com)";
const PLACEHOLDER_IMAGE = new RegExp(`(?:https?:)?//(?:[\\w-]+\\.)*${PLACEHOLDER_HOSTS}/[^"'\\s)]*`, "i");
/** In a script, only an address with a picture size in it: that is an image being asked for. */
const PLACEHOLDER_IMAGE_SIZED = new RegExp(`(?:https?:)?//(?:[\\w-]+\\.)*${PLACEHOLDER_HOSTS}/(?:(?:id|seed|g|c)/[\\w-]+/)?\\d{2,4}[^"'\\s)\\\\]*`, "i");

const DEBUG_SIGNALS: [name: string, re: RegExp, where: "scripts" | "assets" | "codeComments" | "visible"][] = [
  ["`debug: true` in an inline script", /["']?\bdebug["']?\s*:\s*true\b/i, "scripts"],
  ["`__DEBUG__` switched on in an inline script", /\b__debug__\s*[:=]\s*(?:true|1)\b/i, "scripts"],
  ["`NODE_ENV` set to development", /\bnode_env["']?\s*[:=]\s*["']?development\b/i, "scripts"],
  ["a hot-reload client in an inline script", /\[vite\]|webpack ?hmr|webpackHotUpdate|\/@react-refresh/i, "scripts"],
  ["a development server's own script", /\/@vite\/client|\/@react-refresh|\/_next\/static\/(?:development\/|chunks\/[^\s]*hmr-client)|webpack-dev-server|livereload\.js/i, "assets"],
  ["`debug=true` in the address of a loaded script", /[?&]debug=(?:true|1)\b/i, "assets"],
  ["Django's debug page, which says DEBUG = True", /you(?:'|’|&#x27;|&#39;)re seeing this error because you have DEBUG = True/i, "visible"],
];

export async function runVibeCodeHygieneChecks(
  ctx: ExtendedCheckContext,
): Promise<PulseScanCheckInput[]> {
  const { htmlLower, httpsUrl, hostname, pageResult } = ctx;
  const checks: PulseScanCheckInput[] = [];

  // 0. Builder origin — detect Lovable / Bolt / v0 / Replit etc. Informational, but a
  // raw builder-preview host (vs a custom domain) signals a prototype not yet hardened.
  // The served HTML: rendered copy can name a builder the site merely talks about.
  const builder = detectAiBuilder(hostname, pageResult.html.toLowerCase());
  const onBuilderHost = builder !== null && PROTOTYPE_HOSTS.includes(builder) &&
    (hostname.toLowerCase().includes(builder.split(" ")[0].toLowerCase()) ||
     /\.(lovable\.app|lovable\.dev|lovableproject\.com|bolt\.new|bolt\.host|v0\.dev|repl\.co|replit\.(app|dev)|bubbleapps\.io|softr\.app|glide\.page)$/i.test(hostname));
  checks.push({
    category: CATEGORY,
    checkKey: "vibe_ai_builder",
    label: "Builder / platform origin",
    status: onBuilderHost ? "WARN" : "PASS",
    detail: builder
      ? onBuilderHost
        ? `Built with ${builder} and still served from its preview host — this is a prototype. Production needs a custom domain, real infra, and the hardening checks below.`
        : `Built with ${builder} (deployed to a custom domain).`
      : "No AI/no-code builder fingerprint detected — looks like a custom-coded product.",
    evidence: builder ?? undefined,
  });

  // 0b. Client-rendered SPA — the initial HTML is an empty shell; content only appears after JS
  // runs. This is why static SEO/content checks are skipped for these sites (see spa-detect.ts).
  const { isSpa } = detectSpaContext({
    builder,
    html: pageResult.html,
    contentType: pageResult.headers["content-type"] ?? "",
  });
  checks.push({
    category: CATEGORY,
    checkKey: "spa_client_rendered",
    label: "Content is server-rendered (not a JS-only shell)",
    status: isSpa ? "WARN" : "PASS",
    // Says what is true about the PAGE, and nothing about what this scan managed to do with it.
    // It used to promise the SEO checks were "marked not-applicable", which was wrong twice over:
    // they are INCONCLUSIVE (applicable, unestablished), and on a scan that renders the page they
    // are neither — they are measured. `spa_content_rendered_for_scan` reports that outcome, and
    // this check must not contradict it.
    detail: isSpa
      ? "This is a client-rendered SPA — the initial HTML is an empty shell and content only appears once JavaScript runs. Search crawlers and AI answer engines differ in how reliably they execute that JavaScript, so content that is not in the source risks being missed. Server-render it and harden for production — see Starters → Ship It."
      : "The initial HTML contains real server-rendered content.",
  });

  const parts = pageParts(ctx.contentHtml ?? pageResult.html);

  // 1. Placeholder / filler content
  // The filler paragraph itself, not a page that names it.
  const hasLoremIpsum = /lorem ipsum dolor/i.test(parts.visible);
  const mentionsLorem = !hasLoremIpsum && /lorem ipsum/i.test(parts.visible);
  // A sample address counts where a visitor would use it: written on the page or behind a
  // mailto: link. In a field's grey hint (`placeholder="example@example.com"`), a code sample
  // or "e.g. test@test.com" it is doing its job.
  const SAMPLE_EMAIL = /(?<![\w.+-])(?:example@example\.com|admin@example\.com|test@test\.com|user@user\.com|demo@demo\.com)(?![\w-]|\.\w)/gi;
  const hasExampleEmail =
    parts.mailtos.some((m) => new RegExp(SAMPLE_EMAIL.source, "i").test(m)) ||
    [...parts.visible.matchAll(SAMPLE_EMAIL)].some(
      (m) => !/(?:e\.?g\.?,?|for example,?|for instance,?|such as|like|example:?|format:?)[\s("'“‘]*$/i.test(parts.visible.slice(Math.max(0, m.index! - 24), m.index!)),
    );
  // Capitals in visible text: "todo:" is ordinary Spanish and Portuguese ("everything:"), and a
  // to-do product writes "Todo:" on purpose. "hack:" is not used, because "Growth hack:" is prose.
  const hasVisibleTodo = /\b(?:TODO|FIXME)\s?:/.test(parts.visible);
  // A TODO in a script, style or HTML comment is a developer note, not filler a visitor sees
  // (www.baidu.com ships `// TODO:` inside window.__initData__). Real, but a WARN about source
  // hygiene. Only COMMENTS are read: `{ todo: "To do" }` in page data is a label.
  const hasSourceTodo = /\b(?:todo|fixme)\s?:/i.test(parts.codeComments);
  const hasPlaceholderContent = hasLoremIpsum || hasExampleEmail || hasVisibleTodo;

  checks.push({
    category: CATEGORY,
    checkKey: "vibe_placeholder_content",
    label: "No placeholder / filler content in production",
    status: hasPlaceholderContent ? "FAIL" : mentionsLorem || hasSourceTodo ? "WARN" : "PASS",
    detail: hasPlaceholderContent
      ? `Placeholder content detected: ${[
          hasLoremIpsum && "lorem ipsum text",
          hasExampleEmail && "example email address",
          hasVisibleTodo && "TODO/FIXME marker",
        ]
          .filter(Boolean)
          .join(", ")}. Visitors can see it, so it looks like unfinished work.`
      : mentionsLorem
        ? "The page text contains the words \"lorem ipsum\". If that is leftover filler, replace it. If the page is talking about filler text, there is nothing to do."
        : hasSourceTodo
          ? "A TODO/FIXME developer comment was left in the page source (inline script, style or HTML comment). Visitors do not see it, but it is unfinished work shipped to production."
          : "No placeholder text, lorem ipsum, or TODO/FIXME markers detected.",
  });

  // 2. Placeholder image services: an image the page actually loads. An article or a link that
  // names one of these services is not using it.
  const placeholderImage = PLACEHOLDER_IMAGE.exec(parts.loadedAssets)?.[0] ?? PLACEHOLDER_IMAGE_SIZED.exec(parts.scripts)?.[0];

  checks.push({
    category: CATEGORY,
    checkKey: "vibe_placeholder_images",
    label: "No placeholder / stock filler images",
    status: placeholderImage ? "FAIL" : "PASS",
    detail: placeholderImage
      ? "The page loads images from a placeholder service (Lorem Picsum, placehold.co or similar). Replace them with your own pictures before launch."
      : "No placeholder image services detected.",
    evidence: placeholderImage?.slice(0, 120),
  });

  // 3. Debug / development mode signals. Read from code and from what a development server adds,
  // never from prose: an article that says "hot module replacement" is not running it.
  const debugSignal = DEBUG_SIGNALS.find(([, re, where]) => re.test(parts[where]))?.[0];
  const developmentNotice = /\b(?:this (?:site|app|page|website) is|running|currently) in development mode\b/i.test(parts.visible);

  checks.push({
    category: CATEGORY,
    checkKey: "vibe_debug_mode",
    label: "No debug or development mode signals",
    status: debugSignal ? "FAIL" : developmentNotice ? "WARN" : "PASS",
    detail: debugSignal
      ? `The page shows a sign that debug or development mode is on: ${debugSignal}. That can show visitors internal details and usually runs slower. Deploy a production build with debugging off.`
      : developmentNotice
        ? "The page text says it is in development mode. Check whether that is a live setting or part of what the page describes."
        : "No debug or development mode markers detected.",
    evidence: debugSignal,
  });

  // 4. Framework default page title
  const titleMatch = htmlLower.match(/<title[^>]*>([^<]*)<\/title>/);
  const pageTitle = titleMatch?.[1]?.trim() ?? "";
  const isDefaultTitle =
    pageTitle === "vite + react" ||
    pageTitle === "vite + react + ts" ||
    pageTitle === "create next app" ||
    pageTitle === "react app" ||
    pageTitle === "next.js app" ||
    pageTitle === "my app" ||
    pageTitle === "untitled" ||
    pageTitle === "" ||
    pageTitle === "app" ||
    pageTitle.startsWith("localhost");

  checks.push({
    category: CATEGORY,
    checkKey: "vibe_default_title",
    label: "Meaningful page title (not a framework default)",
    // A non-HTML response (countries.trevorblades.com/graphql answers 204 with no body) has no
    // title to judge — calling that a "framework scaffold default" was false.
    status: !/text\/html|application\/xhtml/.test(pageResult.headers["content-type"] ?? "") && !/<!doctype html|<html[\s>]/.test(htmlLower)
      ? "NOT_APPLICABLE"
      : isDefaultTitle ? "WARN" : "PASS",
    detail: !/text\/html|application\/xhtml/.test(pageResult.headers["content-type"] ?? "") && !/<!doctype html|<html[\s>]/.test(htmlLower)
      ? "The response is not an HTML page, so there is no page title to assess."
      : isDefaultTitle
        ? pageTitle === ""
          ? "The page has no <title> (or an empty one). Every page needs a meaningful, branded title for SEO and user trust."
          : `Page title is "${pageTitle}" — a framework scaffold default. Every page needs a meaningful, branded title for SEO and user trust.`
        : `Page title is set: "${pageTitle.slice(0, 60)}${pageTitle.length > 60 ? "…" : ""}".`,
  });

  // 5. AI-generated comment markers in source. Comments only: a page selling code generation can
  // say "generated by AI" in its copy.
  const aiMarker = /\bgenerated by (?:claude|chatgpt|ai|copilot|gemini|cursor)\b|\bai-generated\b/i.test(parts.codeComments);
  const humanMarker = /<!--\s*(?:todo|fixme)\b|\/\/\s*todo: (?:implement|add error)|\/\/\s*hack:/i.test(parts.codeComments);

  checks.push({
    category: CATEGORY,
    checkKey: "vibe_ai_comment_markers",
    label: "No AI-generated comment markers in page source",
    status: aiMarker || humanMarker ? "WARN" : "PASS",
    detail: aiMarker
      ? "A comment in the page source says the code was generated by an AI tool. Anyone who views the source can read it. Remove it from the production build."
      : humanMarker
        ? "A TODO, FIXME or HACK note is left in a comment in the page source. Anyone who views the source can read it. Remove it from the production build."
        : "No AI-generated or unresolved TODO comment markers detected in page source.",
  });

  // 6. Hardcoded test credentials visible in HTML
  // A credential is a pre-filled password field or a stated username/password pair. A
  // password field anywhere plus "123456" anywhere (a phone number, an ID, a hash) is not.
  const creds = hardcodedCredentials(pageResult.html);
  checks.push({
    category: CATEGORY,
    checkKey: "vibe_hardcoded_creds_html",
    label: "No hardcoded test credentials in page HTML",
    ...(creds.prefilledPassword
      ? { status: "FAIL" as const, detail: `A password field in the page HTML is pre-filled (${creds.prefilledPassword}). Anyone who views the page source can read it; remove the value before launch.`, evidence: creds.prefilledPassword }
      : creds.statedPair
        ? { status: "WARN" as const, detail: `The page shows a sign-in username and password ("${creds.statedPair}"). If this is a public demo account that is deliberate; otherwise remove it and change the password.`, evidence: creds.statedPair }
        : { status: "PASS" as const, detail: "No pre-filled password field and no username and password shown in the page HTML." }),
  });

  // 7. Custom 404 page (HEAD a non-existent path)
  let custom404Status: PulseScanCheckInput["status"] = "PASS";
  let custom404Detail = "Custom 404 handling confirmed.";
  try {
    // Drop the query and fragment but keep the scanned path: string-appending to
    // https://www.gov.uk/?utm_source=x#top put the probe inside the fragment, so the homepage was
    // fetched and its 200 reported as a missing 404. The path is kept so an app mounted at
    // /app/ is probed under /app/, where its own catch-all lives.
    const probeBase = new URL(httpsUrl);
    probeBase.search = "";
    probeBase.hash = "";
    const notFoundStatus = await headRequest(`${probeBase.href.replace(/\/+$/, "")}/pulse-check-nonexistent-path-404`);
    if (notFoundStatus === 200) {
      custom404Status = "WARN";
      custom404Detail =
        "A made-up path returns 200 OK instead of 404 (a soft 404). Search engines can index broken URLs as real pages, and the server gives no signal that the page does not exist.";
    } else if (notFoundStatus === 0) {
      custom404Status = "INCONCLUSIVE";
      custom404Detail = "Could not verify 404 handling — the request failed or timed out.";
    } else if (notFoundStatus === 404 || notFoundStatus === 410) {
      custom404Detail = `Returns ${notFoundStatus} for unknown paths — 404 handling is in place.`;
    } else if ([401, 403, 405, 406, 429].includes(notFoundStatus) || notFoundStatus >= 500) {
      // A refusal (auth wall, WAF / bot protection, HEAD not allowed, rate limit) or a server error
      // does not say how the site treats a missing page — the same answer would come back for a
      // real one. Not evidence either way.
      custom404Status = "INCONCLUSIVE";
      custom404Detail = `The probe for a made-up path was answered ${notFoundStatus}, which is a refusal or server error rather than a not-found answer, so 404 handling could not be verified.`;
    } else {
      custom404Detail = `Returns ${notFoundStatus} (not 200) for unknown paths, so missing pages are not served as real ones.`;
    }
  } catch {
    custom404Status = "INCONCLUSIVE";
    custom404Detail = "Could not verify 404 handling.";
  }

  checks.push({
    category: CATEGORY,
    checkKey: "vibe_no_custom_404",
    label: "Custom 404 page for missing routes",
    status: custom404Status,
    detail: custom404Detail,
  });

  // 8. Images without alt text (basic accessibility signal)
  const imgTagMatches = htmlLower.match(/<img[^>]*>/g) ?? [];
  // alt="" is the correct WCAG markup for a decorative image (technique H67), not a missing alt —
  // stripe.com marks 25 aria-hidden background images that way. Only an <img> with no alt
  // attribute at all is missing one. `\s` before alt keeps data-alt= from counting.
  const emptyAltCount = imgTagMatches.filter((tag) => !/\salt\s*=/.test(tag)).length;
  const decorativeCount = imgTagMatches.filter((tag) => /\salt\s*=\s*(""|'')/.test(tag)).length;
  const totalImgs = imgTagMatches.length;
  const hasEmptyAlts = totalImgs > 2 && emptyAltCount / totalImgs > 0.6;

  checks.push({
    category: CATEGORY,
    checkKey: "vibe_empty_alt_images",
    label: "Images have descriptive alt text",
    status: hasEmptyAlts ? "WARN" : "PASS",
    detail: hasEmptyAlts
      ? `${emptyAltCount} of ${totalImgs} images have no alt attribute — screen readers fall back to the file name, which fails WCAG 2.1 (1.1.1) and harms SEO.`
      : totalImgs === 0
        ? "No images detected on the page."
        : `${totalImgs - emptyAltCount} of ${totalImgs} images have an alt attribute${decorativeCount > 0 ? ` (${decorativeCount} marked decorative with alt="")` : ""}.`,
  });

  // 9. Broken internal links (F4) — sample same-site links from the homepage and HEAD-check them.
  try {
    const sample = clickableSameSiteLinks(pageResult.html, pageResult.finalUrl || httpsUrl).slice(0, 12);
    if (sample.length > 0) {
      const statuses = await Promise.all(sample.map((u) => headRequest(u)));
      // Only a definitive answer counts as broken: 404/410 or a server error. A failed or timed-out
      // request (0), a bot-protection refusal (406 — hydrogen.shop gives Pulse's HEAD one) or a 503
      // challenge says nothing about the link. Those are reported as unverified, never as dead
      // (webflow.com was told 12/12 links were broken; all 12 return 200).
      const isBroken = (s: number) => s === 404 || s === 410 || (s >= 500 && s !== 503);
      const broken = sample.filter((_, i) => isBroken(statuses[i]));
      const unverified = sample.filter((_, i) => {
        const s = statuses[i];
        return !isBroken(s) && (s === 0 || (s >= 400 && ![401, 403, 405, 429].includes(s)));
      });
      checks.push({
        category: CATEGORY,
        checkKey: "vibe_broken_links",
        label: "Internal links resolve (no broken links)",
        status: broken.length > 0 ? (broken.length > 2 ? "FAIL" : "WARN") : unverified.length > 0 || ctx.catchAll200 ? "INCONCLUSIVE" : "PASS",
        detail: broken.length > 0
          ? `${broken.length} of ${sample.length} sampled internal links are broken (404/410/5xx), so people who follow them reach an error page.${unverified.length > 0 ? ` ${unverified.length} more could not be verified (blocked or timed out).` : ""}`
          : unverified.length > 0
            ? `No sampled link was confirmed broken, but ${unverified.length} of ${sample.length} could not be verified (the request failed, timed out or was refused by bot protection).`
            : ctx.catchAll200
              ? `No sampled link was broken by its status, but this site answers every address with a 200 page, so a dead link cannot be told apart that way.`
              : `All ${sample.length} sampled internal links resolve.`,
        evidence: broken.length > 0 ? broken.slice(0, 5).join(", ") : unverified.length > 0 ? unverified.slice(0, 5).join(", ") : undefined,
      });
    }
  } catch { /* best-effort — never break the category */ }

  // ── Platform-specific checks (builder-platforms.ts) ─────────────────────────
  // Until July 2026 the `builder` detected above was used for one informational
  // check and nothing else, so a Lovable app and a hand-written repo were judged
  // identically. Returns [] when no builder was detected, so this is a no-op for
  // every hand-coded project. Best-effort: it must never break the category.
  //
  // Note it needs the JS bundle, not just the HTML — a prompt-built app is a
  // client-rendered SPA whose real content (provider calls, admin flags, source-map
  // refs) is in the bundle. fetchBundleText is the same helper vibe-security uses,
  // so the fetch is bounded by the same limits.
  if (builder) {
    try {
      const bundle = pageResult.html + "\n" + (await fetchBundleText(pageResult.html, httpsUrl));
      checks.push(...evaluateBuilderChecks({ builder, hostname, html: pageResult.html, bundle }));
    } catch { /* best-effort — a bundle fetch failure must not lose the checks above */ }

    // Bubble needs a live read to prove its central risk (privacy rules are empty
    // by default), the same way vibe-security proves Supabase RLS. Read-only, one
    // row per type, stops at the first exposure. Both probes are independent so a
    // failure in one cannot lose the other.
    if (builder === "Bubble") {
      let origin = "";
      try { origin = new URL(httpsUrl).origin; } catch { /* unusable URL — skip */ }
      if (origin) {
        const [dataApi, versionTest] = await Promise.allSettled([
          probeBubbleDataApi({ builder, origin }, {
            fetchJson: async (url) => {
              const res = await fetchWithTimeout(url, { headers: { "User-Agent": "Gitwork-Pulse/1.0" } });
              return { status: res.status, body: await res.json().catch(() => null) };
            },
          }),
          probeBubbleVersionTest({ builder, origin }, { fetchPage: (url) => fetchSnippet(url) }),
        ]);
        if (dataApi.status === "fulfilled") checks.push(...dataApi.value);
        if (versionTest.status === "fulfilled") checks.push(...versionTest.value);
      }
    }
  }

  return checks;
}
