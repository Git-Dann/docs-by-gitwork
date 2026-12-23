import type { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";
import { prisma } from "@/lib/prisma";
import { newInviteToken } from "@/server/invite-token";
import {
  INVITE_REFUSAL_MESSAGE,
  inviteRefusal,
  inviteRole,
  normaliseEmail,
  type InviteRefusal,
} from "@/lib/invite-rules";
import { dispatchNotification } from "@/server/notifications";
import { DEFAULT_WORKSPACE_SLUG } from "@/server/proposals";
import { ForbiddenError } from "@/server/auth/effective-user";
import { getRoleSettings, recomputeMember } from "@/server/permissions";
import { activeCustomRole, resolveRoleAssignment } from "@/lib/roles";
import { queueSeatSync } from "@/server/billing/workspace-billing";
import { assertSeatAvailable, seatRefusal } from "@/server/billing/seats";
import { applyInviteDeveloperFlag } from "@/server/staff";
import { seedAccountUserWhere, isSeedAccount } from "@/server/seed-accounts";
import { isPlainEmailAddress } from "@/lib/email-domains";
import {
  PER_PERSON_PERMISSION_IDS,
  canManageRole,
  isSuperAdmin,
  normalizeOverrides,
  type PermissionOverrides,
  type RoleId,
} from "@/types/auth";
import {
  ACTIVE_MEMBER,
  ARCHIVE_RETENTION_DAYS,
  canRestore,
  daysUntilPurge,
  memberStatus,
  purgeCutoff,
} from "@/server/auth/member-status";

export async function getWorkspace() {
  return prisma.workspace.findUniqueOrThrow({ where: { slug: DEFAULT_WORKSPACE_SLUG } });
}

export async function listMembers(workspaceId: string) {
  const workspace = { id: workspaceId };
  // includes-archived: this IS the user-management table. It has to see archived
  // members to show them, count down their retention and restore them.
  const rows = await prisma.workspaceMember.findMany({
    where: {
      workspaceId: workspace.id,
      user: seedAccountUserWhere(),
    },
    // `googleOAuthEmail` is captured on a member's first successful Google sign-in (the auth
    // jwt callback writes it whenever Google returns a refresh token — which `prompt: "consent"`
    // forces every sign-in). Its presence is therefore a reliable "has actually signed in"
    // signal, separating active members from those only provisioned/invited so far.
    include: { user: { select: { id: true, name: true, email: true, avatarUrl: true, googleOAuthEmail: true } } },
    orderBy: { createdAt: "asc" },
  });
  // Open work per person, so archiving someone shows what they still own and can be
  // reassigned first. Top-level, not archived, not done — the same definition every
  // other progress figure in the app uses.
  const userIds = rows.map((r) => r.userId);
  const open = userIds.length
    ? await prisma.task.findMany({
        where: {
          workspaceId: workspace.id,
          parentId: null,
          archivedAt: null,
          status: { not: "DONE" },
          OR: [{ assignees: { some: { id: { in: userIds } } } }, { assigneeId: { in: userIds } }],
        },
        select: { assigneeId: true, assignees: { select: { id: true } } },
      })
    : [];
  const openTasks = new Map<string, number>();
  for (const t of open) {
    const owners = new Set<string>(t.assignees.map((a) => a.id));
    if (t.assigneeId) owners.add(t.assigneeId);
    for (const id of owners) openTasks.set(id, (openTasks.get(id) ?? 0) + 1);
  }

  const archiverIds = [...new Set(rows.map((r) => r.archivedById).filter((v): v is string => !!v))];
  const archivers = new Map<string, string>();
  if (archiverIds.length) {
    const people = await prisma.user.findMany({
      where: { id: { in: archiverIds } },
      select: { id: true, name: true, email: true },
    });
    for (const p of people) archivers.set(p.id, p.name ?? p.email);
  }

  // Normalise `permissions` (Json column) to a string array for the UI, and surface a derived
  // `hasSignedIn` flag — without exposing the raw OAuth email field beyond the member row.
  return rows
    .filter((row) => !isSeedAccount({ email: row.user.email, name: row.user.name }))
    .map((row) => {
    const { googleOAuthEmail, ...user } = row.user;
    return {
      ...row,
      user,
      hasSignedIn: Boolean(googleOAuthEmail),
      status: memberStatus(row),
      daysUntilPurge: daysUntilPurge(row),
      openTaskCount: openTasks.get(row.userId) ?? 0,
      archivedByName: row.archivedById ? (archivers.get(row.archivedById) ?? null) : null,
      permissions: Array.isArray(row.permissions)
        ? (row.permissions as unknown[]).filter((p): p is string => typeof p === "string")
        : [],
    };
  });
}

export interface MemberActor {
  id: string;
  role: string;
  /** The workspace the actor is acting in. A member of any other workspace reads as not found. */
  workspaceId: string;
}

/**
 * Archive a member: they lose all access immediately and disappear from every
 * roster, but nothing about them is changed, so `restoreMember` within
 * ARCHIVE_RETENTION_DAYS brings back their role, permissions and overrides exactly.
 *
 * ⚠️ This replaces the old `removeMember`, which DELETED the membership. That was
 * the unsafe operation: the person's Google account still worked, and a User with
 * no membership was handed a STAFF session and then treated as a trusted
 * full-access caller by every `getEffectiveUserOrNull` route. See
 * `RevokedAccessError` in src/server/auth/effective-user.ts.
 *
 * Guardrails: the same rank rule as every other member edit (an Admin archives
 * Staff/Developers/Guests; only a Super Admin archives an Admin or Super Admin);
 * you cannot archive yourself; and you cannot archive the last ACTIVE Super Admin.
 */
export async function archiveMember(memberId: string, actor: MemberActor) {
  const existing = await prisma.workspaceMember.findFirst({
    where: { id: memberId, workspaceId: actor.workspaceId },
    select: { id: true, workspaceId: true, role: true, userId: true, archivedAt: true },
  });
  if (!existing) return null;
  if (existing.archivedAt) return existing; // idempotent: a second click is a no-op

  if (existing.userId === actor.id) {
    throw new ForbiddenError("You can't archive yourself.");
  }
  if (!canManageRole(actor.role, existing.role)) {
    throw new ForbiddenError("You can't archive a member at or above your own role.");
  }
  if (existing.role === "SUPER_ADMIN") {
    await assertNotLastSuperAdmin(existing.workspaceId, memberId);
  }

  const archived = await prisma.workspaceMember.update({
    where: { id: memberId },
    data: { archivedAt: new Date(), archivedById: actor.id },
  });
  // A per-seat bill drops a seat (best-effort, never blocks the archive; §272).
  queueSeatSync(existing.workspaceId);
  return archived;
}

/**
 * Restore an archived member. Their role and overrides were never touched, so this
 * is the whole operation — and it is refused once the retention window has passed,
 * even if the purge job has not removed the row yet. That is what keeps the purge
 * job a tidy-up rather than a security control.
 */
export async function restoreMember(memberId: string, actor: MemberActor) {
  const existing = await prisma.workspaceMember.findFirst({
    where: { id: memberId, workspaceId: actor.workspaceId },
    select: { id: true, role: true, customRole: true, archivedAt: true },
  });
  if (!existing) return null;
  if (!existing.archivedAt) return existing;

  if (!canManageRole(actor.role, existing.role)) {
    throw new ForbiddenError("You can't restore a member at or above your own role.");
  }
  if (!canRestore(existing)) {
    throw new ForbiddenError(
      `This person was archived more than ${ARCHIVE_RETENTION_DAYS} days ago and can no longer be restored. Reinstate them instead.`,
    );
  }
  // Restoring takes a seat back (§368).
  await assertSeatAvailable(actor.workspaceId);

  // A custom role can be archived while its holder is archived: the "move them first" check
  // counts active members only. Coming back on a role that no longer grants anything would
  // leave them with no access, so they drop to the built-in role at its level, which `role`
  // already holds (§430).
  const dropCustomRole =
    !!existing.customRole && !activeCustomRole(await getRoleSettings(actor.workspaceId), existing.customRole);
  const restored = await prisma.workspaceMember.update({
    where: { id: memberId },
    data: { archivedAt: null, archivedById: null, ...(dropCustomRole ? { customRole: null } : {}) },
  });
  // Their cached effective permissions are recomputed in case the role matrix
  // changed while they were away.
  await recomputeMember(memberId);
  queueSeatSync(actor.workspaceId);
  return restored;
}

/**
 * Bring back someone whose membership has gone — archived past the window and
 * purged, or removed before archiving existed. They have a User row and no
 * membership, which sign-in now refuses outright (it no longer re-provisions), so
 * this is the only way back in. Without it, a returning hire would be locked out
 * of their own email address for good.
 */
export async function reinstateMemberByEmail(email: string, role: RoleId, actor: MemberActor) {
  const workspace = { id: actor.workspaceId };
  if (!canManageRole(actor.role, role)) {
    throw new ForbiddenError("You can't reinstate someone into a role at or above your own.");
  }
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: {
      id: true,
      memberships: { where: { workspaceId: workspace.id }, select: { id: true, archivedAt: true } },
      _count: { select: { memberships: true } },
    },
  });
  if (!user) return { status: "not-found" as const };
  // Someone with no row here at all may only be brought back if they belong to no business
  // now: a purged leaver. Anyone who belongs to another business is that business's person,
  // and pulling them in without an invite (then resetting their password) was a way to take
  // over an account elsewhere. They get an invite instead, which they accept themselves.
  if (user.memberships.length === 0 && user._count.memberships > 0) return { status: "not-found" as const };
  const existing = user.memberships[0];
  if (existing && !existing.archivedAt) return { status: "already-active" as const };
  // Still inside the restore window: Restore brings them back exactly as they were.
  if (existing && canRestore(existing)) return { status: "archived" as const, memberId: existing.id };

  // Archived past the window but not yet purged (the purge cron only tidies rows; until it
  // runs the old membership is still there). Treat it as gone: reuse the row, but with the
  // role chosen now and no old per-person overrides — what a fresh membership would have.
  // Before this, Restore refused ("reinstate instead") and reinstate refused ("use Restore"),
  // so nobody past the window could ever be brought back.
  // Either way below, they take a seat again (§368).
  await assertSeatAvailable(workspace.id);
  if (existing) {
    await prisma.workspaceMember.update({
      where: { id: existing.id },
      data: {
        archivedAt: null,
        archivedById: null,
        role,
        // The role chosen now is a built-in one: an old custom role would replace it (§430).
        customRole: null,
        permissions: [],
        permissionOverrides: { grant: [], revoke: [] },
      },
    });
    await recomputeMember(existing.id);
    queueSeatSync(workspace.id);
    return { status: "reinstated" as const, memberId: existing.id };
  }

  const member = await prisma.workspaceMember.create({
    data: { workspaceId: workspace.id, userId: user.id, role, permissions: [] },
  });
  await recomputeMember(member.id);
  queueSeatSync(workspace.id);
  return { status: "reinstated" as const, memberId: member.id };
}

