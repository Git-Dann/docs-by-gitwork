/**
 * The crawl rules robots.ts publishes (§253), kept out of the route file so tests and the
 * sitemap can import them without importing a Next metadata route. See robots.ts for the
 * reasoning behind each list.
 */

/** Never crawled, by anyone. Every group in robots.ts carries this exact list. */
export const PRIVATE_PATHS = [
  // The platform itself, plus the Deck and Canvas shells (session-gated).
  "/app",
  "/deck",
  "/canvas",
  "/edge",
  "/guidelines",
  // API surface. Gated by API_KEY, but there is nothing here to crawl.
  "/api/",
  // Sales demos: deliberately public so a link can be shared, deliberately
  // unsearchable so a prospect's white-labelled demo never ranks.
  "/demo",
  // Client deliverables — the URL token is the only credential.
  "/docs/",
  "/report/",
  // A client's connect link for their own tool (CLAUDE.md §193).
  "/connect/",
  // Free public scan results. Shareable by whoever ran the scan, but not
  // crawlable: publishing a named third party's score needs an explicit
  // consent step and a takedown path, neither of which exists yet.
  "/scan/",
  "/countermark/",
  // Public profiles (§139): shared by link. A person opting in to a page isn't opting in
  // to search engines; the page also says noindex.
  "/u/",
  "/sign/",
  "/onboarding/",
  "/timeline/",
  "/brand/",
  "/wiki/",
  "/vet/",
  "/invite/",
  "/apply",
  // Auth entry points. Nothing to index, and a login page ranking for the
  // brand is worse than nothing.
  "/login",
  "/portal/login",
  "/forgot-password",
  "/reset-password",
  "/oauth/",
  // The embeddable Pulse widget is meant to be framed by gitwork.co.uk, not
  // indexed on its own — /production-ready is the page that should rank.
  "/embed/",
  // Internal-only surfaces.
  "/download",
  "/context",
  "/provenance-overview",
  // Tombstone for pre-token document links.
  "/preview/",
] as const;

/**
 * The public marketing surface, allowed by name so the intent is visible in robots.txt
 * itself. (`allow: "/"` already covers them; these say which pages the file is FOR.)
 */
export const PUBLIC_PATHS = [
  "/",
  "/production-ready",
  "/production-ready.md",
  "/llms.txt",
  "/llms-full.txt",
  // What Foundry costs (§422).
  "/pricing",
] as const;

/** AI answer engines and search crawlers, named so they are allowed on purpose. */
export const NAMED_CRAWLERS = [
  // Search / retrieval: these decide whether we appear in AI answers at all.
  "OAI-SearchBot",
  "ChatGPT-User",
  "Claude-SearchBot",
  "Claude-User",
  "PerplexityBot",
  "Perplexity-User",
  "DuckAssistBot",
  "Googlebot",
  "Bingbot",
  "Applebot",
  // Training: allowed on the same terms, on purpose (see above).
  "GPTBot",
  "ClaudeBot",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
] as const;
