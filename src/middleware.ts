import { isUnfurlBot } from "@/lib/unfurl-bots";
import { shouldRenewWikiAccess, wikiAccessCookieOptions, wikiAccessCookiesToRenew } from "@/lib/wiki-access-cookie";
import { hasValidApiKeySignature, looksLikeApiKey } from "@/lib/api-key-token";
import { constantTimeEqual } from "@/lib/constant-time";
import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig, SESSION_VERSION } from "@/auth.config";
import { verifyMobileToken, type MobileTokenClaims } from "@/server/auth/mobile-jwt";
import { isAtLeast } from "@/types/auth";
// The /app module gate lives in its own module so it can be unit-tested — importing
// this middleware would pull NextAuth + the edge runtime into a Node test.
import { hasModuleAccess } from "@/server/auth/module-gate";
import { workspaceAllowsPath } from "@/lib/workspace-modules";
import { SUPPORT_COOKIE, SUPPORT_READ_ONLY_MESSAGE, supportViewAllows } from "@/lib/support-access";

const { auth } = NextAuth(authConfig);

// Hostnames that the middleware short-circuits past for custom-domain routing. Anything not in
// this list and not localhost gets the DB lookup. (The *.vercel.app hosts went with Vercel, Nov 2026.)
const DEFAULT_HOSTS = new Set(["foundry.gitwork.co.uk"]);

function isDefaultHost(host: string): boolean {
  const bare = host.split(":")[0].toLowerCase();
  if (DEFAULT_HOSTS.has(bare)) return true;
  if (bare === "localhost" || bare === "127.0.0.1") return true;
  return false;
}

// Cache custom-hostname → workspace lookups for 60s. The middleware runs in the edge runtime,
// where the cache is per-instance and short-lived anyway — this is just to avoid
// stampedes within a single instance.
const hostnameCache = new Map<string, { match: boolean; expires: number }>();
const HOSTNAME_CACHE_TTL_MS = 60_000;

async function isCustomHostnameMatch(hostname: string): Promise<boolean> {
  const now = Date.now();
  const cached = hostnameCache.get(hostname);
  if (cached && cached.expires > now) return cached.match;

  let match = false;
  try {
    // The Prisma client doesn't ship to the edge runtime — call our app's API route instead.
    // We hit our own /api/internal/resolve-host endpoint which runs on the Node runtime.
    const res = await fetch(
      `https://${process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).host : "foundry.gitwork.co.uk"}/api/internal/resolve-host?hostname=${encodeURIComponent(hostname)}`,
      { headers: { "x-internal-call": "middleware" } },
    );
    if (res.ok) {
      const json = (await res.json()) as { match?: boolean };
      match = Boolean(json.match);
    }
  } catch {
    // Network blip: treat as not-match. Next request retries.
    match = false;
  }
  hostnameCache.set(hostname, { match, expires: now + HOSTNAME_CACHE_TTL_MS });
  return match;
}

/** Token-shaped path? `/aBcDeF...` of at least 16 url-safe chars. */
function looksLikeShareToken(pathname: string): boolean {
  if (!pathname.startsWith("/")) return false;
  const first = pathname.split("/")[1] ?? "";
  return /^[A-Za-z0-9_-]{16,}$/.test(first);
}

