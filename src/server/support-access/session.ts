/**
 * The support view (CLAUDE.md §420): a platform admin looking at a business, read-only, with the
 * business's consent.
 *
 * How it works, and why it is built this way:
 *
 *   - Which business a person is in is decided per request from their MEMBERSHIPS
 *     (src/server/auth/home-membership.ts). A platform admin is not a member of a customer's
 *     business, and must not become one: a membership row would show in the business's team,
 *     count as a seat, and outlive the visit.
 *   - So a support view is a signed, httpOnly cookie (`foundry_support`) naming the grant, the
 *     business and the platform admin. Two places read it, and only for a browser session:
 *     `requireAuthedUser` (every API route that resolves its caller) and `findSessionMembership`
 *     (every server page that does). Both get a membership-shaped answer for the business, as an
 *     ADMIN, instead of the platform admin's own Gitwork membership.
 *   - Every request checks the grant again, against the database: a revoked or expired grant, a
 *     suspended business, or a caller who is no longer a platform admin (or no longer an active
 *     member of Gitwork) ends the view on that very request, and the person is back in Gitwork.
 *   - Writes are refused twice: by the middleware for any /api write carrying the cookie (it
 *     only checks the cookie is THERE, so it can't be talked round), and by `requireAuthedUser`.
 *     The rule is `supportViewAllows` in src/lib/support-access.ts.
 *   - Gitwork's own workspace can never be the subject of a grant or a view.
 *
 * The JWT is never touched: the session still names Gitwork, so leaving (or the cookie expiring)
 * puts the person straight back where they were.
 */

import type { Prisma } from "@prisma/client";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { MEMBERSHIP_WORKSPACE_SELECT } from "@/server/auth/membership-select";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";
import { SUPPORT_COOKIE, SUPPORT_PAGE_VIEW_THROTTLE_MS, SupportAccessError } from "@/lib/support-access";
import { signToken, verifyToken } from "@/server/signed-token";
import { customRoleBase, normalizeRoleSettings } from "@/lib/roles";
import { normalizeMatrix, resolveEffectivePermissions } from "@/types/auth";
import { isPlatformAdminRecord } from "@/server/platform/admin-record";

/** The role a support view acts as: sees what an Admin sees, and can change nothing. */
export const SUPPORT_VIEW_ROLE = "ADMIN";

interface SupportCookie extends Record<string, unknown> {
  /** Grant id. */
  g: string;
  /** The platform admin's user id. */
  u: string;
  /** The business's workspace id. */
  w: string;
  /** When the view started (ms). */
  s: number;
}

const WORKSPACE_SELECT = { id: true, ...MEMBERSHIP_WORKSPACE_SELECT } as const satisfies Prisma.WorkspaceSelect;

type SupportWorkspace = { id: string; slug: string; name: string; suspendedAt: Date | null } & Record<string, unknown>;

export type SupportView =
  | { status: "live"; grant: { id: string; expiresAt: Date; createdAt: Date }; workspace: SupportWorkspace; startedAt: number }
  | { status: "ended"; reason: "expired" | "revoked" | "suspended" | "invalid"; workspaceId: string | null; grantId: string | null };

function parseCookieHeader(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === SUPPORT_COOKIE) return decodeURIComponent(part.slice(i + 1).trim()) || null;
  }
  return null;
}

/** Is this person a platform admin AND still an active member of Gitwork? Checked live. */
async function stillPlatformAdmin(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, isPlatformAdmin: true } });
  if (!isPlatformAdminRecord(user)) return false;
  const home = await prisma.workspaceMember.findFirst({
    where: { userId, archivedAt: null, workspace: { slug: HOME_WORKSPACE_SLUG } },
    select: { id: true },
  });
  return !!home;
}

/**
 * What a support cookie means right now, for this signed-in person. Null when there is no
 * cookie. Every check is against the database, on every call.
 */
