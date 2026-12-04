import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

// Read version from package.json at build time. Baked into the client bundle via env below
// so the sidebar footer can show "v1.0.0 · <build date>" to confirm a fresh deploy is live.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
};

const nextConfig: NextConfig = {
  output: "standalone",
  /**
   * ⚠️ OFF because of a vendor bug, not by preference (§228).
   *
   * StrictMode mounts, unmounts and mounts again in DEV (it changes nothing in a production
   * build). `@casualoffice/sheets` keeps a MODULE-LEVEL `loaded` set in its lazy-plugin loader
   * that is never cleared — `setUniverForLazyLoad(null)` on dispose clears the Univer pointer but
   * not that set — so the second mount is told every plugin is already registered, registers none
   * on the new instance, and `createUnit` draws no canvas. Grid rendered its chrome and nothing
   * else, with no error anywhere, and could not be opened locally at all.
   *
   * Everything else was tried first and does not work: there is no reset in the package's public
   * surface (`@casualoffice/sheets/univer` exports `ensurePlugin` / `setUniverForLazyLoad` and no
   * way to clear the cache); `lazyPlugins={false}` dodges the loader but drops conditional
   * formatting, data validation, tables, sort, filter and find/replace; and mounting the editor a
   * commit late does not help, because React double-invokes effects for a later-mounted child
   * too — that was measured, not assumed.
   *
   * The cost is real and worth stating: Foundry's own code loses StrictMode's double-invoke
   * check in dev. `grid-strictmode.test.ts` fails the day the vendor clears that cache, which is
   * the signal to delete this line.
   */
  reactStrictMode: false,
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
  // The Docs suite's .docx/.xlsx conversion runs as WASM inside a Web Worker (`@schnsrw/core`,
  // pulled in by @casualoffice/docs). Its worker does `import "…_bg.wasm"`, which webpack cannot
  // resolve without async WebAssembly turned on — the build fails outright with
  // "Can't resolve 's1engine_wasm_bg.wasm'". Both flags are needed: `asyncWebAssembly` for the
  // ESM `import`, `layers` because Next requires it alongside.
  //
  // This is the ONLY reason this project has a webpack hook. Keep it to this.
  webpack: (config) => {
    config.experiments = { ...config.experiments, asyncWebAssembly: true, layers: true };

    // …and a packaging bug in that same WASM core has to be patched here too. Its compiled
    // `dist/s1engine_wasm-*.js` does `new URL("s1engine_wasm_bg.wasm", import.meta.url)`, so the
    // request resolves relative to `dist/` — but the binary actually ships in `wasm/`. Webpack
    // therefore cannot find it and the build fails. Aliasing the bare request to the real file
    // is the narrowest fix; the alternative is a postinstall that copies it, which would have to
    // re-run on every clean install and in the Docker builder.
    //
    // Remove this once @schnsrw/core ships the binary beside the JS that references it.
    // Resolved by PATH, not by `require.resolve`: the package's own `exports` map does not
    // expose `./wasm/*`, so a module request for it fails with ERR_PACKAGE_PATH_NOT_EXPORTED.
    // Skipped silently when the file is absent, so removing the dependency cannot break the
    // build of every other route.
    const wasm = path.join(
      process.cwd(),
      "node_modules/@schnsrw/core/wasm/s1engine_wasm_bg.wasm",
    );
    if (existsSync(wasm)) {
      config.resolve.alias = { ...config.resolve.alias, "s1engine_wasm_bg.wasm": wasm };
    }

    // `@casualoffice/sheets` names `@univerjs/docs-mention-ui` as a peer and dynamically imports
    // it, but that package does not exist on npm at any version — every other Univer peer it
    // lists resolves at ^0.25.0. Without a stub, Grid cannot build. See the stub for what is
    // lost (@-mention autocomplete inside spreadsheet comments, nothing more).
    config.resolve.alias = {
      ...config.resolve.alias,
      "@univerjs/docs-mention-ui": path.join(
        process.cwd(),
        "src/lib/stubs/univer-docs-mention-ui.ts",
      ),
    };
    return config;
  },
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
      { source: "/pricing", destination: "https://gitwork.co.uk", permanent: true },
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
        // /pulse/features is a link for the team, never a search result. The header says
        // so even to a crawler that ignores the page's meta tag. Deliberately NOT disallowed
        // in robots.txt: a blocked crawler never sees "noindex", and can still index the
        // bare URL from a link elsewhere.
        source: "/pulse/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        // The public Pulse scanner is a lead-gen widget for the gitwork.co.uk marketing
        // site — restricted to Gitwork's own domains, plus 'self' so /pulse-overview's
        // same-origin self-embed keeps working. No X-Frame-Options here (it can't
        // express this multi-origin allow-list the way CSP frame-ancestors can).
        source: "/embed/:path*",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self' https://gitwork.co.uk https://www.gitwork.co.uk;" }],
      },
    ];
  },
};

export default nextConfig;
