import type { PulseScanCheckInput } from "@/types/pulse";
import { relevanceRuleFor } from "@/server/pulse-checks/check-relevance";

// ── SPA / vibe-code preview detection ────────────────────────────────────────────
// Lovable / Bolt / Replit (and other client-rendered builders) serve a near-empty HTML
// shell — the content is rendered by JS in the browser. Pulse fetches raw HTML (no JS), so
// SEO/content/meta/heading checks parse an empty shell and falsely FAIL, tanking the score.
// This module detects that situation so those checks can be reclassified to INCONCLUSIVE.
//
// ⚠️ INCONCLUSIVE, not SKIPPED, and the difference is the whole point. SKIPPED means "this
// control does not apply" — it leaves the denominator, and coverage still reads 100%. But SEO
// absolutely applies to a Lovable marketing page; Pulse simply could not measure it without
// running JS. INCONCLUSIVE says exactly that: excluded from the score (so it cannot invent a
// failure) *and* counted against completeness (so the scan admits what it did not see). Using
// SKIPPED here would be the §35 disease — "we could not look" reported as "there is nothing
// there", and a 96%-coverage claim on a page whose content was never read.
//
// Pure + dependency-free (only a type import) so it's cheap to unit-test and has no import
// cycle with the check modules. `builder` is passed in by the caller (from detectAiBuilder).

// Builders whose output is client-rendered (empty static shell) — always treat as SPA even
// if the shell heuristic is borderline. SSR/site builders (Framer/Webflow/Wix/Squarespace)
// are deliberately excluded: their HTML has real content, so their SEO checks are valid.
const CLIENT_RENDERED_BUILDERS = new Set([
  "Lovable",
  "Bolt (StackBlitz)",
  "v0 (Vercel)",
  "Replit",
  "Bubble",
  "Softr",
  "Glide",
]);

/** Checks that parse the page's HTML body/head and therefore fail falsely on an empty SPA
 * shell.
 *
 * HTTP-FETCHED checks (`ssl_valid`, `robots_txt`, `sitemap_xml`) are deliberately excluded:
 * they never read the body, so their failures are real on a shell and the SSL hard cap must
 * still fire.
 *
 * ⚠️ `privacy_policy` / `terms_of_service` are NOT in either group, and the reason is worth
 * stating because the comment here used to name them alongside the fetched checks — which was
 * simply false. They are PARSED, not fetched: a regex over the markup. On an unrendered shell
 * their old FAIL was manufactured from HTML nobody read, and in the same gitwork.co.uk scan
 * `canonical_url`/`h1_present`/`image_alt_coverage` were correctly INCONCLUSIVE while
 * `privacy_policy` was a launch-blocking FAIL for a policy the rendered footer links.
 *
 * They are still not listed here, because adding them would be the WRONG repair. These two are
 * `release-decision.ts` blocking keys, so a blanket adverse→INCONCLUSIVE rewrite would also
 * downgrade a FAIL that Pulse had genuinely established — a false negative on a legal gate.
 * Instead `resolveLegalDocumentChecks` (pulse-scan.ts) resolves the shell case AT THE CHECK,
 * by reading the adopted rendered DOM and, when the links were never legible, fetching the
 * conventional policy paths and content-verifying what comes back. It emits INCONCLUSIVE itself
 * when the answer is genuinely unobtainable (a catch-all host, a JS-rendered policy route) and
 * FAIL only on evidence. Do not add these keys here without removing that. */
export const HTML_RENDER_DEPENDENT_CHECK_KEYS = new Set<string>([
  // core SEO/content (pulse-scan.ts runUrlChecks)
  "meta_title",
  "meta_description",
  "og_tags",
  "canonical_url",
  "h1_present",
  "og_image",
  "twitter_card",
  "structured_data",
  "has_word_count",
  "has_heading_hierarchy",
  "internal_links_present",
  "no_broken_inline_scripts",
  // AI answer-engine optimisation (ai-aeo.ts)
  "aeo_content_server_rendered",
  "aeo_semantic_html",
  "aeo_structured_data_valid",
  "aeo_content_feed",
  // extended schema / head parsers (seo-extended.ts)
  "faqpage_schema",
  "product_schema",
  "organization_schema",
  "article_schema",
  "review_schema",
  "breadcrumb_schema",
  "local_business_schema",
  "pagination_rel_links",
  "canonical_self_referencing",
  "google_business_profile",
  "bing_webmaster_verified",
  "internal_link_depth",
]);

/**
 * Checks whose *non-adverse* result is manufactured from the ABSENCE of body content, and which
 * are therefore vacuously satisfied by an empty shell. `image_alt_coverage` reports PASS ("no
 * images detected") on a page that has no images — true of a text-only page, and a lie about a
 * shell whose images had not rendered yet. These are reclassified too, which is the one case
 * where a non-failing status must be rewritten.
 */
export const VACUOUS_ON_EMPTY_SHELL_KEYS = new Set<string>(["image_alt_coverage", "social_image_alt_coverage"]);

const SPA_SKIP_PREFIX =
  "Not assessable — client-rendered SPA/preview (content is JS-rendered, not in the static HTML).";