/**
 * Delete memberships archived longer than the retention window. Run daily by
 * GET /api/cron/member-purge.
 *
 * ⚠️ Deletes the MEMBERSHIP, never the User. A User row is referenced by tasks,
 * leave, expenses, meetings, documents and the audit log; deleting it would
 * cascade through all of them and erase who did what. Removing the membership is
 * what takes them out of the workspace; their history stays attributed.
 *
 * If this never runs, nobody regains access and nobody can be restored past the
 * window (`memberStatus` reports them `expired`). It only tidies rows.
 */
export async function purgeExpiredMembers(now: Date = new Date()) {
  // includes-archived: the purge job exists to find archived members.
  const result = await prisma.workspaceMember.deleteMany({
    where: { archivedAt: { not: null, lt: purgeCutoff(now) } },
  });
  return { purged: result.count };
}

export interface UpdateMemberInput {
  /** A built-in role id, or the key of one of the business's own roles (§379). */
  role?: string;
  permissionOverrides?: PermissionOverrides;
}

/**
 * Is `workspaceId` the only business this person belongs to (archived memberships count)?
 * The account's name and password are shared by every business they belong to, so only then
 * may an admin of this one change them.
 */
export async function onlyMembershipIn(userId: string, workspaceId: string): Promise<boolean> {
  // includes-archived: an archived membership elsewhere still shares this account's password.
  const memberships = await prisma.workspaceMember.findMany({ where: { userId }, select: { workspaceId: true } });
  return memberships.length > 0 && memberships.every((m) => m.workspaceId === workspaceId);
}