export async function resolveSupportView(userId: string, token: string | null, now: Date = new Date()): Promise<SupportView | null> {
  if (!token) return null;
  const payload = verifyToken<SupportCookie>("support-view", token);
  const ended = (reason: Exclude<SupportView, { status: "live" }>["reason"]): SupportView => ({
    status: "ended",
    reason,
    workspaceId: typeof payload?.w === "string" ? payload.w : null,
    grantId: typeof payload?.g === "string" ? payload.g : null,
  });
  if (!payload || payload.u !== userId || typeof payload.g !== "string" || typeof payload.w !== "string") return ended("invalid");
  if (!(await stillPlatformAdmin(userId))) return ended("invalid");
  const grant = await prisma.supportGrant.findUnique({
    where: { id: payload.g },
    select: { id: true, workspaceId: true, expiresAt: true, revokedAt: true, createdAt: true },
  });
  if (!grant || grant.workspaceId !== payload.w) return ended("invalid");
  if (grant.revokedAt) return ended("revoked");
  if (grant.expiresAt.getTime() <= now.getTime()) return ended("expired");
  const workspace = (await prisma.workspace.findUnique({ where: { id: grant.workspaceId }, select: WORKSPACE_SELECT })) as SupportWorkspace | null;
  if (!workspace || workspace.slug === HOME_WORKSPACE_SLUG) return ended("invalid");
  if (workspace.suspendedAt) return ended("suspended");
  return { status: "live", grant: { id: grant.id, expiresAt: grant.expiresAt, createdAt: grant.createdAt }, workspace, startedAt: Number(payload.s) || 0 };
}

/**
 * The membership a live support view stands in for: the shape `findHomeMembership` returns, as an
 * ADMIN of the business with that role's permissions there. Its id is not a real row, on purpose.
 */
export function supportMembership(view: Extract<SupportView, { status: "live" }>) {
  const ws = view.workspace as SupportWorkspace & { rolePermissions?: unknown; roleSettings?: unknown };
  const permissions = resolveEffectivePermissions(
    SUPPORT_VIEW_ROLE,
    normalizeMatrix(ws.rolePermissions),
    { grant: [], revoke: [] },
    customRoleBase(normalizeRoleSettings(ws.roleSettings), null),
  );
  const { id: workspaceId, ...workspace } = ws;
  return {
    id: `support:${view.grant.id}`,
    workspaceId,
    role: SUPPORT_VIEW_ROLE,
    permissions,
    permissionOverrides: {},
    customRole: null as string | null,
    archivedAt: null as Date | null,
    createdAt: view.grant.createdAt,
    workspace: workspace as unknown as {
      slug: string;
      name: string;
      rolePermissions: unknown;
      roleSettings: unknown;
      modulesRestricted: boolean;
      enabledModules: string[];
      disabledModules: string[];
      billingStatus: string;
      trialEndsAt: Date | null;
      pastDueSince: Date | null;
      licensedUntil: Date | null;
      suspendedAt: Date | null;
      deletionScheduledFor: Date | null;
    },
    supportGrantId: view.grant.id,
  };
}

export type SupportMembership = ReturnType<typeof supportMembership>;

/** For `requireAuthedUser`: the live view this browser request carries, or null. */
export async function supportViewForRequest(req: Request, userId: string): Promise<Extract<SupportView, { status: "live" }> | null> {
  const token = parseCookieHeader(req.headers.get("cookie"));
  if (!token) return null;
  const view = await resolveSupportView(userId, token);
  return view?.status === "live" ? view : null;
}

async function cookieToken(): Promise<string | null> {
  try {
    return (await cookies()).get(SUPPORT_COOKIE)?.value ?? null;
  } catch {
    // Outside a request (a script, a test): there is no support view.
    return null;
  }
}

/** For `findSessionMembership` (server pages): the business's membership while a view is live, else null. */
export async function supportMembershipForPage(userId: string): Promise<SupportMembership | null> {
  const token = await cookieToken();
  if (!token) return null;
  const view = await resolveSupportView(userId, token);
  return view?.status === "live" ? supportMembership(view) : null;
}

