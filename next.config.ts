import type { NextConfig } from "next";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

// Read version from package.json at build time. Baked into the client bundle via env below
// so the sidebar footer can show "v1.0.0 · <build date>" to confirm a fresh deploy is live.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
};

/**
 * Old /app addresses, and where each one lives now (§371). Each was a page file that only called
 * `redirect()`; as config there is nothing to render, and the query string is carried across (most
 * of those stubs dropped it). Temporary (307), as `redirect()` was, so nothing is cached for good
 * and a path can be taken back.
 *
 * Config redirects run BEFORE the middleware, so an old path is never gated itself: it only ever
 * sends you to the new one, and the new one is gated exactly as before (module, role, workspace).
 * Signed out, the sign-in page now returns you to the new address rather than the old.
 *
 * ⚠️ Not every legacy path is here, on purpose. Kept as page stubs, because a config redirect
 * would not do the same thing: `/app/support/**` (it translates `?client=&tab=&panel=` into Care's
 * own sections, §42.16), `/app/codeclear/archived` (its target carries `?view=archived`, which a
 * config merge would let nothing override but the stub appends to), `/app/messages/[id]` (a live
 * notification link that turns the id into `?open=`), and `/app/settings/team|roles|…` (the
 * Settings page's own section aliases). `MODULE_PATHS` still lists the legacy prefixes; they gate
 * the stubs that remain and cost nothing for the rest.
 *
 * Every entry lands on a page that exists, in one hop: src/__tests__/legacy-app-redirects.test.ts.
 * Most specific first: Next takes the first match.
 */
const LEGACY_APP_REDIRECTS = [
  // Settings' index opens on your profile; the old standalone account and team pages went there too.
  { source: "/app/settings", destination: "/app/settings/account", permanent: false },
  { source: "/app/account-settings", destination: "/app/settings/account", permanent: false },
  { source: "/app/team", destination: "/app/settings/people", permanent: false },
  // Dispatch's four Settings tabs became its own page (§371). Slack, Needs you and bookmarks hold these.
  { source: "/app/settings/dispatch", destination: "/app/dispatch", permanent: false },
  { source: "/app/settings/knowledge", destination: "/app/dispatch/knowledge", permanent: false },
  { source: "/app/settings/library", destination: "/app/dispatch/library", permanent: false },
  { source: "/app/settings/tuning", destination: "/app/dispatch/tuning", permanent: false },
  // Portal was /app/clients (§4).
  { source: "/app/clients", destination: "/app/portal", permanent: false },
  { source: "/app/clients/:slug", destination: "/app/portal/:slug", permanent: false },
  // Docs was /app/proposals (§16). Old Slack and email deep links hold these.
  { source: "/app/proposals", destination: "/app/docs", permanent: false },
  { source: "/app/proposals/:id", destination: "/app/docs/:id", permanent: false },
  { source: "/app/proposals/:id/preview", destination: "/app/docs/:id/preview", permanent: false },
  { source: "/app/proposals/:id/print", destination: "/app/docs/:id/print", permanent: false },
  // Code became Staff (§87). Hiring opens on its Pipeline.
  { source: "/app/code", destination: "/app/staff", permanent: false },
  { source: "/app/staff/hiring", destination: "/app/staff/hiring/pipeline", permanent: false },
  { source: "/app/codeclear", destination: "/app/staff/hiring/pipeline", permanent: false },
  { source: "/app/codeclear/pipeline", destination: "/app/staff/hiring/pipeline", permanent: false },
  { source: "/app/codeclear/candidates", destination: "/app/staff/developers", permanent: false },
  { source: "/app/codeclear/candidates/:id", destination: "/app/staff/hiring/candidates/:id", permanent: false },
  { source: "/app/codeclear/devsignal", destination: "/app/staff/hiring/devsignal", permanent: false },
  // An assessment, and the challenges, model and notice pages, which kept their names.
  { source: "/app/codeclear/devsignal/:assessmentId", destination: "/app/staff/hiring/devsignal/:assessmentId", permanent: false },
];