/**
 * Updates a member's role and/or per-person permission overrides, then recomputes
 * their cached effective permissions from the role matrix.
 *
 * Guardrails (see canManageRole in src/types/auth.ts):
 *  • You can only manage a member whose current role is below your own — so only a
 *    Super Admin can edit Admins/Super Admins; an Admin manages Staff & Developers.
 *  • You can't assign a role at or above your own (no self-escalation).
 *  • The last Super Admin can't be demoted (workspace lock-out protection).
 * Changing a member's role clears their overrides (clean slate for the new role)
 * unless explicit overrides are supplied in the same call.
 */
export async function updateMember(
  memberId: string,
  input: UpdateMemberInput,
  actor: Pick<MemberActor, "role" | "workspaceId"> & { permissions?: readonly string[] },
) {
  const actorRole = actor.role;
  const existing = await prisma.workspaceMember.findFirst({
    where: { id: memberId, workspaceId: actor.workspaceId },
    select: { id: true, workspaceId: true, role: true, customRole: true, permissionOverrides: true },
  });
  if (!existing) throw Object.assign(new Error("Member not found"), { status: 404 });

  if (!canManageRole(actorRole, existing.role)) {
    throw new ForbiddenError("You can't manage a member at or above your own role.");
  }

  // A role key is a built-in id or one of the business's own roles (§379). A custom role
  // stores its LEVEL in `role`, so every rank rule below is checked against the level.
  let assignment: { role: RoleId; customRole: string | null } | undefined;
  if (input.role !== undefined) {
    const resolved = resolveRoleAssignment(await getRoleSettings(existing.workspaceId), input.role);
    if (!resolved) throw Object.assign(new Error("That role doesn't exist, or has been archived."), { status: 400 });
    assignment = resolved;
  }

  const roleChanged =
    assignment !== undefined &&
    (assignment.role !== existing.role || assignment.customRole !== (existing.customRole ?? null));
  if (assignment !== undefined && roleChanged) {
    if (!canManageRole(actorRole, assignment.role)) {
      throw new ForbiddenError("You can't assign a role at or above your own.");
    }
    if (existing.role === "SUPER_ADMIN" && assignment.role !== "SUPER_ADMIN") {
      await assertNotLastSuperAdmin(existing.workspaceId, memberId);
    }
  }

  // You can't hand out what you don't hold (§430). A grant the member already has stays (an
  // Admin re-saving someone a Super Admin gave HR access is no escalation); a NEW grant must be
  // one the actor holds, and the per-person permissions (HR, expenses) are Super Admin only.
  // Revokes are unrestricted, as before.
  if (input.permissionOverrides !== undefined && !isSuperAdmin(actorRole)) {
    const already = new Set(normalizeOverrides(existing.permissionOverrides).grant);
    const held = new Set(actor.permissions ?? []);
    const refused = normalizeOverrides(input.permissionOverrides).grant.filter(
      (id) => !already.has(id) && (PER_PERSON_PERMISSION_IDS.includes(id) || !held.has(id)),
    );
    if (refused.length > 0) {
      throw new ForbiddenError(
        `You can't grant a permission you don't hold, and HR and expenses permissions are granted by a Super Admin only: ${refused.join(", ")}.`,
      );
    }
  }

  const overrides =
    input.permissionOverrides !== undefined
      ? normalizeOverrides(input.permissionOverrides)
      : roleChanged
        ? { grant: [], revoke: [] } // reset overrides on a role change
        : undefined;

  await prisma.workspaceMember.update({
    where: { id: memberId },
    data: {
      ...(assignment !== undefined ? { role: assignment.role, customRole: assignment.customRole } : {}),
      ...(overrides !== undefined
        ? { permissionOverrides: overrides as unknown as Prisma.InputJsonValue }
        : {}),
    },
  });

  // Refresh the cached resolved `permissions` so middleware/JWT and every reader stay in sync.
  await recomputeMember(memberId);

  return prisma.workspaceMember.findUniqueOrThrow({
    where: { id: memberId },
    include: { user: { select: { id: true, name: true, email: true } } },
  });
}