// API paths that do not require API_KEY authentication.
// `/api/sign` is the public signer endpoint family — token in the URL is its own auth.
// `/api/docs` is the public document view-tracking beacon — token in the URL is its own auth.
// `/api/auth/mobile-callback` is the iOS auth bootstrap — id_token is its own auth.
// `/api/internal/resolve-host` is called by this very middleware to map custom hostnames →
//                              workspace; returns only a boolean, no sensitive data.
const PUBLIC_API_PATHS = [
  "/api/health",
  "/api/auth",
  "/api/report",
  "/api/sign",
  "/api/docs",
  // Public client onboarding flow — the URL token in /api/onboarding/[token]
  // is its own auth.
  "/api/onboarding",
  // Public DevSignal candidate flow — token in /api/vet/[token] is its own auth.
  "/api/vet",
  // Public self-serve apply front door — shared-password gate + cookie, enforced
  // inside the handlers (rate-limited). No API key.
  "/api/apply",
  "/api/internal/resolve-host",
  // Public Pulse lite scanner (embeddable widget). SSRF-guarded + rate-limited
  // inside the handlers; no API key. CORS '*' (below) lets it run cross-origin.
  "/api/public/pulse",
  // A public profile's photo (CLAUDE.md §139): served only while that person's page is public,
  // checked inside the handler. Segment-anchored, so this is /api/u/** and never /api/users.
  "/api/u",
  // Client-facing Pulse score badge. The PulseScan.shareToken in the URL is the
  // auth — the same token that serves /report/[token], so the badge exposes
  // nothing the linked report does not, and unsharing revokes both together.
  // Hotlinked from client sites, hence public + CORS '*'.
  "/api/badge",
  // Public wiki share — token in URL is its own auth (validated server-side).
  "/api/wiki",
  // Central client-portal login — email + password is the auth (no API key).
  "/api/portal",
  // Inbound course-request API — per-wiki token in the URL path is the auth.
  "/api/public/course-requests",
  // Inbound wiki bug / feedback / task API — per-wiki token in the URL path is the auth.
  "/api/public/wiki-items",
  // A data-protection request from anyone (CLAUDE.md §425): Turnstile, a honeypot and a per-IP
  // limit guard it inside the handler, which answers the same for every address.
  "/api/public/privacy-request",
  // Heartbeat pings from client cron jobs — the token in the path is the credential.
  "/api/public/heartbeat",
  // Second check location for monitors: its own shared-secret check (wiki-monitors/remote.ts).
  "/api/monitor-probe",
  // Content-Security-Policy violation reports (§438). Browsers send them with no credentials;
  // the handler stores nothing, reads no workspace data, and limits each address in memory.
  "/api/csp-report",
  // Public webhook ingest — per-connection token in the URL path is the auth.
  "/api/support/webhook",
  // Inbound GitHub webhook for Pulse monitors — per-monitor HMAC signature is the auth.
  "/api/webhooks/github",
  // Inbound Slack interactivity / events — Slack-issued HMAC signature
  // (X-Slack-Signature, verified inside the handler) is the auth.
  "/api/webhooks/slack",
  // Stripe billing events — the Stripe-Signature HMAC over the raw body, verified inside
  // the handler with STRIPE_WEBHOOK_SECRET, is the auth (CLAUDE.md §272).
  "/api/webhooks/stripe",
  // The public sign-up (§272): off unless SIGNUP_ENABLED=1 and Stripe is set up, checked in
  // the handler; Turnstile, a honeypot and a per-IP limit guard it. /api/signup/verify's
  // one-use emailed token plus the chosen password are its auth.
  "/api/signup",
  // OAuth 2.1 endpoints for the in-app MCP route. authorize requires a NextAuth
  // user session (not API_KEY); token/revoke/register are bearer-/PKCE-gated by
  // the OAuth spec itself. See src/server/oauth.ts.
  "/api/oauth",
  // MCP transport — its own bearer auth, never API_KEY. See src/server/mcp/auth.ts.
  "/api/mcp",
  // Foundry OS phone ingest — its own bearer auth (an "os"-scoped OAuth token from the
  // first-party client), never API_KEY. See src/server/os/auth.ts and docs/foundry-os.md.
  "/api/os",
  // Scheduled jobs — each /api/cron/* route self-authenticates via the
  // `Authorization: Bearer ${CRON_SECRET}` header (checked in the handler), so
  // it must bypass the workspace API_KEY gate. Invoked by the VPS system crontab.
  "/api/cron",
  // A client's connect link for their own tool (CLAUDE.md §193): the token in
  // /api/integration-connect/[token] is its own auth, like /api/onboarding.
  "/api/integration-connect",
  // An address an automation sends work to (§448): the key in it is its own auth, checked in
  // src/server/integrations/push.ts.
  "/api/integration-push",
  // A tool telling us something changed (§480): the key in the address and the tool's signature
  // are its auth, checked in src/server/integrations/hooks.ts.
  "/api/integration-hook",
  // Atlassian's OAuth redirect back to us. The one-use `state` (hashed, 15 minutes) plus the
  // connect-link cookie set when the approval started are its auth (src/server/integrations/).
  "/api/integrations/jira/callback",
  // A business's data export while it waits to be deleted (§420): the signed token in
  // /api/workspace-export/[token] is the auth, checked against the business in the handler.
  "/api/workspace-export",
];

