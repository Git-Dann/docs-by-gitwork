/**
 * The /app module gate — which permission (if any) each /app path requires.
 *
 * Lives here rather than inside `src/middleware.ts` so it can be unit-tested: importing
 * the middleware pulls in NextAuth and the edge runtime, which a Node test can't boot.
 * The middleware is the only caller.
 *
 * Admins and Super Admins bypass this entirely (see middleware) — nav safety, so a stale
 * token can never lock an admin out of a module.
 */

import { isExternalRole } from "@/types/auth";
/**
 * Maps /app/* path prefixes to the module permission that gates them. Listed as pairs
 * (not a module→path map) so a module can expose both its canonical route and its legacy
 * alias — e.g. clients lives at /app/portal today and /app/clients historically; both
 * resolve to the same `clients` permission.
 *
 * ORDER MATTERS: first match wins, so a narrower prefix must precede a broader one.
 */
export const MODULE_PATHS: Array<{ prefix: string; module: string }> = [
  { prefix: "/app/pulse", module: "pulse" },
  // Provenance — gated on the admin-only `provenance` FEATURE perm (default-off), not a module id.
  // Same shape as /app/study below: the gate only asks whether the permission set contains
  // the id, so a feature works here; what matters is that a feature is NOT in MODULE_IDS and
  // therefore is not auto-inherited by STAFF.
  { prefix: "/app/provenance", module: "provenance" },
  // DevSignal — MUST precede the /app/staff and /app/code(clear) entries so it wins the
  // first-match loop. Admin-only feature perm (default-off), not `codeclear`, which STAFF
  // auto-inherits. It moved from /app/codeclear/devsignal (CLAUDE.md §87): the entry was
  // renamed IN PLACE, and the legacy prefix keeps its own devsignal entry for the redirect
  // stubs, so neither can fall through to a broader `codeclear` prefix below.
  { prefix: "/app/staff/hiring/devsignal", module: "devsignal" },
  { prefix: "/app/codeclear/devsignal", module: "devsignal" }, // legacy redirect stubs
  // Matching is anchored on a path-segment boundary (see matchesPrefix), so "/app/code"
  // does NOT catch "/app/codeclear" and the legacy prefix needs its own entry.
  { prefix: "/app/codeclear", module: "codeclear" }, // legacy redirect stubs only (§87)
  { prefix: "/app/code", module: "codeclear" }, // was the canonical route; now redirects to /app/staff
  // Staff (formerly Code, CLAUDE.md §87), incl. Developers and Hiring (/app/staff/developers,
  // /app/staff/hiring/**; DevSignal is gated above). Same permission id: it is stored in every role
  // matrix and member override, so renaming it would silently revoke Staff from everyone.
  { prefix: "/app/staff", module: "codeclear" },
  { prefix: "/app/docs", module: "proposals" }, // canonical
  { prefix: "/app/proposals", module: "proposals" }, // legacy
  { prefix: "/app/portal", module: "clients" }, // canonical
  { prefix: "/app/clients", module: "clients" }, // legacy (redirect stub — still needs gating)
  { prefix: "/app/care", module: "support" }, // canonical
  { prefix: "/app/support", module: "support" }, // legacy
  { prefix: "/app/study", module: "study" }, // optional Pulse tool — admin-only feature perm (default-off)
  { prefix: "/app/backstage", module: "backstage" },
  { prefix: "/app/monitors", module: "monitors" }, // Staff + Admin by default; granted per developer
  { prefix: "/app/studio", module: "studio" }, // Admin/Super Admin only (default-off feature perm)
  // These three were reachable by ANY signed-in member — including a developer scoped to
  // neither module — because the gate used to end in an unconditional `return true`. They
  // are all nav-hidden or single-linked, which is why it went unnoticed. That default is
  // now gone (see UNGATED_APP_PREFIXES).
  { prefix: "/app/proof", module: "proposals" }, // document sign-off — nav-hidden (§11)
  { prefix: "/app/templates", module: "proposals" }, // document templates
  { prefix: "/app/projects", module: "clients" }, // Foundry project detail
  // Dispatch's own page (§371): its settings, knowledge base, library and tuning, which were a
  // Settings row. Portal, because Dispatch's own permission needs Portal (src/server/mcp/
  // tool-modules.ts) and /api/dispatch is Portal's in the workspace-module map (§355). The page
  // itself then admits Super Admins only, read live, as the Settings row did; this entry is what
  // keeps a guest, or a developer without Portal, off it at the gate.
  { prefix: "/app/dispatch", module: "clients" },
  // Starters is NOT here — it's Super-Admin-ONLY, enforced by a dedicated role check in
  // the middleware that runs before this gate.
];