/** For the /app layout's banner: the live view, an ended one still holding a cookie, or null. */
export async function supportViewForPage(userId: string | null): Promise<SupportView | null> {
  if (!userId) return null;
  return resolveSupportView(userId, await cookieToken());
}

export function supportCookieOptions(expiresAt: Date, now: Date = new Date()) {
  // An hour past the grant, so the server still sees the cookie after it ends and can say so
  // (and log the end) rather than the browser dropping it silently.
  const maxAge = Math.max(60, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000) + 3600);
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge };
}

/**
 * Start a support view of a business. Needs a live grant from the business; never Gitwork, never a
 * suspended business. Every caller has passed requirePlatformAdmin.
 */
export async function startSupportView(actor: { id: string }, workspaceId: string, now: Date = new Date()) {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, slug: true, name: true, suspendedAt: true } });
  if (!ws) throw new SupportAccessError("Business not found", 404);
  if (ws.slug === HOME_WORKSPACE_SLUG) throw new SupportAccessError("Gitwork's own workspace has no support view.", 403);
  if (ws.suspendedAt) throw new SupportAccessError("This business is suspended, so it can't be opened as support.", 409);
  const grant = await prisma.supportGrant.findFirst({
    where: { workspaceId, revokedAt: null, expiresAt: { gt: now } },
    orderBy: { expiresAt: "desc" },
    select: { id: true, expiresAt: true },
  });
  if (!grant) throw new SupportAccessError("This business hasn't given support access, or it has ended.", 403);
  const token = signToken("support-view", { g: grant.id, u: actor.id, w: workspaceId, s: now.getTime() } satisfies SupportCookie);
  await recordAuditEntry({
    workspaceId,
    actorId: actor.id,
    action: "support.access.started",
    target: `grant.${grant.id}`,
    after: { expiresAt: grant.expiresAt.toISOString() },
  });
  return { token, expiresAt: grant.expiresAt, cookie: supportCookieOptions(grant.expiresAt, now) };
}

/**
 * Record the end of a view (leaving, or found ended), in the business's log. Only for a cookie
 * this person really holds, signed for them.
 */
export async function recordSupportViewEnded(userId: string, token: string | null, reason: string): Promise<{ workspaceId: string | null }> {
  const payload = verifyToken<SupportCookie>("support-view", token);
  if (!payload || payload.u !== userId || typeof payload.w !== "string") return { workspaceId: null };
  const ws = await prisma.workspace.findUnique({ where: { id: payload.w }, select: { id: true } });
  if (ws) {
    await recordAuditEntry({
      workspaceId: payload.w,
      actorId: userId,
      action: "support.access.ended",
      target: `grant.${String(payload.g)}`,
      metadata: { reason },
    });
  }
  return { workspaceId: payload.w };
}

/** Pure: a page path worth logging, cut to something sane. Exported for tests. */
export function loggablePath(path: unknown): string | null {
  if (typeof path !== "string") return null;
  const clean = path.split(/[?#]/)[0].slice(0, 200);
  return /^\/app(\/|$)/.test(clean) ? clean : null;
}

/** One `support.access.viewed` per page per five minutes, in the business's log. */
export async function recordSupportPageView(userId: string, token: string | null, path: unknown, now: Date = new Date()): Promise<boolean> {
  const page = loggablePath(path);
  if (!page) return false;
  const view = await resolveSupportView(userId, token, now);
  if (view?.status !== "live") return false;
  const recent = await prisma.auditLog.findFirst({
    where: {
      workspaceId: view.workspace.id,
      actorId: userId,
      action: "support.access.viewed",
      target: page,
      createdAt: { gte: new Date(now.getTime() - SUPPORT_PAGE_VIEW_THROTTLE_MS) },
    },
    select: { id: true },
  });
  if (recent) return false;
  await recordAuditEntry({ workspaceId: view.workspace.id, actorId: userId, action: "support.access.viewed", target: page });
  return true;
}

export { parseCookieHeader as supportTokenFromCookieHeader };