function isPublicApiPath(pathname: string): boolean {
  // Anchor on a path-segment boundary so "/api/onboarding" can't make a sibling
  // such as "/api/onboarding-forms" public. Exact match, or the entry followed by "/".
  return PUBLIC_API_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

const API_AUTH_COOKIE = "gitwork_api_session";

// Server-internal headers used by route handlers to read the authenticated
// mobile user. Stripped from every incoming request below so they cannot be
// spoofed by clients.
const FOUNDRY_USER_HEADERS = [
  "x-foundry-user-id",
  "x-foundry-user-email",
  "x-foundry-user-role",
  "x-foundry-user-workspace",
] as const;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
};

// Wildcard CORS is only for the intentionally-cross-origin PUBLIC endpoints (the
// embeddable Pulse widget, token-authed public pages, webhooks). Authenticated
// /api routes are same-origin (web app) or native (iOS, no CORS) — sending them
// `Access-Control-Allow-Origin: *` needlessly widened the CSRF surface. Empty
// object → no CORS headers → the browser applies same-origin policy.
function corsHeadersFor(pathname: string): Record<string, string> {
  return isPublicApiPath(pathname) ? CORS_HEADERS : {};
}

// The server's shared key, or null. Never NEXT_PUBLIC_API_KEY (§353): a NEXT_PUBLIC_ value is
// built for the browser, so accepting it as the master key would hand it to anyone who read a
// bundle that referenced it. An empty value is no key.
function configuredApiKey() {
  return process.env.API_KEY?.trim() || null;
}

// Known link-unfurl crawlers (src/lib/unfurl-bots.ts). When one of these hits an /app/** URL, the
// auth redirect would point it at /login and the unfurl would read /login's metadata: a generic
// platform card, never the entity. Letting bots through renders the page server-side just enough
// that generateMetadata + the colocated opengraph-image.tsx emit the right meta tags; the body is
// mostly client-component shells which crawlers ignore.

// Anywhere under /app, allow the colocated opengraph-image (and twitter-image)
// route through unauthenticated. The image is generated from data already in
// the URL (entity name / id) so there's no additional disclosure — and direct
// access from Open Graph debuggers / preview tooling needs it to be reachable.
function isOgAssetPath(pathname: string): boolean {
  return /\/(opengraph|twitter)-image(\b|\/|$)/.test(pathname);
}

/** The Deck shell (public/deck/index.html, reached at /deck). */
function isDeckPath(pathname: string): boolean {
  return pathname === "/deck" || pathname.startsWith("/deck/");
}

/** The Canvas shell (public/canvas/index.html, reached at /canvas). Gated exactly like Deck. */
function isCanvasPath(pathname: string): boolean {
  return pathname === "/canvas" || pathname.startsWith("/canvas/");
}

/** The brand guidelines (src/app/guidelines). An internal page outside /app, gated like Deck. */
function isGuidelinesPath(pathname: string): boolean {
  return pathname === "/guidelines" || pathname.startsWith("/guidelines/");
}