/** Throws if `memberId` is the only remaining (non-bootstrap) Super Admin. */
async function assertNotLastSuperAdmin(workspaceId: string, memberId: string) {
  // ⚠️ ACTIVE Super Admins only. Counting archived ones would let you archive one
  // Super Admin and then demote or archive the other, and the guard would see "one
  // left" when there were none — a workspace nobody can edit the role matrix of.
  const others = await prisma.workspaceMember.count({
    where: {
      workspaceId,
      role: "SUPER_ADMIN",
      id: { not: memberId },
      user: seedAccountUserWhere(),
      ...ACTIVE_MEMBER,
    },
  });
  if (others === 0) {
    // Carries its status so every route's fromError answers 400 (§430): PATCH matched
    // "last Super Admin", which this message doesn't contain, and answered 500.
    throw Object.assign(
      new Error(
        "Can't remove or archive the last active Super Admin — promote someone else first or this workspace becomes uneditable.",
      ),
      { status: 400 },
    );
  }
}

/**
 * Best-effort match of a user against pending invites. Used when a user signs in directly
 * (not via the invite URL) so we don't leave the invite hanging in the Team list forever.
 *
 * Match rules (§430, tightened: a loose first-name match let "Harry" consume an invite
 * addressed to someone else, or labelled "Harrison"):
 * - An invite addressed to an email matches only that email (case-insensitive).
 * - An unaddressed invite matches when its label equals the person's first name or full
 *   name exactly, ignoring case and extra spaces.
 * The invite is claimed with a conditional update on PENDING, so a revoke or a real accept
 * that lands first wins.
 */
export async function autoAcceptMatchingInvite(userId: string, userName: string | null | undefined) {
  const fullName = (userName ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  const firstName = fullName.split(" ")[0] ?? "";

  const workspace = await getWorkspace();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  const email = normaliseEmail(user?.email);
  const pending = await prisma.workspaceInvite.findMany({
    where: { workspaceId: workspace.id, status: "PENDING" },
    select: { id: true, label: true, email: true },
  });

  const match = pending.find((invite) => {
    if (invite.email) return !!email && normaliseEmail(invite.email) === email;
    const label = (invite.label ?? "").trim().replace(/\s+/g, " ").toLowerCase();
    if (!label || firstName.length < 2) return false;
    return label === firstName || label === fullName;
  });

  if (!match) return null;

  const claimed = await prisma.workspaceInvite.updateMany({
    where: { id: match.id, status: "PENDING" },
    data: { status: "ACCEPTED", acceptedById: userId },
  });
  if (claimed.count === 0) return null;
  const accepted = await prisma.workspaceInvite.findUnique({ where: { id: match.id } });
  if (!accepted) return null;
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: accepted.workspaceId, userId } },
    select: { id: true },
  });
  await applyInviteDeveloperFlag(accepted, member?.id);
  return accepted;
}

