/**
 * Each role's HQ dashboard (§381): `Workspace.roleDashboards`, keyed by a built-in role id or
 * a custom role's key. Super Admins set them on Settings → Roles; HQ reads the viewer's own
 * through /api/account, and a previewing Admin reads them all through /api/roles.
 *
 * A layout only orders and hides HQ's blocks. It can never show someone what their
 * permissions don't allow, so storing one needs no access check beyond the Super Admin gate.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isBuiltInRoleId, normalizeRoleSettings } from "@/lib/roles";
import { normalizeLayout, normalizePersonalLayout, normalizeRoleDashboards, type HqLayout, type HqPersonalLayout } from "@/lib/hq-layout";

class DashboardError extends Error {
  status = 400;
}

export async function getRoleDashboards(workspaceId: string): Promise<Record<string, HqLayout>> {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { roleDashboards: true } });
  return normalizeRoleDashboards(ws?.roleDashboards);
}

/** The layout a member's role has, or null for Foundry's default. */
export function dashboardForRole(dashboards: Record<string, HqLayout>, role: string, customRole: string | null | undefined): HqLayout | null {
  return (customRole ? dashboards[customRole] : undefined) ?? dashboards[role] ?? null;
}

/**
 * Set (or with `layout: null`, clear) one role's dashboard. Refuses a key that isn't a role
 * of this business, and a layout with nothing on it.
 */
export async function setRoleDashboard(
  workspaceId: string,
  roleKey: string,
  layout: unknown,
): Promise<{ before: HqLayout | null; after: HqLayout | null }> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { roleDashboards: true, roleSettings: true },
  });
  if (!ws) throw new DashboardError("Workspace not found");
  const known =
    (isBuiltInRoleId(roleKey) && roleKey !== "GUEST") ||
    normalizeRoleSettings(ws.roleSettings).custom.some((c) => c.key === roleKey);
  if (!known) {
    const e = new DashboardError("That role isn't one of this business's.");
    e.status = 404;
    throw e;
  }
  const all = normalizeRoleDashboards(ws.roleDashboards);
  const before = all[roleKey] ?? null;
  let after: HqLayout | null = null;
  if (layout === null) {
    delete all[roleKey];
  } else {
    after = normalizeLayout(layout);
    if (!after) throw new DashboardError("Put at least one thing on the dashboard.");
    all[roleKey] = after;
  }
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { roleDashboards: Object.keys(all).length ? (all as unknown as Prisma.InputJsonValue) : Prisma.DbNull },
  });
  return { before, after };
}

/**
 * Set (or with `null`, clear) one person's own dashboard (§382). Their own membership only:
 * the route passes the caller's, never one from the request. Anything goes, since a layout
 * never grants access, except an empty one.
 */
export async function setMemberDashboard(
  membershipId: string,
  layout: unknown,
): Promise<{ before: HqPersonalLayout | null; after: HqPersonalLayout | null }> {
  const member = await prisma.workspaceMember.findUnique({ where: { id: membershipId }, select: { dashboardLayout: true } });
  if (!member) {
    const e = new DashboardError("Membership not found");
    e.status = 404;
    throw e;
  }
  const before = normalizePersonalLayout(member.dashboardLayout);
  let after: HqPersonalLayout | null = null;
  if (layout !== null) {
    after = normalizePersonalLayout(layout);
    if (!after) throw new DashboardError("Put at least one thing on your dashboard.");
  }
  await prisma.workspaceMember.update({
    where: { id: membershipId },
    data: { dashboardLayout: after ? (after as unknown as Prisma.InputJsonValue) : Prisma.DbNull },
  });
  return { before, after };
}