export default auth(async (req) => {
  const { pathname } = req.nextUrl;
  const host = req.headers.get("host") ?? "";

  // Only this middleware says who a caller is (§466): identity headers that arrive on the request
  // are dropped on every path, pages included. The /api branch below sets its own.
  const cleaned = new Headers(req.headers);
  for (const name of FOUNDRY_USER_HEADERS) cleaned.delete(name);
  const pass = () => NextResponse.next({ request: { headers: cleaned } });

  // P5.19 — custom-hostname routing. If a request lands on a non-default Host and the path
  // looks like a share token (`/{token}` at the root), rewrite to the internal `/docs/{token}`
  // route. The default hostname is left untouched so the existing `/docs/[token]` works as
  // before. We only do the DB lookup for non-default hosts to keep the hot path fast.
  if (host && !isDefaultHost(host) && looksLikeShareToken(pathname)) {
    const bare = host.split(":")[0].toLowerCase();
    if (await isCustomHostnameMatch(bare)) {
      const url = req.nextUrl.clone();
      url.pathname = `/docs${pathname}`;
      return NextResponse.rewrite(url, { request: { headers: cleaned } });
    }
  }

  // A client opening their wiki stays signed in: each page visit starts their 30 days
  // again (src/lib/wiki-access-cookie.ts). The cookie is copied as it is and still checked
  // on every request, so this never lets anyone in who wasn't already.
  if (shouldRenewWikiAccess(pathname, req.method)) {
    const renew = wikiAccessCookiesToRenew(req.cookies.getAll());
    if (renew.length) {
      const res = pass();
      for (const c of renew) res.cookies.set({ name: c.name, value: c.value, ...wikiAccessCookieOptions() });
      return res;
    }
  }

  // CORS preflight for all API routes
  if (req.method === "OPTIONS" && pathname.startsWith("/api/")) {
    return new NextResponse(null, { status: 204, headers: corsHeadersFor(pathname) });
  }

  // Already logged in + visiting /login → send straight to the dashboard. But not if their
  // session is from before the latest SESSION_VERSION — those users NEED to reach /login to
  // re-authenticate, otherwise we'd loop them back through this middleware.
  if (pathname === "/login" && req.auth) {
    const tokenVersion = req.auth.user?.sessionVersion;
    if (tokenVersion === SESSION_VERSION) {
      return NextResponse.redirect(new URL("/app", req.url));
    }
    // else: let them through to sign in again
  }

  // App pages: require NextAuth session — UNLESS the request is a link-unfurl
  // crawler (Slackbot etc.) reading metadata to render a card, or the path
  // itself is a public OG image asset. Both bypass the auth redirect so the
  // unfurl reflects the entity, not the login page.
  // Anchor on the segment boundary so sibling public routes like /apply are NOT
  // treated as app pages (`"/apply".startsWith("/app")` is true — the bug this
  // guards against). Gate exactly `/app` and any `/app/**`.
  //
  // `/deck` rides along: it's the static Deck shell served from public/deck (see
  // next.config.ts rewrites), an internal tool, so it needs a session exactly
  // like an app page. It has no module gate — Deck holds no Foundry data, it's a
  // local editor, so any signed-in member can open one. `/canvas` is the same
  // kind of shell (the artwork tools) and is gated the same way.
  const isAppPage = pathname === "/app" || pathname.startsWith("/app/");
  if (isAppPage || isDeckPath(pathname) || isCanvasPath(pathname) || isGuidelinesPath(pathname)) {
    const userAgent = req.headers.get("user-agent");
    // The unfurl/OG bypass exists so an /app entity page can render its card —
    // Deck has no metadata worth unfurling, so it never skips the session check.
    if (isAppPage && (isOgAssetPath(pathname) || isUnfurlBot(userAgent))) {
      return pass();
    }
    if (!req.auth) {
      const loginUrl = new URL("/login", req.url);
      loginUrl.searchParams.set("callbackUrl", `${pathname}${req.nextUrl.search}`);
      return NextResponse.redirect(loginUrl);
    }

    // Reject pre-migration sessions. The `authorized` callback in auth.config.ts only fires
    // when NextAuth's default middleware is used — with this custom middleware wrapping
    // `auth()`, we have to enforce the version check ourselves. Tokens issued before
    // SESSION_VERSION bumped are missing the claim and get bounced to /login so the user
    // signs in fresh (capturing their per-user Google refresh token in the process).
    const tokenVersion = req.auth.user?.sessionVersion;
    if (tokenVersion !== SESSION_VERSION) {
      const loginUrl = new URL("/login", req.url);
      loginUrl.searchParams.set("callbackUrl", `${pathname}${req.nextUrl.search}`);
      // Hint to the login page why we bounced — useful for debug and for showing a one-time
      // notice ("Please sign in again to keep your account secure").
      loginUrl.searchParams.set("reason", "session_expired");
      return NextResponse.redirect(loginUrl);
    }

    // Workspace module switch — does this BUSINESS have the module at all? Runs before
    // every role check below, because a Super Admin of a business without Pulse must not
    // reach Pulse: the role bypasses are about people inside a workspace, not about what
    // the workspace was given. Unrestricted workspaces (Gitwork) pass everything. See
    // src/lib/workspace-modules.ts.
    if (!workspaceAllowsPath(pathname, req.auth.user.workspaceModules)) {
      return NextResponse.redirect(new URL("/app", req.url));
    }

    // Starters is open to everyone inside the business (§289; guests are refused by
    // INTERNAL_ONLY_PREFIXES). Adding a starter and the recipes are for editors: a Super Admin
    // or the `starters.manage` grant. The API checks the same, live, on every write.
    if (
      /^\/app\/starters\/(new|recipes)(\/|$)/.test(pathname) &&
      !isAtLeast(req.auth.user.role, "SUPER_ADMIN") &&
      !(req.auth.user.permissions ?? []).includes("starters.manage")
    ) {
      return NextResponse.redirect(new URL("/app/starters", req.url));
    }

    // Everyone inside the business reads the Handbook (guests are refused by
    // INTERNAL_ONLY_PREFIXES). Writing it is for Admins, so only they reach New article. The API
    // checks the same, and keeps drafts and archived articles from readers.
    if (/^\/app\/handbook\/new(\/|$)/.test(pathname) && !isAtLeast(req.auth.user.role, "ADMIN")) {
      return NextResponse.redirect(new URL("/app/handbook", req.url));
    }

    // Module gate — Admins and Super Admins reach every module (nav safety: never lock
    // an admin out on a stale token). Staff and Developers are scoped to the modules in
    // their resolved permissions (baked into the JWT at sign-in). Matrix changes to a
    // module apply on their next sign-in; field/data gates are enforced live server-side.
    if (!isAtLeast(req.auth.user.role, "ADMIN")) {
      const permissions = req.auth.user.permissions ?? [];
      if (!hasModuleAccess(pathname, permissions, req.auth.user.role)) {
        return NextResponse.redirect(new URL("/app", req.url));
      }
    }

    // ⚠️ Browsers no longer get the workspace API_KEY in a cookie. That cookie handed every
    // signed-in person (any role, and in a multi-business Foundry any business) the master key,
    // readable from their browser's devtools, which acts with no identity: full access. A
    // session is already enough to call /api (below). Clear any copy a browser still holds.
    const response = pass();
    if (req.cookies.get(API_AUTH_COOKIE)) response.cookies.delete(API_AUTH_COOKIE);
    return response;
  }

  // API routes: validate via (a) the env API_KEY or a workspace API key (Bearer only),
  // (b) the NextAuth web session cookie, or (c) a per-user Foundry mobile JWT issued by
  // /api/auth/mobile-callback.
  if (pathname.startsWith("/api/")) {
    const forwardHeaders = cleaned;

    // A support view is read-only (CLAUDE.md §420). Any /api write from a browser holding the
    // support cookie is refused here, whatever the route and however it finds its caller
    // (the MCP and the public token routes included). Only the cookie's PRESENCE is read, so a
    // tampered or stale one refuses too; the server checks the grant itself on every request.
    if (req.cookies.get(SUPPORT_COOKIE)?.value && !supportViewAllows(req.method, pathname)) {
      return new NextResponse(JSON.stringify({ error: SUPPORT_READ_ONLY_MESSAGE }), {
        status: 403,
        headers: { ...corsHeadersFor(pathname), "Content-Type": "application/json" },
      });
    }

    // Anchor on a path-segment boundary so an entry like "/api/onboarding" can't make a
    // sibling such as "/api/onboarding-forms" public. Exact match, or the entry followed by "/".
    const isPublic = isPublicApiPath(pathname);
    let mobileClaims: MobileTokenClaims | null = null;

    // Every non-public /api call needs a caller, whether or not API_KEY is set (§353). This used
    // to sit inside `if (apiKey)`, so a deploy with the key missing let every request through,
    // and routes read "no caller" as the trusted server key acting in Gitwork's workspace.
    if (!isPublic) {
      const apiKey = configuredApiKey();
      const authHeader = req.headers.get("Authorization");
      const bearerToken = authHeader?.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : null;
      // The shared env API_KEY as a Bearer header only (Gitwork's own integrations and crons).
      // The old browser cookie copy is not accepted any more.
      // §430: constant-time, not `===`, which leaked how much of a guessed key was right.
      let authorized = !!apiKey && !!bearerToken && (await constantTimeEqual(bearerToken, apiKey));
      if (!authorized && pathname === "/api/dispatch/atlas/worker" && req.method === "POST" &&
          !req.headers.has("origin") && !req.headers.has("cookie") &&
          bearerToken && /^[a-f0-9]{64}$/.test(bearerToken)) {
        const expected = process.env.ATLAS_WORKER_SHA256;
        if (expected && /^[a-f0-9]{64}$/.test(expected)) {
          const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bearerToken));
          const digest = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
          authorized = await constantTimeEqual(digest, expected);
        }
      }
      // The outbound pilot worker can only submit to this exact handler. The handler
      // authenticates the same credential again and checks the current pilot scope.
      if (!authorized && pathname === "/api/dispatch/local/worker" && req.method === "POST" &&
          !req.headers.has("origin") && !req.headers.has("cookie") &&
          bearerToken && /^[a-f0-9]{64}$/.test(bearerToken)) {
        const expected = process.env.DISPATCH_PILOT_WORKER_SHA256;
        if (expected && /^[a-f0-9]{64}$/.test(expected)) {
          const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bearerToken));
          const digest = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
          authorized = digest === expected;
        }
      }
      // A workspace API key (src/lib/api-key-token.ts). Only its signature can be checked here;
      // the route checks it is live and acts as its creator, inside its own workspace only.
      if (!authorized && looksLikeApiKey(bearerToken)) {
        const secret = process.env.AUTH_SECRET;
        authorized = !!secret && (await hasValidApiKeySignature(bearerToken, secret));
      }
      if (!authorized && bearerToken && !looksLikeApiKey(bearerToken)) {
        try {
          mobileClaims = await verifyMobileToken(bearerToken);
          authorized = true;
        } catch {
          authorized = false;
        }
      }

      // (b) NextAuth web session. A valid session IS sufficient authorization (route
      // handlers still enforce their own per-permission gates).
      if (!authorized && req.auth?.user) {
        authorized = true;
      }

      if (!authorized) {
        return new NextResponse(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { ...corsHeadersFor(pathname), "Content-Type": "application/json" },
        });
      }
    }

    // Same workspace module switch as the pages above, for a signed-in browser calling an
    // API that belongs to a module its business does not have. 403, not a redirect: a
    // fetch needs a status, and "you may not" is the honest answer.
    if (!isPublic && req.auth?.user && !workspaceAllowsPath(pathname, req.auth.user.workspaceModules)) {
      return new NextResponse(JSON.stringify({ error: "This workspace does not have that module" }), {
        status: 403,
        headers: { ...corsHeadersFor(pathname), "Content-Type": "application/json" },
      });
    }

    // Mobile JWT callers: forward the authenticated user identity downstream
    // via stripped+set request headers (Next.js middleware → route handler
    // pattern). Route handlers read these via getRequestUser().
    if (mobileClaims) {
      forwardHeaders.set("x-foundry-user-id", mobileClaims.sub);
      forwardHeaders.set("x-foundry-user-email", mobileClaims.email);
      forwardHeaders.set("x-foundry-user-role", mobileClaims.role);
      if (mobileClaims.workspaceId) forwardHeaders.set("x-foundry-user-workspace", mobileClaims.workspaceId);
    }

    const response = NextResponse.next({
      request: { headers: forwardHeaders },
    });
    for (const [key, value] of Object.entries(corsHeadersFor(pathname))) {
      response.headers.set(key, value);
    }
    return response;
  }

  return pass();
});

export const config = {
  // Match everything except Next-internal paths + static assets. The custom-host rewrite needs
  // to see top-level `/{token}` requests on the branded subdomain.
  matcher: [
    "/api/:path*",
    "/app/:path*",
    "/login",
    "/((?!_next/|favicon|.*\\.png$|.*\\.jpg$|.*\\.svg$|.*\\.ico$|.*\\.woff2?$).*)",
  ],
};