export async function listInvites(workspaceId: string) {
  const workspace = { id: workspaceId };

  // An invite's status only ever changes in response to a real action by the recipient:
  // opening /invite/[token] (acceptInvite) or signing in directly with a name that matches
  // a pending label (autoAcceptMatchingInvite, in the auth jwt callback). We deliberately do
  // NOT auto-match pending invites against the existing member list here. That used to flip a
  // freshly-generated link to "Accepted" the instant its label matched someone already in the
  // workspace (e.g. a teammate seeded from the roster) — so the link never appeared and the
  // invite looked auto-accepted by a person who'd done nothing. A generated link now stays
  // PENDING until it's genuinely used.
  return prisma.workspaceInvite.findMany({
    where: { workspaceId: workspace.id },
    include: {
      invitedBy: { select: { name: true, email: true } },
      acceptedBy: { select: { name: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * An invite link. Optionally addressed to one email and/or granting a role (multi-tenant
 * Phase 3). ⚠️ The role must be one the inviter may assign (`canManageRole`), or an Admin
 * could mint a Super Admin invite. No role = DEFAULT_PROVISIONED_ROLE, as before.
 */
export async function createInvite(
  workspaceId: string,
  invitedById: string,
  opts: { label?: string | null; email?: string | null; role?: RoleId | null; isDeveloper?: boolean; inviterRole?: string } = {},
) {
  if (opts.role && !canManageRole(opts.inviterRole ?? "", opts.role)) {
    throw new ForbiddenError("You can't invite someone with that role.");
  }
  // No link that can't work: once every seat is taken, inviting waits until one is free (§368).
  // Accepting checks again, because several invites can be out at once.
  await assertSeatAvailable(workspaceId);
  const email = opts.email ? normaliseEmail(opts.email) : null;
  if (email && !isPlainEmailAddress(email)) {
    throw Object.assign(new Error("Enter a valid email, or leave it blank."), { status: 400 });
  }
  return prisma.workspaceInvite.create({
    data: {
      token: newInviteToken(), // §430: random, not the cuid default
      workspaceId,
      invitedById,
      label: opts.label?.trim() || null,
      email,
      role: opts.role ?? null,
      isDeveloper: opts.isDeveloper ?? false,
      status: "PENDING",
    },
  });
}

/** An invite in `workspaceId`, or null. Every invite write goes through this first. */
export async function findInvite(workspaceId: string, inviteId: string) {
  return prisma.workspaceInvite.findFirst({ where: { id: inviteId, workspaceId } });
}

export async function revokeInvite(workspaceId: string, inviteId: string) {
  if (!(await findInvite(workspaceId, inviteId))) return null;
  return prisma.workspaceInvite.update({
    where: { id: inviteId },
    data: { status: "REVOKED" },
  });
}

export async function deleteInvite(workspaceId: string, inviteId: string) {
  if (!(await findInvite(workspaceId, inviteId))) return null;
  return prisma.workspaceInvite.delete({ where: { id: inviteId } });
}

export async function updateInviteLabel(workspaceId: string, inviteId: string, label: string | null) {
  if (!(await findInvite(workspaceId, inviteId))) return null;
  return prisma.workspaceInvite.update({
    where: { id: inviteId },
    data: { label: label?.trim() || null },
  });
}

export type AcceptInviteResult =
  | { ok: true; workspaceId: string }
  | { ok: false; reason: InviteRefusal | "not_found" };

/** Tell the workspace's admins someone joined, on a genuine first join only. */
async function announceJoin(workspaceId: string, userId: string) {
  const joiner = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
  const joinerName = joiner?.name?.trim() || joiner?.email || "A new teammate";
  dispatchNotification({
    event: "team.member_added",
    workspaceId,
    target: { kind: "admins" },
    title: `${joinerName} joined the workspace`,
    actionUrl: "/app/settings/team",
    groupKey: "team.member_added",
  });
}

/**
 * A signed-in person accepts an invite. An invite addressed to someone can only be accepted
 * by that address, and grants the invite's role (src/lib/invite-rules.ts). Accepting never
 * lowers an existing member's role.
 */
export async function acceptInvite(token: string, userId: string): Promise<AcceptInviteResult> {
  const invite = await prisma.workspaceInvite.findUnique({ where: { token } });
  if (!invite) return { ok: false, reason: "not_found" };
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  const refusal = inviteRefusal(invite, user?.email ?? null);
  if (refusal) return { ok: false, reason: refusal };

  const alreadyMember = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: invite.workspaceId, userId } },
    select: { id: true, archivedAt: true },
  });
  // An archived member is not brought back by an invite: that is Restore, an admin's call.
  // Before §430 the upsert below did nothing for them, yet the invite was used up and the
  // page said they had joined. The invite stays PENDING.
  if (alreadyMember?.archivedAt) return { ok: false, reason: "archived_member" };
  // A new member takes a seat (§368). The invite stays PENDING, so it works once one is free.
  if (!alreadyMember && (await seatRefusal(invite.workspaceId))) return { ok: false, reason: "seats_full" };
  // Claim the invite first, in the same transaction as the membership (§430): two tabs, or an
  // accept racing a revoke, used to both pass the PENDING check above and both go through.
  const member = await prisma.$transaction(async (tx) => {
    const claimed = await tx.workspaceInvite.updateMany({
      where: { id: invite.id, status: "PENDING" },
      data: { status: "ACCEPTED", acceptedById: userId },
    });
    if (claimed.count === 0) return null;
    return tx.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId: invite.workspaceId, userId } },
      update: {},
      create: { workspaceId: invite.workspaceId, userId, role: inviteRole(invite), permissions: [] },
    });
  });
  if (!member) return { ok: false, reason: "not_pending" };
  if (!alreadyMember) {
    await recomputeMember(member.id).catch(() => undefined);
    await announceJoin(invite.workspaceId, userId);
    queueSeatSync(invite.workspaceId);
  }
  await applyInviteDeveloperFlag(invite, member.id);
  return { ok: true, workspaceId: invite.workspaceId };
}