/** Visible-text word count of the static HTML, ignoring script/style and tags. */
export function staticTextWordCount(html: string): number {
  const stripped = html
    .replace(/<script[\s\S]*?<\/script\b[^>]*>/gi, " ")
    .replace(/<style[\s\S]*?<\/style\b[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;/gi, " ");
  return stripped.split(/\s+/).filter((w) => w.length > 1).length;
}

/** True when the static HTML is an app shell with almost no server-rendered text. */
export function isEmptyShell(html: string): boolean {
  const head = html.trimStart().slice(0, 4000).toLowerCase();
  const hasShellMarker =
    head.includes('id="root"') ||
    head.includes('id="__next"') ||
    head.includes('id="app"') ||
    head.includes("__next_data__");
  // A content-rich SSR page (Next/Nuxt) also has these markers, so require low text too.
  if (staticTextWordCount(html) >= 100) return false;
  return hasShellMarker || hasEmptyMountPoint(html);
}

/**
 * A mount point past the first 4000 characters, with next to nothing after it. excalidraw.com,
 * app.uniswap.org and hoppscotch.io carry enough in <head> to push `<div id="root">` well past
 * the window above, so their empty shells were judged as if they were the pages. The emptiness
 * test keeps a short server-rendered page with the same marker (a sign-in form) out of it.
 */
function hasEmptyMountPoint(html: string): boolean {
  const markup = html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const mount = /<[a-z][\w-]*\b[^>]*\sid\s*=\s*["']?(?:root|app|__next|__nuxt)(?=["'\s>])[^>]*>/i.exec(markup);
  if (!mount) return false;
  const after = markup.slice(mount.index + mount[0].length);
  return staticTextWordCount(after) < 15 && !/<(?:h1|h2|input|form|p)\b/i.test(after);
}

/**
 * Decide whether a page is a client-rendered SPA / vibe-code preview whose static HTML can't
 * be assessed for SEO/content. `builder` comes from detectAiBuilder (host + HTML fingerprint).
 */
export function detectSpaContext(input: {
  builder: string | null;
  html: string;
  contentType?: string;
}): { isSpa: boolean } {
  const clientRendered = input.builder !== null && CLIENT_RENDERED_BUILDERS.has(input.builder);
  return { isSpa: clientRendered || isEmptyShell(input.html) };
}

/**
 * Reclassify checks whose verdict came from parsing a body that was never rendered → INCONCLUSIVE,
 * with an explanatory detail prefix. Two families:
 *  - HTML_RENDER_DEPENDENT_CHECK_KEYS, but only where they FAILed/WARNed. A PASS there was earned
 *    from something really present in the shell (a `<title>`, an og: tag), so it stands.
 *  - VACUOUS_ON_EMPTY_SHELL_KEYS in *any* non-adverse state, because there the pass IS the absence.
 *
 * Anything else is left untouched — notably `ssl_valid`, `robots_txt` and `sitemap_xml`, which are
 * fetched rather than parsed and whose failures are real on a shell.
 *
 * ⚠️ `privacy_policy`/`terms_of_service` are also left untouched, but they are NOT in that group:
 * they are parsed, not fetched. They handle the shell case themselves — see the note on
 * HTML_RENDER_DEPENDENT_CHECK_KEYS above — because a blanket downgrade of a launch-blocking legal
 * check would turn an established failure into an excuse.
 */
/** Parsed from the page, but they establish an answer on a shell by other means (policy-path probes). */
// `spa_client_rendered` is the check that ESTABLISHES the page is a shell — rewriting it to
// "Not assessable" made it contradict its own finding (gitwork.co.uk, public scan).
const SHELL_SELF_HANDLED = new Set(["privacy_policy", "terms_of_service", "spa_client_rendered"]);

export function reclassifySpaChecks(checks: PulseScanCheckInput[]): PulseScanCheckInput[] {
  return checks.map((c) => {
    const adverse = c.status === "FAIL" || c.status === "WARN";
    // The hand list missed whole families — on a 2.6KB shell gitwork.co.uk was told it had
    // no cookie consent, no GDPR notice and no DPO contact, none of which Pulse had read.
    // Every check the relevance data classes as reading PAGE CONTENT now counts, except the
    // two legal checks that handle a shell themselves (see the note above).
    const parseDependent = adverse && (
      HTML_RENDER_DEPENDENT_CHECK_KEYS.has(c.checkKey)
      || (relevanceRuleFor(c.checkKey)?.surface === "WEB_PAGE" && !SHELL_SELF_HANDLED.has(c.checkKey))
    );
    // Only PASS/NOT_APPLICABLE — a check already marked SKIPPED by a platform or jurisdiction
    // filter must stay out of the denominator; re-admitting it would overstate what was assessed.
    const vacuous =
      (c.status === "PASS" || c.status === "NOT_APPLICABLE") &&
      VACUOUS_ON_EMPTY_SHELL_KEYS.has(c.checkKey);
    if (parseDependent || vacuous) {
      return {
        ...c,
        status: "INCONCLUSIVE" as const,
        detail: c.detail ? `${SPA_SKIP_PREFIX} ${c.detail}` : SPA_SKIP_PREFIX,
      };
    }
    return c;
  });
}
