import { customRoleBase, normalizeRoleSettings } from "@/lib/roles";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { ensureBaseRecords } from "@/server/bootstrap";
import { findActiveMembershipIn, findHomeMembership } from "@/server/auth/home-membership";
import { looksLikeApiKey } from "@/lib/api-key-token";
import { resolveApiKey } from "@/server/api-keys";
import { recordWorkspaceShadow } from "@/server/auth/request-workspace";
import { getRequestUser } from "@/server/auth/request-user";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { assertRequestUsable } from "@/server/workspaces/gate";
import { supportMembership, supportViewForRequest } from "@/server/support-access/session";
import { SUPPORT_READ_ONLY_MESSAGE, supportViewAllows } from "@/lib/support-access";
import { allowedDocTypes } from "@/lib/templates";
import { resolveWorkspaceModules, workspaceAllowsPath } from "@/lib/workspace-modules";
import type { DocumentType } from "@/types/proposal";
import {
  isAtLeast,
  isSuperAdmin,
  normalizeMatrix,
  normalizeOverrides,
  resolveEffectivePermissions, isExternalRole } from "@/types/auth";

export type EffectiveUser = {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  role: string;
  permissions: string[];
  workspaceId: string;
  membershipId: string;
  /** Set only while a Super Admin previews as this person ("view as"): the Super Admin's id.
   *  Everything is still gated as the previewed person; this only records who is looking. */
  previewedBy?: string;
  /** Set only while a platform admin has a support view of this business open (§420): the
   *  grant it rests on. The caller is then a read-only Admin of a business they don't belong to. */
  supportGrantId?: string;
};