export type PasswordSignupResult =
  | { ok: true; email: string }
  | { ok: false; status: number; error: string };

/**
 * Accept an invite by creating an account with a password (multi-tenant Phase 3). Only for
 * businesses other than Gitwork, whose people have no Gitwork Google account; Gitwork's own
 * invites still go through Google. ⚠️ An address that already has a Foundry account is
 * refused: setting a password for it here would take that account over.
 */
export async function acceptInviteWithPassword(input: {
  token: string;
  name: string;
  email: string;
  password: string;
}): Promise<PasswordSignupResult> {
  const invite = await prisma.workspaceInvite.findUnique({
    where: { token: input.token },
    include: { workspace: { select: { slug: true } } },
  });
  if (!invite) return { ok: false, status: 404, error: "This invite link isn't valid." };
  if (invite.workspace.slug === HOME_WORKSPACE_SLUG) {
    return { ok: false, status: 400, error: "Gitwork invites are accepted with a Gitwork Google account." };
  }
  const email = normaliseEmail(input.email);
  const refusal = inviteRefusal(invite, email);
  if (refusal) return { ok: false, status: 400, error: INVITE_REFUSAL_MESSAGE[refusal] };
  if (input.password.length < 8) return { ok: false, status: 400, error: "Use at least 8 characters." };

  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) {
    return {
      ok: false,
      status: 409,
      error: "That email already has a Foundry account. Sign in first, then open this link again.",
    };
  }
  // A seat first, before any account is made (§368).
  if (await seatRefusal(invite.workspaceId)) return { ok: false, status: 409, error: INVITE_REFUSAL_MESSAGE.seats_full };

  // Claim the invite and make the account in one transaction (§430), so a second submit or a
  // revoke that lands in between can't produce two accounts or an account from a dead invite.
  const passwordHash = await bcrypt.hash(input.password, 12);
  const user = await prisma.$transaction(async (tx) => {
    const claimed = await tx.workspaceInvite.updateMany({
      where: { id: invite.id, status: "PENDING" },
      data: { status: "ACCEPTED" },
    });
    if (claimed.count === 0) return null;
    const created = await tx.user.create({
      data: {
        email,
        name: input.name.trim().slice(0, 120) || email.split("@")[0],
        passwordHash,
        memberships: { create: { workspaceId: invite.workspaceId, role: inviteRole(invite), permissions: [] } },
      },
      select: { id: true, email: true, memberships: { select: { id: true } } },
    });
    await tx.workspaceInvite.update({ where: { id: invite.id }, data: { acceptedById: created.id } });
    return created;
  });
  if (!user) return { ok: false, status: 400, error: INVITE_REFUSAL_MESSAGE.not_pending };
  for (const m of user.memberships) await recomputeMember(m.id).catch(() => undefined);
  await applyInviteDeveloperFlag(invite, user.memberships[0]?.id);
  await announceJoin(invite.workspaceId, user.id);
  queueSeatSync(invite.workspaceId);
  return { ok: true, email: user.email };
}

