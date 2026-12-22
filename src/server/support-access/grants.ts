/**
 * Support access a business gives Foundry (CLAUDE.md §420): granted and revoked by the business's
 * own Super Admins in Settings → Privacy & data → Support, never for Gitwork's own workspace.
 * While a grant is live, a platform admin can open a read-only support view of the business
 * (src/server/support-access/session.ts). One live grant at a time: a new one replaces it.
 */

import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { isSuperAdmin } from "@/types/auth";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";
import { GRANT_REASON_MAX, SupportAccessError, grantExpiry, grantIsLive, type GrantChoice } from "@/lib/support-access";
import type { SupportAccessState, SupportGrantView } from "@/lib/business-types";

interface Caller {
  id: string;
  role: string;
  workspaceId: string;
  supportGrantId?: string;
  previewedBy?: string;
}

/** The business's own Super Admin, in their own business, and not Gitwork. */
async function assertBusinessSuperAdmin(caller: Caller): Promise<{ id: string; slug: string }> {
  if (caller.supportGrantId) throw new SupportAccessError("Support can't change support access.", 403);
  if (caller.previewedBy || !isSuperAdmin(caller.role)) {
    throw new SupportAccessError("Only a Super Admin can give or take back support access.", 403);
  }
  const ws = await prisma.workspace.findUnique({ where: { id: caller.workspaceId }, select: { id: true, slug: true } });
  if (!ws) throw new SupportAccessError("Business not found", 404);
  if (ws.slug === HOME_WORKSPACE_SLUG) throw new SupportAccessError("Gitwork's own workspace has no support access.", 403);
  return ws;
}

function view(
  g: { id: string; createdAt: Date; expiresAt: Date; revokedAt: Date | null; reason: string | null; grantedById: string },
  names: Map<string, string>,
  now: Date,
): SupportGrantView {
  return {
    id: g.id,
    createdAt: g.createdAt.toISOString(),
    expiresAt: g.expiresAt.toISOString(),
    revokedAt: g.revokedAt?.toISOString() ?? null,
    reason: g.reason,
    grantedByName: names.get(g.grantedById) ?? "Someone who has left",
    live: grantIsLive(g, now),
  };
}

/** What Settings → Support shows: the live grant, earlier ones, and the access log. */
export async function supportAccessState(workspaceId: string, now: Date = new Date()): Promise<SupportAccessState> {
  const grants = await prisma.supportGrant.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, createdAt: true, expiresAt: true, revokedAt: true, reason: true, grantedById: true },
  });
  const log = await prisma.auditLog.findMany({
    where: { workspaceId, action: { startsWith: "support.access." } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, action: true, createdAt: true, target: true, actor: { select: { name: true, email: true } } },
  });
  const ids = [...new Set(grants.map((g) => g.grantedById))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : [];
  const names = new Map(users.map((u) => [u.id, u.name ?? u.email]));
  const views = grants.map((g) => view(g, names, now));
  return {
    active: views.find((g) => g.live) ?? null,
    history: views,
    log: log.map((l) => ({
      id: l.id,
      action: l.action,
      actorName: l.actor?.name ?? l.actor?.email ?? "Someone",
      createdAt: l.createdAt.toISOString(),
      target: l.target,
    })),
  };
}

export async function grantSupportAccess(
  caller: Caller,
  input: { choice: GrantChoice; customUntil?: string | null; reason?: string | null },
  now: Date = new Date(),
): Promise<SupportAccessState> {
  const ws = await assertBusinessSuperAdmin(caller);
  const expiresAt = grantExpiry(input.choice, input.customUntil, now);
  const reason = (input.reason ?? "").trim().replace(/\s+/g, " ").slice(0, GRANT_REASON_MAX) || null;
  // One live grant at a time: the new one replaces whatever is live.
  await prisma.supportGrant.updateMany({
    where: { workspaceId: ws.id, revokedAt: null, expiresAt: { gt: now } },
    data: { revokedAt: now, revokedById: caller.id },
  });
  const grant = await prisma.supportGrant.create({
    data: { workspaceId: ws.id, grantedById: caller.id, reason, expiresAt },
    select: { id: true },
  });
  await recordAuditEntry({
    workspaceId: ws.id,
    actorId: caller.id,
    action: "support.access.granted",
    target: `grant.${grant.id}`,
    after: { expiresAt: expiresAt.toISOString(), reason },
  });
  return supportAccessState(ws.id, now);
}

/** End every live grant now. Any support view open on it ends on its next request. */
export async function revokeSupportAccess(caller: Caller, now: Date = new Date()): Promise<SupportAccessState> {
  const ws = await assertBusinessSuperAdmin(caller);
  const live = await prisma.supportGrant.findMany({
    where: { workspaceId: ws.id, revokedAt: null, expiresAt: { gt: now } },
    select: { id: true },
  });
  if (live.length) {
    await prisma.supportGrant.updateMany({
      where: { id: { in: live.map((g) => g.id) } },
      data: { revokedAt: now, revokedById: caller.id },
    });
    for (const g of live) {
      await recordAuditEntry({ workspaceId: ws.id, actorId: caller.id, action: "support.access.revoked", target: `grant.${g.id}` });
    }
  }
  return supportAccessState(ws.id, now);
}