const nextConfig: NextConfig = {
  output: "standalone",
  // Set by CI (checks.yml) and the Docker build: `tsc --noEmit` and ESLint already run as their own
  // steps on every PR (and in the pre-push hook for main), and `next build` repeating them is what ran
  // out of memory — "The runner has received a shutdown signal" in CI three runs in a row, then the
  // deploy's image build killed with "cannot allocate memory", both at "Linting and checking validity
  // of types" (9 Dec 2026). A plain local `npx next build` still runs both.
  typescript: { ignoreBuildErrors: process.env.NEXT_SKIP_BUILD_CHECKS === "1" },
  eslint: { ignoreDuringBuilds: process.env.NEXT_SKIP_BUILD_CHECKS === "1" },
  // Drop the `X-Powered-By: Next.js` response header — it volunteers the framework
  // to anyone fingerprinting the stack for known CVEs, and buys nothing.
  // (`Server: nginx/1.24.0` was the matching disclosure on the proxy. The nginx
  // config is now checked in — `server_tokens off;` is set in
  // deploy/nginx/foundry.conf, which has to be copied up and reloaded by hand;
  // see that directory's README.)
  poweredByHeader: false,
  // Pin the workspace root. The vendored Deck app (vendor/bento/slides) has its own
  // package-lock.json, and with more than one lockfile in the tree Next only *infers*
  // the root — a wrong guess would change what a standalone build traces in. This is
  // the same directory it infers today, stated explicitly so it can't drift.
  outputFileTracingRoot: dirname(fileURLToPath(import.meta.url)),
  env: {
    // In production this is stamped by CI (.github/workflows/deploy.yml → Dockerfile ARG) as
    // "<pkg.version>.<gh-run-number>" so every push auto-bumps the patch segment without
    // touching package.json. Local `next dev` falls back to plain pkg.version.
    NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION ?? pkg.version,
    // ISO string captured at build. In production this is stamped by the CI workflow
    // (NEXT_PUBLIC_BUILD_TIME is set in .github/workflows/deploy.yml right before `next build`)
    // so it reflects the exact deploy time, not just whatever the config file happened to
    // evaluate. Local `next dev` falls back to the process start time. Rendered client-side
    // in the viewer's local time.
    NEXT_PUBLIC_BUILD_TIME: process.env.NEXT_PUBLIC_BUILD_TIME ?? new Date().toISOString(),
  },
  // @heroicons/react is a barrel (151 import sites). optimizePackageImports rewrites
  // `import { XIcon } from "@heroicons/react/24/outline"` to per-icon imports so each
  // chunk only ships the icons it uses, not the whole set. Pure build-time transform.
  experimental: {
    optimizePackageImports: ["@heroicons/react"],
  },
  // NOTE: experimental.trustHostHeader does NOT work for self-hosted standalone
  // builds — Next's build pipeline (build/index.js, generate-required-server-files)
  // hardcodes it to the Vercel-platform-detection boolean when writing
  // required-server-files.json, unconditionally overwriting whatever's set here.
  // Routes needing the real public origin behind nginx must read the Host /
  // X-Forwarded-Host request header directly (see src/lib/request-origin.ts)
  // instead of request.url. Confirmed by instrumenting next/dist/server/config.js
  // and next/dist/build/index.js directly — this isn't a guess.
  // Keep the headless-Chromium packages out of the bundler so their code isn't relocated.
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core", "firebase-admin", "web-tree-sitter", "passkit-generator", "node-forge"],
  // ⚠️ THERE IS NO `webpack()` HOOK HERE ANY MORE, AND THAT IS THE POINT (§247).
  //
  // One existed for exactly one reason: `@schnsrw/core`, the WASM behind the Press editor's
  // .odt/.md/.txt conversion. Its worker does `import "…_bg.wasm"`, which needs
  // `experiments.asyncWebAssembly` + `layers`, and its compiled output resolved the binary from
  // the wrong directory, so it needed a resolve alias on top. A second alias was later added for
  // Grid's unpublished Univer peer (§246).
  //
  // A `webpack()` hook is what keeps Next on webpack: Next 16 defaults to Turbopack and ignores
  // the hook, and `next build` refuses outright with "custom webpack config found". Both reasons
  // are now gone, so DO NOT ADD ONE BACK without reading that sentence twice. If something needs
  // bundler configuration, reach for `turbopack.resolveAlias` and keep both in step.
  // …but Chromium's binary pack under bin/ is loaded by a computed path at runtime, so Next's
  // file tracer doesn't see it and leaves it out of the function ("/bin does not exist"). Force
  // it into ONLY the PDF route's function (the `*` matches the [id] segment; scoping it here
  // avoids bloating every other /api route with the ~50MB pack).
  outputFileTracingIncludes: {
    // Pulse's code-health measure (src/server/code-health/grammar.ts) loads the parser
    // runtime and one grammar per language by path at runtime, which the tracer cannot
    // see. Scans run from many routes (in-app, MCP, cron jobs), so this is global; the
    // standalone build copies each file once. Only
    // the eleven LANGUAGE_RULES uses, not the ~40 the package ships. Keep in step with LANGUAGE_RULES.
    "/**/*": [
      "./node_modules/web-tree-sitter/package.json",
      "./node_modules/web-tree-sitter/tree-sitter.js",
      "./node_modules/web-tree-sitter/tree-sitter.cjs",
      "./node_modules/web-tree-sitter/tree-sitter.wasm",
      "./node_modules/tree-sitter-wasms/package.json",
      "./node_modules/tree-sitter-wasms/out/tree-sitter-{typescript,tsx,javascript,python,swift,kotlin,java,go,php,dart,ruby}.wasm",
    ],
    // Foundry's legal pages (§425) read their Markdown from docs/legal. They are static, so this
    // only matters if one is ever re-rendered at runtime. Never docs/legal/internal.
    "/foundry/legal/*": ["./docs/legal/*.md"],
    "/api/proposals/*/pdf": ["./node_modules/@sparticuz/chromium/**/*"],
    "/api/pulse/scans/*/pdf": ["./node_modules/@sparticuz/chromium/**/*"],
    "/api/docs/*/pdf": ["./node_modules/@sparticuz/chromium/**/*"],
    // The dev CV prints the same way, and additionally reads the four Gitwork
    // Document System faces off disk to inline them as data URIs. A woff2 reached
    // by readFile at runtime is invisible to the tracer, so a standalone build
    // would ship the route without them and every heading would render in Times.
    "/api/codeclear/candidates/*/cv": [
      "./node_modules/@sparticuz/chromium/**/*",
      "./node_modules/@fontsource-variable/fraunces/files/*-latin-wght-*.woff2",
      "./node_modules/@fontsource-variable/inter/files/*-latin-wght-normal.woff2",
      "./node_modules/@fontsource-variable/jetbrains-mono/files/*-latin-wght-normal.woff2",
      "./node_modules/@fontsource-variable/playfair-display/files/*-latin-wght-italic.woff2",
    ],
  },
  images: {
    // Serve next/image output as AVIF/WebP where the browser supports it — far
    // smaller than the source JPEG/PNG for the same visual quality.
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "cdn.prod.website-files.com",
      },
    ],
  },
  async rewrites() {
    return [
      // Deck (the slide editor — vendor/bento, built to public/deck/index.html)
      // is a single static shell, not a Next route, so /deck alone would 404.
      // Auth is middleware's job (it gates /deck** like an /app page).
      { source: "/deck", destination: "/deck/index.html" },
      // Canvas (the artwork tools — built in Git-Dann/canvas to
      // public/canvas/index.html) is the same kind of static shell.
      { source: "/canvas", destination: "/canvas/index.html" },
    ];
  },
  async redirects() {
    return [
      // Agency marketing lives on gitwork.co.uk, which is what links HERE — these
      // pages duplicated it. Permanent (308) rather than deleted outright so any
      // inbound link or indexed result lands on the real marketing site instead of
      // a 404, and passes its ranking signal across. Root, not a deep path: this
      // repo can't verify gitwork.co.uk's own route names.
      { source: "/products", destination: "https://gitwork.co.uk", permanent: true },
      { source: "/products/:slug", destination: "https://gitwork.co.uk", permanent: true },
      // /pricing is Foundry's own page again (§422), so it no longer redirects here.
      { source: "/company", destination: "https://gitwork.co.uk", permanent: true },
      { source: "/customers", destination: "https://gitwork.co.uk", permanent: true },
      // Legal lives on gitwork.co.uk — one set of policies for the company, owned and
      // reviewed by whoever owns that site, rather than a second copy here that would
      // drift. Foundry hosted its own briefly in July 2026; they were removed before
      // merge pending legal review, and deferring is the better answer than either
      // publishing unreviewed text or having none.
      //
      // These are DEEP redirects, unlike the marketing ones above which go to the root.
      // That is deliberate: a privacy link must land on the privacy policy, not a
      // homepage. ⚠️ If gitwork.co.uk ever stops serving one of these paths, fix it
      // there — do not repoint it at the root, because a "Privacy" link that opens a
      // marketing page is worse than no link at all.
      { source: "/privacy", destination: "https://gitwork.co.uk/privacy", permanent: true },
      { source: "/terms", destination: "https://gitwork.co.uk/terms", permanent: true },
      { source: "/cookies", destination: "https://gitwork.co.uk/cookies", permanent: true },
      { source: "/security", destination: "https://gitwork.co.uk/security", permanent: true },
      { source: "/legal", destination: "https://gitwork.co.uk/legal", permanent: true },
      // A guessed address: `/clients/campfire` (no `/app`) was a 404 when someone typed it
      // (Dec 2026, §185). Client pages live at `/app/portal/<slug>`, which is still behind
      // sign-in, so this only saves a dead end. Temporary (307), so a browser doesn't cache it
      // and `/clients` stays free if it's ever wanted for something real.
      { source: "/clients", destination: "/app/portal", permanent: false },
      { source: "/clients/:path*", destination: "/app/portal/:path*", permanent: false },
      ...LEGACY_APP_REDIRECTS,
      // The old Pulse pitch page (§370). /production-ready says the same thing and is the one
      // public page about Pulse (§251, §253); this one had been noindex since then. Permanent, so
      // a shared link and anything a search engine kept land on the page that replaced it. The
      // second line catches its old OG image and anything else under it.
      { source: "/pulse-overview", destination: "/production-ready", permanent: true },
      { source: "/pulse-overview/:path*", destination: "/production-ready", permanent: true },
    ];
  },
  async headers() {
    // Baseline security headers applied to every route EXCEPT /embed/* (the public
    // Pulse widget is intentionally frameable — handled separately below). The
    // negative-lookahead source keeps the app's clickjacking protection off the
    // embed so it can still load cross-origin.
    const securityHeaders = [
      // Force HTTPS for 2 years incl. subdomains. TLS terminates at the VPS proxy (§23).
      { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      // Anti-clickjacking. CSP frame-ancestors is the modern control; X-Frame-Options
      // covers older browsers. The app itself is never meant to be framed.
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'self';" },
      // A full content policy, in REPORT-ONLY mode (§435, §438): it blocks nothing. Browsers post
      // what it WOULD block to /api/csp-report, which logs one trimmed line each
      // (`docker logs foundry | grep csp-violation`). Scripts are already narrowed to what the
      // app loads (itself, inline bootstrap, Cloudflare Turnstile), with no eval: a report will
      // show if anything still needs it. Pictures, frames, fonts and connections stay broad until
      // the reports say which hosts are used. Then enforce it as Content-Security-Policy; there
      // is no staging to prove an enforced policy on (§2).
      {
        key: "Content-Security-Policy-Report-Only",
        value: [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
          "style-src 'self' 'unsafe-inline' https:",
          "img-src 'self' data: blob: https:",
          "font-src 'self' data: https:",
          "connect-src 'self' https: wss:",
          "media-src 'self' blob: https:",
          "frame-src 'self' https:",
          "worker-src 'self' blob:",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self' https:",
          "report-uri /api/csp-report",
          "report-to csp",
        ].join("; "),
      },
      // The Reporting API's name for that endpoint (report-to above); report-uri covers the rest.
      { key: "Reporting-Endpoints", value: 'csp="/api/csp-report"' },
      // Drop features the web app doesn't use (native iOS handles device capture).
      { key: "Permissions-Policy", value: "geolocation=(), microphone=()" },
      // Cross-origin isolation. COOP severs the opener relationship so a malicious
      // opener can't reach into our window — `same-origin-allow-popups` rather than
      // plain `same-origin` because Google sign-in runs in a popup and needs to talk
      // back to the page that opened it. CORP stops other sites embedding our
      // responses as subresources; /embed/* is exempt from this whole block (the
      // negative-lookahead source below), so the Pulse widget keeps working
      // cross-origin for gitwork.co.uk.
      { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
      { key: "Cross-Origin-Resource-Policy", value: "same-site" },
      // NOT set: Cross-Origin-Embedder-Policy. It would require every cross-origin
      // subresource to be CORS-enabled or credentialless, which would silently break
      // the remote images allow-listed above (cdn.prod.website-files.com) and Google
      // profile pictures. There is no staging environment to prove it safe on, so it
      // stays off deliberately rather than by omission.
    ];
    return [
      {
        // Everything except /embed/*.
        source: "/((?!embed/).*)",
        headers: securityHeaders,
      },
      {
        // Deck's shell is a 700KB static file that only changes on deploy, and Next
        // serves public/ with `max-age=0` — so every open paid a revalidation round
        // trip. A minute of freshness makes reopening instant while still picking up
        // a deploy on the next open; `must-revalidate` keeps it from going stale
        // beyond that. Cache-Control ONLY — /deck already matches the catch-all
        // above, so re-listing the security headers here would send each twice.
        source: "/deck/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=60, must-revalidate" }],
      },
      {
        // Canvas: same reasoning as Deck — one static shell that only changes on deploy.
        source: "/canvas/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=60, must-revalidate" }],
      },
      {
        // /production-ready advertises its Markdown twin and the llms.txt that describes it
        // in an HTTP Link header as well as in <head> (llmstxt.org): agents that fetch with
        // HEAD, or read headers before deciding to parse HTML, find them without the body
        // (§253). Exact path only, so the .md route and the OG image routes are untouched.
        source: "/production-ready",
        headers: [
          {
            key: "Link",
            value: '</production-ready.md>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby"; type="text/plain"',
          },
        ],
      },
      {
        // /pulse/features is a link for the team, never a search result. The header says
        // so even to a crawler that ignores the page's meta tag. Deliberately NOT disallowed
        // in robots.txt: a blocked crawler never sees "noindex", and can still index the
        // bare URL from a link elsewhere.
        source: "/pulse/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        // The public Pulse scanner is a lead-gen widget for the gitwork.co.uk marketing
        // site — restricted to Gitwork's own domains, plus 'self' for the same-origin previews
        // (/app/pulse/embed's settings preview and /demo/pulse-embed; /pulse-overview's was the
        // first, and is gone, §370). No X-Frame-Options here (it can't
        // express this multi-origin allow-list the way CSP frame-ancestors can).
        source: "/embed/:path*",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self' https://gitwork.co.uk https://www.gitwork.co.uk;" }],
      },
    ];
  },
};

export default nextConfig;