export async function getInviteByToken(token: string) {
  return prisma.workspaceInvite.findUnique({
    where: { token },
    include: {
      workspace: {
        select: { name: true, slug: true, onboardingRequired: true, onboardingCompletedAt: true, onboardingDismissedAt: true },
      },
    },
  });
}

export interface MergeAccountsResult {
  keepEmail: string;
  mergeEmail: string;
  transferred: {
    clientAssignments: number;
    tasks: number;
    taskAssignees: number;
    leaveRequests: number;
    expenses: number;
    dailyUpdates: number;
    taskComments: number;
    slackLogs: number;
    candidateEmailUpdated: boolean;
  };
  membershipAction: "transferred" | "merged_role" | "kept" | "none";
}

/**
 * Merge two user accounts. All data from `mergeEmail` is transferred to `keepEmail`,
 * then the `mergeEmail` account is deleted. Super Admin only.
 *
 * Use case: a dev was provisioned with a placeholder/old email, later got a gitwork
 * email, and logged in — creating a second bare account. This collapses the two.
 */
export async function mergeUserAccounts(
  keepEmail: string,
  mergeEmail: string,
): Promise<MergeAccountsResult> {
  if (keepEmail.toLowerCase() === mergeEmail.toLowerCase()) {
    throw new Error("Cannot merge an account with itself.");
  }

  const workspace = await getWorkspace();

  const [keepUser, mergeUser] = await Promise.all([
    prisma.user.findUnique({
      where: { email: keepEmail },
      include: {
        memberships: { where: { workspaceId: workspace.id }, take: 1 },
      },
    }),
    prisma.user.findUnique({
      where: { email: mergeEmail },
      include: {
        memberships: { where: { workspaceId: workspace.id }, take: 1 },
      },
    }),
  ]);

  if (!keepUser) throw new Error(`No account found for ${keepEmail}`);
  if (!mergeUser) throw new Error(`No account found for ${mergeEmail}`);

  const keepMembership = keepUser.memberships[0] ?? null;
  const mergeMembership = mergeUser.memberships[0] ?? null;

  const ROLE_RANK: Record<string, number> = {
    SUPER_ADMIN: 4,
    ADMIN: 3,
    STAFF: 2,
    DEVELOPER: 1,
  };

  const result: MergeAccountsResult = {
    keepEmail,
    mergeEmail,
    transferred: {
      clientAssignments: 0,
      tasks: 0,
      taskAssignees: 0,
      leaveRequests: 0,
      expenses: 0,
      dailyUpdates: 0,
      taskComments: 0,
      slackLogs: 0,
      candidateEmailUpdated: false,
    },
    membershipAction: "none",
  };

  await prisma.$transaction(async (tx) => {
    // ── Membership ──────────────────────────────────────────────────────────
    if (mergeMembership && keepMembership) {
      const mergeRank = ROLE_RANK[mergeMembership.role] ?? 0;
      const keepRank = ROLE_RANK[keepMembership.role] ?? 0;
      if (mergeRank > keepRank) {
        // Merge account has a higher role — promote the keep account
        await tx.workspaceMember.update({
          where: { id: keepMembership.id },
          data: {
            role: mergeMembership.role,
            customRole: mergeMembership.customRole,
            permissions: mergeMembership.permissions as Prisma.InputJsonValue,
            permissionOverrides: mergeMembership.permissionOverrides as Prisma.InputJsonValue,
          },
        });
        result.membershipAction = "merged_role";
      } else {
        result.membershipAction = "kept";
      }
      await tx.workspaceMember.delete({ where: { id: mergeMembership.id } });
    } else if (mergeMembership && !keepMembership) {
      // Keep account has no membership — reassign merge's membership
      await tx.workspaceMember.update({
        where: { id: mergeMembership.id },
        data: { userId: keepUser.id },
      });
      result.membershipAction = "transferred";
    }

    // ── ClientAssignment ────────────────────────────────────────────────────
    // Delete any keep-user assignments that would conflict with merge-user's
    const mergeAssignments = await tx.clientAssignment.findMany({
      where: { userId: mergeUser.id },
      select: { clientId: true },
    });
    const mergeClientIds = mergeAssignments.map((r) => r.clientId);
    if (mergeClientIds.length > 0) {
      await tx.clientAssignment.deleteMany({
        where: { userId: keepUser.id, clientId: { in: mergeClientIds } },
      });
      const { count } = await tx.clientAssignment.updateMany({
        where: { userId: mergeUser.id },
        data: { userId: keepUser.id },
      });
      result.transferred.clientAssignments = count;
    }

    // ── Tasks (legacy single assignee) ──────────────────────────────────────
    const { count: taskCount } = await tx.task.updateMany({
      where: { assigneeId: mergeUser.id },
      data: { assigneeId: keepUser.id },
    });
    result.transferred.tasks = taskCount;

    // Creator FK — SetNull on delete handles it, but transfer so history stays
    await tx.task.updateMany({
      where: { createdById: mergeUser.id },
      data: { createdById: keepUser.id },
    });

    // ── Task m-n assignees (implicit join table _TaskAssignees) ─────────────
    // A = Task id, B = User id (Task < User alphabetically → A=Task, B=User)
    const assigneeRows = await tx.$executeRaw`
      INSERT INTO "_TaskAssignees" ("A", "B")
      SELECT "A", ${keepUser.id}
      FROM "_TaskAssignees"
      WHERE "B" = ${mergeUser.id}
      ON CONFLICT DO NOTHING
    `;
    result.transferred.taskAssignees = Number(assigneeRows);
    await tx.$executeRaw`DELETE FROM "_TaskAssignees" WHERE "B" = ${mergeUser.id}`;

    // ── Leave requests ───────────────────────────────────────────────────────
    const { count: lrReq } = await tx.leaveRequest.updateMany({
      where: { userId: mergeUser.id },
      data: { userId: keepUser.id },
    });
    await tx.leaveRequest.updateMany({
      where: { approvedById: mergeUser.id },
      data: { approvedById: keepUser.id },
    });
    result.transferred.leaveRequests = lrReq;

    // ── Expenses ─────────────────────────────────────────────────────────────
    const { count: expClaim } = await tx.expense.updateMany({
      where: { userId: mergeUser.id },
      data: { userId: keepUser.id },
    });
    await tx.expense.updateMany({
      where: { reviewedById: mergeUser.id },
      data: { reviewedById: keepUser.id },
    });
    result.transferred.expenses = expClaim;

    // ── DailyUpdate (unique on userId+workDate — skip dates keepUser already owns)
    const conflictDates = await tx.dailyUpdate.findMany({
      where: { userId: keepUser.id },
      select: { workDate: true },
    });
    const conflictDateValues = conflictDates.map((r) => r.workDate);
    if (conflictDateValues.length > 0) {
      await tx.dailyUpdate.deleteMany({
        where: { userId: mergeUser.id, workDate: { in: conflictDateValues } },
      });
    }
    const { count: duCount } = await tx.dailyUpdate.updateMany({
      where: { userId: mergeUser.id },
      data: { userId: keepUser.id },
    });
    result.transferred.dailyUpdates = duCount;

    // ── TaskComment (authorId nullable — transfer, don't null) ───────────────
    const { count: tcCount } = await tx.taskComment.updateMany({
      where: { authorId: mergeUser.id },
      data: { authorId: keepUser.id },
    });
    result.transferred.taskComments = tcCount;

    // ── SlackUpdateLog ───────────────────────────────────────────────────────
    const { count: slCount } = await tx.slackUpdateLog.updateMany({
      where: { userId: mergeUser.id },
      data: { userId: keepUser.id },
    });
    result.transferred.slackLogs = slCount;

    // ── Candidate email backfill ─────────────────────────────────────────────
    const candidateUpdate = await tx.candidate.updateMany({
      where: { email: mergeUser.email },
      data: { email: keepUser.email },
    });
    result.transferred.candidateEmailUpdated = candidateUpdate.count > 0;

    // ── What would otherwise be deleted with the account (§467) ─────────────
    // Each of these cascades from the user (or, for an invite, blocks the delete).
    const from = { userId: mergeUser.id };
    const to = { userId: keepUser.id };
    await tx.document.updateMany({ where: { ownerId: mergeUser.id }, data: { ownerId: keepUser.id } });
    await tx.signatureRequest.updateMany({ where: { createdById: mergeUser.id }, data: { createdById: keepUser.id } });
    await tx.proofDocument.updateMany({ where: { ownerId: mergeUser.id }, data: { ownerId: keepUser.id } });
    await tx.workspaceInvite.updateMany({ where: { invitedById: mergeUser.id }, data: { invitedById: keepUser.id } });
    await tx.workspaceInvite.updateMany({ where: { acceptedById: mergeUser.id }, data: { acceptedById: keepUser.id } });
    await tx.broadcast.updateMany({ where: { createdById: mergeUser.id }, data: { createdById: keepUser.id } });
    await tx.teamMessage.updateMany({ where: { authorId: mergeUser.id }, data: { authorId: keepUser.id } });
    await tx.handover.updateMany({ where: from, data: to });
    await tx.deskReminder.updateMany({ where: from, data: to });
    // One absence a day each: where both accounts have the day, the kept account's stands.
    const absences = await tx.absence.findMany({ where: { userId: keepUser.id }, select: { workspaceId: true, date: true } });
    if (absences.length) await tx.absence.deleteMany({ where: { ...from, OR: absences } });
    await tx.absence.updateMany({ where: from, data: to });

    // ── Delete the merged user (cascades DeviceToken, oauth tokens, etc.) ────
    await tx.user.delete({ where: { id: mergeUser.id } });
  });

  return result;
}