/**
 * The /app paths that are deliberately reachable by any signed-in member, i.e. that have
 * no module permission at all. This is an ALLOW-LIST, and it exists because the
 * alternative — "anything not in MODULE_PATHS is open" — is how /app/proof,
 * /app/templates and /app/projects ended up ungated: nobody had to *decide* to expose a
 * new page, they got it for free by adding a directory.
 *
 * Adding a page under /app now means picking one of two things on purpose: a MODULE_PATHS
 * entry, or a row here. Miss both and the page redirects to /app for non-admins — a
 * visible failure at first click rather than a silent hole.
 */
export const UNGATED_APP_PREFIXES = [
  "/app/settings", // own settings; sensitive tabs gate themselves (Labs/Curator = Super Admin)
  // Money: no module permission; the page and /api/money both refuse anyone who isn't a Super
  // Admin or granted clients.viewFinancials (Siân holds that without Portal).
  "/app/money",
  "/app/account-settings",
  // Messages addressed to you. Ungated because being sent one is what grants access:
  // the server only ever returns a message you sent or received (a miss is a 404, not a
  // 403), so there is nothing here a module permission could usefully gate. Sending is
  // Admin+, enforced in /api/messages.
  "/app/messages",
  // A new business's welcome page (§274). The page itself 404s for anyone who isn't a Super
  // Admin of a business being shown round, so Gitwork and guests never see it.
  "/app/welcome",
];

/**
 * Open to any signed-in member of GITWORK, and to nobody else.
 *
 * ⚠️ These were in the list above, and the word that made that safe was "member". The
 * whole allow-list was written when every account was an @gitwork.co.uk Google sign-in,
 * so "any signed-in member" and "any colleague" were the same sentence. GUEST breaks
 * that: an outside collaborator holding an email and password would have read the
 * internal developer handbook and the full team roster, because nobody had to decide to
 * show them — the premise decided it.
 *
 * So the split is by AUDIENCE, not by sensitivity. A page here is one we are happy for
 * any colleague to open without a permission, which is a different question from whether
 * we are happy for a client's contractor to open it.
 */
