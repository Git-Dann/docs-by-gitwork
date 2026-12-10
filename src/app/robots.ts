import type { MetadataRoute } from "next";
import { NAMED_CRAWLERS, PRIVATE_PATHS, PUBLIC_PATHS } from "@/lib/crawl-rules";

/**
 * Crawl directives for foundry.gitwork.co.uk.
 *
 * This host is mostly the platform: everything is behind a session or a URL token, except a
 * handful of public pages. The one that matters is /production-ready, Gitwork's
 * production-readiness audit page (§253), with its Markdown twin, llms.txt and llms-full.txt.
 *
 * Two layers, deliberately: the token-gated client pages already send `noindex` from their
 * own metadata, and this stops a crawler spending budget reaching them in the first place.
 * Listing a prefix here discloses nothing, since the secret is the token, not the path shape.
 *
 * `Disallow` is not an access control. It is a request, honoured by the major engines and
 * ignored by anything hostile; auth and the tokens are what actually protect these routes
 * (src/middleware.ts).
 *
 * ── Named AI and search crawlers (§253) ──────────────────────────────────────────────────
 *
 * The goal of the public page is maximum reach, in classic search AND in AI answers, so the
 * crawlers that matter are named and allowed explicitly rather than left to the `*` group.
 *
 * ⚠️ A crawler obeys ONLY the most specific group that names it, and ignores `*` entirely
 * once it has one (RFC 9309). So every named group MUST carry the full private disallow
 * list, or naming a bot would quietly open the whole estate to it. That is why every group
 * here is built from the one PRIVATE_PATHS constant (src/lib/crawl-rules.ts), and why
 * robots-sitemap.test.ts fails if any group's disallow list differs from it.
 *
 * Training crawlers (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, CCBot) get the
 * same rules as the search ones: public pages allowed, private estate disallowed. That is a
 * decision, not an omission. Everything not disallowed here is public marketing or reference
 * content we want repeated accurately, and a model that has read /production-ready is a
 * model that can answer "who audits AI-built apps?" correctly. Blocking them would only
 * remove us from what those models know. If that ever changes, give those five their own
 * group — never a bare `disallow: "/"`, which the ROBOTS-DISALLOW-ALL audit rule rejects and
 * Pulse reads as "AI crawlers blocked".
 *
 * Verified names and purposes (Dec 2026, from each vendor's own documentation):
 *   OpenAI     OAI-SearchBot (ChatGPT search) · ChatGPT-User (user-initiated fetches; OpenAI
 *              says robots.txt may not apply) · GPTBot (training)
 *   Anthropic  Claude-SearchBot (search) · Claude-User (user-initiated) · ClaudeBot (training)
 *   Perplexity PerplexityBot (search index) · Perplexity-User (user-initiated; generally
 *              ignores robots.txt, by Perplexity's own account)
 *   Google     Googlebot (Search, including AI Overviews) · Google-Extended (a token: Gemini
 *              training and grounding; no effect on Search)
 *   Apple      Applebot (search) · Applebot-Extended (a token: training use)
 *   Microsoft  Bingbot (Bing, which Copilot answers from)
 *   Others     DuckAssistBot, CCBot (Common Crawl, which many models train on)
 */

export default function robots(): MetadataRoute.Robots {
  const disallow = [...PRIVATE_PATHS];
  return {
    rules: [
      { userAgent: [...NAMED_CRAWLERS], allow: [...PUBLIC_PATHS], disallow },
      { userAgent: "*", allow: "/", disallow },
    ],
    sitemap: "https://foundry.gitwork.co.uk/sitemap.xml",
    host: "https://foundry.gitwork.co.uk",
  };
}