export class UnauthorizedError extends Error {
  status = 401;
  constructor(message = "Unauthorized") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

/**
 * "We know exactly who you are, and you no longer have access."
 *
 * ⚠️ **This must never be mapped to `null`, and that is the whole reason it exists.**
 * `UnauthorizedError` means "no identity at all" — which `getEffectiveUserOrNull`
 * turns into `null`, and `null` is how a trusted workspace-API-key integration is
 * represented: `assertCan(null, …)` passes, `requireAuthedUserOrDefault` resolves
 * it as the workspace owner. That is correct for a server-to-server caller.
 *
 * It was catastrophic for a removed member. They still had a valid
 * `@gitwork.co.uk` Google sign-in, so they arrived WITH an identity but no
 * membership; that threw `UnauthorizedError`, became `null`, and every one of the
 * ~180 routes using that pattern treated them as a full-access caller — and three
 * as the owner. Removing someone gave them more access than they had before.
 *
 * So: an identity we resolved and refused is a different outcome, it is a 403,
 * and nothing swallows it.
 */
export class RevokedAccessError extends Error {
  status = 403;
  constructor(message = "Your access to this workspace has been removed.") {
    super(message);
    this.name = "RevokedAccessError";
  }
}

/**
 * "You may not see this, and you do not get to learn that it exists."
 *
 * Used where the resource id is the thing being probed — a scan id, a token. A 403
 * confirms the row is real, which for an enumerable id is the disclosure itself.
 * `fromError` already maps `status` onto the response.
 */
export class NotFoundError extends Error {
  status = 404;
  constructor(message = "Not found") {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ForbiddenError extends Error {
  status = 403;
  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

/**
 * Refuse a request to a path whose module the workspace doesn't have (`modules` null means
 * unrestricted). The same rule the middleware applies to browser sessions
 * (src/lib/workspace-modules.ts), for callers the middleware doesn't gate.
 */
export function assertWorkspaceAllowsRequest(req: Request, modules: readonly string[] | null): void {
  if (modules == null) return;
  let pathname: string;
  try {
    pathname = new URL(req.url).pathname;
  } catch {
    return;
  }
  if (!workspaceAllowsPath(pathname, modules)) {
    throw new ForbiddenError("This workspace doesn't have that module.");
  }
}

// Resolve the authenticated user for an API route. Bridges:
//   • Mobile JWT path (headers set by middleware after verifyMobileToken)
//   • Web NextAuth session
//
// Looks up the user's WorkspaceMember for the default workspace so callers
// get role + permissions + workspaceId in one go. Throws UnauthorizedError
// when no identity can be resolved — route handlers catch via fromError.
export async function requireAuthedUser(req: Request): Promise<EffectiveUser> {
  let userIdOrEmail: { id?: string; email?: string } = {};
  // The workspace the caller's token names. Sessions and mobile tokens prefer it
  // (home-membership.ts); an API key is bound to it.
  let claimedWorkspace: { id: string | null | undefined; via: "session" | "mobile" | "apikey" } = {
    id: null,
    via: "session",
  };

  // A workspace API key (src/server/api-keys.ts). Any failure is a REFUSAL: an unusable key must
  // never become "no identity", which is how the trusted env API_KEY is represented.
  const authHeader = req.headers.get("authorization");
  const presented = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const mobileUser = looksLikeApiKey(presented) ? null : getRequestUser(req);
  if (looksLikeApiKey(presented)) {
    const key = await resolveApiKey(presented);
    if (!key) throw new RevokedAccessError();
    userIdOrEmail = { id: key.userId };
    claimedWorkspace = { id: key.workspaceId, via: "apikey" };
  } else if (mobileUser) {
    userIdOrEmail = { id: mobileUser.id, email: mobileUser.email };
    claimedWorkspace = { id: mobileUser.workspaceId, via: "mobile" };
  } else {
    const session = await auth();
    const sessionUser = session?.user;
    if (sessionUser?.id || sessionUser?.email) {
      userIdOrEmail = {
        id: sessionUser.id ?? undefined,
        email: sessionUser.email ?? undefined,
      };
      claimedWorkspace = { id: sessionUser.workspaceId, via: "session" };
    }
  }

  if (!userIdOrEmail.id && !userIdOrEmail.email) {
    throw new UnauthorizedError();
  }

  const dbUser = await prisma.user.findFirst({
    where: userIdOrEmail.id
      ? { id: userIdOrEmail.id }
      : { email: userIdOrEmail.email! },
    select: { id: true, email: true, name: true, avatarUrl: true },
  });

  // ⚠️ From here on the caller HAS an identity. Every refusal below is therefore a
  // RevokedAccessError, never an UnauthorizedError — see that class for why the
  // difference decides whether the caller ends up with no access or with all of it.
  if (!dbUser) {
    // A session or mobile token for a user that no longer exists.
    throw new RevokedAccessError();
  }
  // The workspace the token names, while that membership is still active; else Gitwork, else
  // the oldest active one (src/server/auth/home-membership.ts). Archived rows are never chosen,
  // and this is read per request, so archiving someone takes effect on their very next call.
  // A support view (§420): a platform admin looking at a business with its consent. Browser
  // sessions only, checked against its grant on every request; null for everyone else.
  const support = claimedWorkspace.via === "session" ? await supportViewForRequest(req, dbUser.id) : null;
  const membership = support
    ? supportMembership(support)
    : claimedWorkspace.via === "apikey" && claimedWorkspace.id
      ? await findActiveMembershipIn(dbUser.id, claimedWorkspace.id)
      : await findHomeMembership(dbUser.id, claimedWorkspace.id);
  if (!membership) {
    // Removed or archived everywhere (or a pre-archive removal that deleted the row).
    throw new RevokedAccessError();
  }
  // The middleware checks the workspace's modules for browser sessions only. An API key or a
  // mobile token reaches the route without that gate, so it is checked here: a business without
  // Pulse can't reach /api/pulse with its key either. Gitwork is unrestricted, so this never
  // refuses it (§270).
  if (claimedWorkspace.via !== "session" || support) {
    assertWorkspaceAllowsRequest(req, resolveWorkspaceModules(membership.workspace));
  }
  // A support view reads and never writes (§420). The middleware refuses the same writes first;
  // this covers anything that reaches a route another way.
  if (support) assertSupportViewAllows(req);
  // Resolve effective permissions LIVE from the role matrix + this member's
  // overrides — independent of the cached `permissions` column and the JWT. This
  // makes every server-side check (the can* helpers below, field gating) correct
  // the instant a Super Admin edits the matrix, with no re-login and no dependence
  // on migration timing.
  const matrix = normalizeMatrix(membership.workspace?.rolePermissions);
  const overrides = normalizeOverrides(membership.permissionOverrides);
  const permissions = resolveEffectivePermissions(
    membership.role,
    matrix,
    overrides,
    customRoleBase(normalizeRoleSettings(membership.workspace?.roleSettings), membership.customRole),
  );

  const real: EffectiveUser = {
    id: dbUser.id,
    email: dbUser.email,
    name: dbUser.name,
    avatarUrl: dbUser.avatarUrl,
    role: membership.role,
    permissions,
    workspaceId: membership.workspaceId,
    membershipId: membership.id,
    ...(support ? { supportGrantId: support.grant.id } : {}),
  };

  // Shadow mode: compare, never decide. The request is served `real.workspaceId` either way.
  // A support view is served another business on purpose, so it isn't a mismatch worth recording.
  if (!support) recordWorkspaceShadow({
    userId: dbUser.id,
    claimed: claimedWorkspace.id,
    served: membership.workspaceId,
    via: claimedWorkspace.via,
  });

  // The workspace gate (§368, src/server/workspaces/gate.ts), for every caller that comes through
  // here: a browser session, the iOS app and a workspace API key alike. A suspended business is
  // refused outright; a lapsed trial or unpaid one is read-only (§272). Gitwork, and every
  // complimentary workspace, return on the rule's first lines.
  assertRequestUsable(req, membership.workspace, claimedWorkspace.via === "mobile");

  return applyViewAs(req, real);
}

/** 403 for a write made from a support view (§420). Reads, and the view's own controls, pass. */
export function assertSupportViewAllows(req: Request): void {
  let pathname = "";
  try {
    pathname = new URL(req.url).pathname;
  } catch {
    // An unreadable URL is refused below unless the method is a read.
  }
  if (!supportViewAllows(req.method, pathname)) throw new ForbiddenError(SUPPORT_READ_ONLY_MESSAGE);
}

/**
 * "View as" preview — server side. A Super Admin can preview the platform AS a
 * specific teammate; the web client sends their user id in `x-view-as-user`. When
 * that header is present AND the real caller is a Super Admin, resolve the
 * effective user to the *target* member (same workspace) so every scope/gate —
 * assignedClientIds, financials, seeAllClients, etc. — reflects what that person
 * would actually see. Ignored (returns the real user) for anyone who isn't a
 * Super Admin, an unknown target, or a target outside the workspace, so it can
 * never be used for privilege escalation. "Exit preview" simply stops sending the
 * header. NOTE: this swaps the *whole* effective user, so a write performed while
 * previewing is attributed to (and gated as) the target teammate.
 */
async function applyViewAs(req: Request, real: EffectiveUser): Promise<EffectiveUser> {
  const targetUserId = req.headers.get("x-view-as-user");
  if (!targetUserId || targetUserId === real.id || !isSuperAdmin(real.role)) return real;

  const member = await prisma.workspaceMember.findFirst({
    // An archived member cannot be previewed: "view as" swaps the WHOLE effective
    // user, so a write made while previewing would be attributed to someone who
    // no longer works here.
    where: { workspaceId: real.workspaceId, userId: targetUserId, ...ACTIVE_MEMBER },
    include: {
      user: { select: { id: true, email: true, name: true, avatarUrl: true } },
      workspace: { select: { rolePermissions: true, roleSettings: true } },
    },
  });
  if (!member) return real;

  const matrix = normalizeMatrix(member.workspace?.rolePermissions);
  const overrides = normalizeOverrides(member.permissionOverrides);
  const permissions = resolveEffectivePermissions(
    member.role,
    matrix,
    overrides,
    customRoleBase(normalizeRoleSettings(member.workspace?.roleSettings), member.customRole),
  );

  return {
    id: member.user.id,
    email: member.user.email,
    name: member.user.name,
    avatarUrl: member.user.avatarUrl,
    role: member.role,
    permissions,
    workspaceId: member.workspaceId,
    membershipId: member.id,
    previewedBy: real.id,
  };
}

// All permission checks below follow one rule: SUPER_ADMIN bypasses; everyone else
// (including ADMIN) is governed by their resolved permissions, which come from the
// role matrix + per-person overrides. The default matrix grants ADMIN everything,
// so admins keep full access out of the box — but a Super Admin can now narrow any
// role, including Admin, via the Roles & Permissions matrix.
/**
 * Like requireAuthedUser but returns null instead of throwing when no per-user
 * identity can be resolved (e.g. an external API_KEY-only call with no session or
 * mobile JWT). Lets read routes apply field gating when a user is known, while
 * still serving trusted workspace-key callers.
 */
export async function getEffectiveUserOrNull(req: Request): Promise<EffectiveUser | null> {
  try {
    return await requireAuthedUser(req);
  } catch (error) {
    // ⚠️ ONLY "there is no identity here" becomes null. This used to be a bare
    // `catch { return null }`, which had two consequences, both fail-OPEN:
    //   1. A removed/archived member — who has an identity — came back as null,
    //      i.e. as a trusted full-access caller. (RevokedAccessError, above.)
    //   2. Any transient failure (a database blip mid-lookup) also came back as
    //      null, so an error granted access instead of denying it.
    // Anything other than a genuine no-identity refusal now propagates and the
    // route's `fromError` turns it into a 403/500 — closed, not open.
    if (error instanceof UnauthorizedError) return null;
    throw error;
  }
}

/**
 * Like requireAuthedUser, but for single-operator / legacy-bearer mobile callers:
 * when no per-user identity resolves — i.e. the app sent the shared workspace
 * bearer (API_KEY) rather than a per-user Foundry mobile JWT — fall back to the
 * default workspace owner instead of throwing 401. This keeps self-service
 * features (Backstage expenses) working today, while preserving correct
 * attribution the moment a real mobile JWT IS present (this only changes the
 * otherwise-401 "no identity" case, never an authenticated one).
 *
 * Use for per-user self-service routes. Do NOT use where a specific privilege
 * must be proven (approvals) — those keep strict requireAuthedUser + assert*.
 */
export async function requireAuthedUserOrDefault(req: Request): Promise<EffectiveUser> {
  const resolved = await getEffectiveUserOrNull(req);
  if (resolved) return resolved;

  const { workspace, user } = await ensureBaseRecords();
  const membership = await prisma.workspaceMember.findFirst({
    where: { workspaceId: workspace.id, userId: user.id },
    include: { workspace: { select: { rolePermissions: true, roleSettings: true } } },
  });
  if (!membership) throw new UnauthorizedError();

  const matrix = normalizeMatrix(membership.workspace?.rolePermissions);
  const overrides = normalizeOverrides(membership.permissionOverrides);
  const permissions = resolveEffectivePermissions(
    membership.role,
    matrix,
    overrides,
    customRoleBase(normalizeRoleSettings(membership.workspace?.roleSettings), membership.customRole),
  );

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    role: membership.role,
    permissions,
    workspaceId: workspace.id,
    membershipId: membership.id,
  };
}

/**
 * May this user TRIGGER fresh AI generation (which spends tokens)? This is the single
 * cost gate for every generative AI route in Foundry — Docs authoring, Care drafts +
 * report narratives, meeting/Slack summaries, brief analysis, Pulse scans + discovery.
 *
 * Admin + Super Admin always pass (role tier — robust even if a stored role matrix
 * snapshot predates the `ai.generate` perm). Staff/Developers pass only when explicitly
 * granted `ai.generate` per person. Non-holders can still READ cached AI output; they
 * just can't pay for new generation.
 *
 * EXCEPTION: fetching Scribe meeting notes is intentionally NOT gated by this — it's the
 * one AI action developers keep — so its route uses client-access checks, not this.
 */
export function canGenerateAi(user: EffectiveUser): boolean {
  return isAtLeast(user.role, "ADMIN") || user.permissions.includes("ai.generate");
}

/**
 * Whether a caller may compute a fresh AI response. Trusted API_KEY / legacy-bearer callers
 * (no per-user identity → null) may compute, matching the assertCan convention; a signed-in
 * user must hold canGenerateAi. Non-computers are served cached output only.
 */
export function canComputeAiFor(user: EffectiveUser | null): boolean {
  return !user || canGenerateAi(user);
}

export function canApproveBackstage(user: EffectiveUser): boolean {
  return isSuperAdmin(user.role) || user.permissions.includes("backstage.approve");
}

export function assertCanApproveBackstage(user: EffectiveUser): void {
  if (!canApproveBackstage(user)) {
    throw new ForbiddenError("Backstage approval permission required");
  }
}

// Expenses: Super Admins, plus whoever holds `backstage.expenses` (granted per person,
// never by role; first Siân, Nov 2026). Everyone else's Backstage is leave + holidays
// + availability only.
export function canManageExpenses(user: EffectiveUser): boolean {
  return isSuperAdmin(user.role) || user.permissions.includes("backstage.expenses");
}

/**
 * May see, edit or decide on someone else's expense. Deliberately its own question, not
 * `canApproveBackstage`: approving leave and handling money are separate grants, so an
 * Admin who approves leave does not thereby see the ledger.
 */
export function canReviewExpenses(user: EffectiveUser): boolean {
  return canManageExpenses(user);
}

/**
 * May view + operate the daily roll-up (roster, daily-updates push, broadcast).
 * Admins monitor it; the DevOps lead (explicit `tasks.publish`) drives it. The
 * lead-only "Publish roll-up" button is additionally gated client-side to
 * non-admins, so admins get a monitor-first view without that CTA.
 */
export function canPublishTaskRollup(user: EffectiveUser): boolean {
  return isAtLeast(user.role, "ADMIN") || user.permissions.includes("tasks.publish");
}

export function assertCanPublishTaskRollup(user: EffectiveUser): void {
  if (!canPublishTaskRollup(user)) {
    throw new ForbiddenError("Task roll-up publish permission required");
  }
}

/**
 * Does this user see every client, or only the ones they're explicitly assigned?
 * Holders of the `seeAllClients` flag (and Super Admins) see all; restricted
 * developers are scoped to their ClientAssignment rows.
 */
export function canSeeAllClients(user: EffectiveUser): boolean {
  return isSuperAdmin(user.role) || user.permissions.includes("seeAllClients");
}

// ── Field-level visibility ──────────────────────────────────────────────────
// Granular, per-product data gates. Enforced server-side (the value is blanked in
// the response), so toggling them in the matrix takes effect without a re-login.

/** Candidate hourly rate + tier rate defaults inside Code. Off for developer accounts. */
export function canViewRates(user: EffectiveUser): boolean {
  return isSuperAdmin(user.role) || user.permissions.includes("code.viewRates");
}

/** Cost line-item totals and margins on the proposal Costing breakdown (Docs). */
export function canViewCosts(user: EffectiveUser): boolean {
  return isSuperAdmin(user.role) || user.permissions.includes("docs.viewCosts");
}

/** The Rate Card (people + day rates) and the day rates pulled into proposal costing. */
export function canViewRateCard(user: EffectiveUser): boolean {
  return isSuperAdmin(user.role) || user.permissions.includes("rateCard.view");
}

/** Monthly dev cost + working-days figures on Portal client cards. Off for everyone
 *  except Super Admins (always) and members explicitly granted it (e.g. Syed). */
export function canViewClientFinancials(user: EffectiveUser): boolean {
  return isSuperAdmin(user.role) || user.permissions.includes("clients.viewFinancials");
}

/** Whether the user may see the admin document types (proposals + contracts). Off for developers
 *  by default → they're scoped to the lightweight types. */
export function canViewAdminDocTypes(user: EffectiveUser): boolean {
  return isSuperAdmin(user.role) || user.permissions.includes("docs.viewAdminTypes");
}

/** The document types this user may list, open, or create. Null user (API-key/server) → all. */
export function allowedDocTypesForUser(user: EffectiveUser | null): DocumentType[] {
  if (!user) return allowedDocTypes(true);
  return allowedDocTypes(canViewAdminDocTypes(user));
}

// ── Action-level (view vs manage + high-risk) ────────────────────────────────
// Each gates the write surface of a product. Without the `*.manage` permission a
// member can still open the module (view) but not create/edit/delete. High-risk
// actions (such as public sharing) default to Admin-only. Enforced on the
// mutation routes — read paths stay open to anyone with the module.

function can(user: EffectiveUser, id: string): boolean {
  return isSuperAdmin(user.role) || user.permissions.includes(id);
}

/** Use Studio, including the templates saved in it. The same `studio` permission the page uses. */
export function canUseStudio(user: EffectiveUser): boolean {
  return can(user, "studio");
}

/** Create and delete Pulse scans. */
export function canManagePulse(user: EffectiveUser): boolean {
  return can(user, "pulse.manage");
}
/**
 * Strike or withdraw a Countermark attestation (Provenance).
 *
 * Separate from the `provenance` module permission on purpose: reading the register is a
 * different act from certifying. Issuing puts the workspace's name to a claim a client,
 * insurer or acquirer relies on, and the issuer's name goes on the certificate — so it is
 * a high-risk action permission that has to be granted deliberately.
 */
export function canIssueCountermark(user: EffectiveUser): boolean {
  return can(user, "provenance.issue");
}
/**
 * Read the workspace's Pulse check configuration (Settings → Checks).
 *
 * Deliberately the SAME matrix permission the settings page itself gates that section on
 * (`settings.agents`), not `assertAtLeastAdmin`. A Super Admin can grant that section to a
 * staff member or developer, and an API gate stricter than the page it serves would render
 * as a broken panel for exactly the people the grant was made for. Writing is a separate,
 * stricter act — POST and DELETE stay admin-only, so a granted reader can look and not touch.
 */
export function canViewCheckConfig(user: EffectiveUser): boolean {
  return can(user, "settings.agents");
}
/**
 * The Monitors page: every client's uptime status. Deliberately NOT scoped to assigned
 * clients — watching every service is the job this permission is granted for. It shows
 * monitor names, targets and status only; opening a client still needs client access.
 */
export function canViewMonitors(user: EffectiveUser): boolean {
  return can(user, "monitors");
}
/** See the Staff roster (the `codeclear` module — the id predates the rename). */
export function canViewStaff(user: EffectiveUser): boolean {
  return can(user, "codeclear");
}
/** HR: employment details, suppliers and the HR access log (docs/hr-platform.md). */
export function canManageHr(user: EffectiveUser): boolean {
  return can(user, "hr.manage");
}
/**
 * Add someone to Staff and edit their details (job title, department, type, start date,
 * manager, preferred name, pronouns): whoever edits staff records, or HR (§402). HR runs
 * employee records, so it mustn't depend on a developer-hiring permission. Marking someone a
 * developer and removing a GitHub handle stay `code.manage` (canManageCode).
 */
export function canEditStaffDirectory(user: EffectiveUser): boolean {
  return canManageCode(user) || canManageHr(user);
}
/** HR: the sensitive tier of a person record (date of birth, address, NI, ID, emergency contacts). */
export function canViewHrSensitive(user: EffectiveUser): boolean {
  return can(user, "hr.viewSensitive");
}
/** Add/edit/delete candidates + run analysis in Code. */
export function canManageCode(user: EffectiveUser): boolean {
  return can(user, "code.manage");
}
/** Access the DevSignal vetting pipeline. Admin/Super Admin only by default
 *  (feature perm, not code.manage) — grantable to Staff via the matrix. */
export function canManageDevSignal(user: EffectiveUser): boolean {
  return can(user, "devsignal");
}
/** Delete everything held on a candidate who asked for that. Admins only: it can't be undone. */
export function canEraseCandidateData(user: EffectiveUser): boolean {
  return canManageDevSignal(user) && isAtLeast(user.role, "ADMIN");
}
/** Edit scoring weights + view calibration. Super Admin ONLY — changing how
 *  every candidate is scored is a platform-owner action, not delegable. */
export function canCalibrateDevSignal(user: EffectiveUser): boolean {
  return isSuperAdmin(user.role);
}
/**
 * READ documents in Docs — the module grant, not the manage action.
 *
 * Deliberately weaker than `canManageDocs`: a developer who may read a SOW should not
 * need permission to delete one. It exists because `GET /api/proposals` had no check at
 * all, which was indistinguishable from "any colleague may read" until an account
 * existed that is not a colleague.
 */
export function canViewDocs(user: EffectiveUser): boolean {
  return can(user, "proposals");
}
/** Create/edit/delete documents in Docs. */
export function canManageDocs(user: EffectiveUser): boolean {
  return can(user, "docs.manage");
}
/**
 * The Press business suite (§337): the invoice, contract and letter templates, and the per-page
 * analytics of a Press share link. Admins and Super Admins only for now, by role rather than by a
 * grantable permission, until Foundry's wider roles land and say who else should have it.
 */
export function canUseBusinessSuite(user: EffectiveUser): boolean {
  return isAtLeast(user.role, "ADMIN");
}
/** Generate public share links for documents. High-risk. */
export function canShareDocs(user: EffectiveUser): boolean {
  return can(user, "docs.share");
}
/** Create/edit/delete clients in Portal. */
export function canManageClients(user: EffectiveUser): boolean {
  return can(user, "clients.manage");
}
/** Publish a public client timeline link. High-risk. */
export function canShareClientTimeline(user: EffectiveUser): boolean {
  return can(user, "clients.shareTimeline");
}
/**
 * Open Care, read a conversation, reply to it, and triage it — close, snooze, assign, set
 * status or priority, add a note, mark it read.
 *
 * ⚠️ Triage used to sit behind `support.manage`, whose label is "Connect channels and edit
 * workflow rules". So a DEVELOPER — who holds `support`, the permission labelled "Open Care and
 * answer conversations" — could send a reply and then not close the thread they had just
 * answered, could not assign it to anyone, and could not even mark it read (the mark-read write
 * is skipped client-side for exactly this reason, so their rows stayed bold for ever). The
 * keyboard triage, the checkbox column and the bulk bar that were built to let someone burn a
 * queue down were invisible to the largest role on the platform. The two gates now mean what
 * their labels say.
 */
export function canUseSupport(user: EffectiveUser): boolean {
  return can(user, "support");
}
/** Connect/disconnect channels, edit workflow rules, add a client, clear a backlog. Setup. */
export function canManageSupport(user: EffectiveUser): boolean {
  return can(user, "support.manage");
}
/**
 * View + create + run studies. The Study research tool lives under Pulse and is gated by the
 * admin-only `study` feature permission (default-off; Admins hold all ids, Super Admins bypass),
 * so view and manage collapse to one gate.
 */
export function canManageStudy(user: EffectiveUser): boolean {
  return can(user, "study");
}
/**
 * Super Admin only: the Curator (the agent that maintains the Starters library) and the MCP's
 * starter tools. The library itself is `canUseStarters` / `canEditStarters` (§289).
 */
export function canManageStarters(user: EffectiveUser): boolean {
  return isSuperAdmin(user.role);
}
/**
 * Open the Starters library, read a starter, copy and download it (§289). Everyone inside the
 * business; never a guest, whose access is only what's switched on for them.
 */
export function canUseStarters(user: EffectiveUser): boolean {
  return !isExternalRole(user.role);
}
/**
 * Add, edit, duplicate, adopt and delete starters and recipes: the grantable `starters.manage`
 * (Settings → Roles), and always a Super Admin (§289).
 */
export function canEditStarters(user: EffectiveUser): boolean {
  return isSuperAdmin(user.role) || (!isExternalRole(user.role) && user.permissions.includes("starters.manage"));
}
/**
 * Read the Handbook's published articles: everyone inside the business, never a guest. Drafts and
 * archived articles are for the people who can write (canManageHandbook), and the API filters them.
 */
export function canReadHandbook(user: EffectiveUser): boolean {
  return !isExternalRole(user.role);
}
/**
 * Create / edit / delete Handbook articles, and see drafts and archived ones. **Admin + Super
 * Admin only.** Role-gated, not a grantable feature perm, so it can't be handed to a developer by
 * accident; ask explicitly to build dev-editing.
 */
export function canManageHandbook(user: EffectiveUser): boolean {
  return isAtLeast(user.role, "ADMIN");
}
/**
 * Authorize Claude (or any MCP client) to act on the user's behalf. This is the
 * real gate for the whole MCP/OAuth flow — the consent screen, the authorize
 * endpoint, and the self-service settings panel all check it. Admins hold it by
 * default (ALL_PERMISSION_IDS); grant it to Staff/Developers via the matrix.
 */
export function canConnectMcp(user: EffectiveUser): boolean {
  return can(user, "mcp.connect");
}

/**
 * Gate a mutation route by an action permission. No-ops for trusted API_KEY-only
 * callers (no per-user identity) — same convention as the field gates — and throws
 * ForbiddenError for a signed-in user who lacks it.
 */
export function assertCan(user: EffectiveUser | null, check: (u: EffectiveUser) => boolean, label: string): void {
  if (user && !check(user)) {
    throw new ForbiddenError(`You don't have permission to ${label}.`);
  }
}

/**
 * Role-tier gates for workspace-config + dev/maintenance routes. Same convention as
 * assertCan: a signed-in user below the bar is rejected; a trusted API_KEY-only caller
 * (no per-user identity → null) passes, so external/server integrations keep working.
 */
/**
 * Refuse a caller who is not a member of Gitwork.
 *
 * ⚠️ This exists because "authed" stopped meaning "a colleague". Every account used to
 * be an @gitwork.co.uk Google sign-in, so a route that merely required a session was
 * implicitly internal — and several were written that way, with a comment saying
 * "authed" and nothing else. `GET /api/pulse/leads` returned every captured lead email
 * to anyone with a session, which a GUEST now has.
 *
 * Use it on anything that returns data about GITWORK rather than about the caller:
 * workspace-wide roll-ups, our own marketing config, captured leads.
 *
 * A null user passes, matching `assertAtLeastAdmin` — an identity-less caller is the
 * workspace API_KEY (server integrations and cron), not a guest with a browser.
 */
export function assertInternal(user: EffectiveUser | null): void {
  if (user && isExternalRole(user.role)) {
    throw new ForbiddenError("This is only available to the Gitwork team.");
  }
}

export function assertAtLeastAdmin(user: EffectiveUser | null): void {
  if (user && !isAtLeast(user.role, "ADMIN")) {
    throw new ForbiddenError("Admin access required.");
  }
}

/**
 * Strict Super Admin gate. Takes a NON-NULL user, so the caller has to have resolved a
 * real identity first — `requireAuthedUser(req)` is the way (it throws on an anonymous
 * caller, and its return type is non-null, so this composes without a cast).
 *
 * The non-null parameter type is the point. This used to accept `EffectiveUser | null`
 * and pass a null caller straight through, which meant "Super Admin only" actually read
 * "Super Admin, **or anyone holding the workspace API_KEY**" — true by design for server
 * integrations, but invisible at the call site and easy to inherit by copy-paste. Callers
 * that genuinely want the lenient behaviour now say so by name:
 * `assertSuperAdminOrApiKey`. Passing a possibly-null user here is a compile error.
 */
export function assertSuperAdmin(user: EffectiveUser): void {
  if (!isSuperAdmin(user.role)) {
    throw new ForbiddenError("Super Admin access required.");
  }
}

/**
 * Lenient Super Admin gate — same convention as assertCan / assertAtLeastAdmin: a
 * signed-in user below the bar is rejected, but a trusted API_KEY-only caller (no
 * per-user identity → null) passes.
 *
 * Use this ONLY where an unattended server integration legitimately needs the route:
 * today that is the `/api/dev/seed-*` demo-seed one-shots. For anything a person reaches
 * through the UI, resolve the user with `requireAuthedUser` and use `assertSuperAdmin`.
 */
export function assertSuperAdminOrApiKey(user: EffectiveUser | null): void {
  if (user) assertSuperAdmin(user);
}