export const INTERNAL_ONLY_PREFIXES = [
  "/app/work-intelligence", // Shared counts for staff. The API checks active membership and client scope.
  // Configuration for OUR public scanner widget — nothing to do with a guest's own
  // scans, and it sits under /app/pulse so the module grant would otherwise cover it.
  "/app/pulse/embed",
  // Pulse → Growth (our sales page, embed and captured leads) and Pulse → Monitors. Both
  // were `InternalOnly` panels on the Pulse landing page; as their own routes they get the
  // same audience rule at the gate. The nav items are hidden to match (src/lib/pulse-nav.ts).
  "/app/pulse/growth",
  "/app/pulse/monitors",
  // Pulse → AI search: Gitwork's own Google rankings and AI-assistant visits.
  "/app/pulse/ai-search",
  // Every client's monitor status, by name. A guest granted the Monitors module would
  // otherwise see the whole client list; the API refuses external roles too.
  "/app/monitors",
  // Every client's late and stuck work (§482). Portal's own permission would let a guest with it in.
  "/app/portal/client-work",
  // The "Needs you" inbox (§151). No module of its own: /api/hq/needs-you gates and scopes
  // every source exactly as its own page does, so it shows nobody anything they couldn't open.
  // Internal only because every source in it is internal work.
  "/app/inbox",
  // My work (§282): your own to-dos. No module: /api/my-work only ever returns the caller's
  // own rows, and refuses external roles and "view as" outright.
  "/app/my-work",
  // Social planner (§444): your own LinkedIn posts. No module: /api/social scopes every query to
  // the planner's owner, and only an Admin can open someone else's.
  "/app/social",
  // Recordings (§449): your own phone recordings. No module: /api/recordings only ever returns the
  // caller's own, and refuses external roles and "view as" outright.
  "/app/recordings",
  "/app/team",
  "/app/handbook", // deliberately readable by every internal user (§4); writes are Admin+
  "/app/analytics", // Super Admin, enforced by the page itself via a live DB role read (§4)
  "/app/starters", // everyone internal (§289); editing is starters.manage, checked by the middleware and API
  // The Platform console (every business on Foundry). Platform admins only, enforced by
  // the page and every /api/platform route via requirePlatformAdmin — a workspace role,
  // even Super Admin, is not enough. Listed here so no external role ever reaches it.
  "/app/platform",
];

// Lives in types/auth.ts so client components can gate on it without pulling this
// module (and NextAuth) into the browser. Re-exported because this is where the
// internal-vs-external rule is reasoned about.
export { isExternalRole };

/**
 * The HQ dashboard. Deliberately NOT in UNGATED_APP_PREFIXES: a "/app" entry there would
 * match every descendant path and turn the default-deny below back into a default-allow,
 * which is the exact hole this was written to close. (A unit test caught that on the first
 * cut of this file — keep it exact.)
 */
const APP_ROOT = "/app";

/**
 * Prefix match anchored on a path segment: exact, or the prefix followed by "/".
 *
 * A bare `startsWith` would let "/app/code" gate "/app/codex", and "/app/docs" gate a
 * future "/app/docs-archive" — the same class of bug `isPublicApiPath` already guards
 * against on the API side.
 */
export function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

/** The module permission an /app path requires, or null if it needs none. */
export function moduleForPath(pathname: string): string | null {
  for (const entry of MODULE_PATHS) {
    if (matchesPrefix(pathname, entry.prefix)) return entry.module;
  }
  return null;
}

export function hasModuleAccess(
  pathname: string,
  permissions: string[],
  role?: string | null,
): boolean {
  // ⚠️ The internal-only DENY is evaluated BEFORE the module grant, because a
  // restriction that a grant can overrule is not a restriction. `/app/pulse/embed`
  // matches MODULE_PATHS on `pulse`, so checking grants first would hand our own
  // public-widget configuration to any guest holding the Pulse module.
  if (INTERNAL_ONLY_PREFIXES.some((p) => matchesPrefix(pathname, p))) {
    if (isExternalRole(role)) return false;
  }

  // Not named `module` — Next forbids assigning that identifier (no-assign-module-variable).
  const required = moduleForPath(pathname);
  if (required) return permissions.includes(required);
  if (pathname === APP_ROOT) return true;
  if (UNGATED_APP_PREFIXES.some((p) => matchesPrefix(pathname, p))) return true;
  if (INTERNAL_ONLY_PREFIXES.some((p) => matchesPrefix(pathname, p))) {
    // `role` is optional so existing callers compile, and an ABSENT role is treated as
    // internal — every caller before GUEST existed was passing a staff account. An
    // external role is denied explicitly rather than by omission.
    return !isExternalRole(role);
  }
  // Default deny. An /app path that matched neither list is a page nobody chose to
  // expose — most likely one added without a MODULE_PATHS entry. Admins and Super Admins
  // never reach here (the caller short-circuits on role), so a missing entry shows up as
  // "developers can't open this", not as an outage.
  return false;
}
