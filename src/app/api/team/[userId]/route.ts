import { NextRequest } from "next/server";
import { z } from "zod";
import { requireTeamAdmin } from "@/server/auth/team-admin";
import { prisma } from "@/lib/prisma";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { ROLE_IDS } from "@/types/auth";
import { archiveMember, onlyMembershipIn, updateMember } from "@/server/team";
import { canManageRole } from "@/types/auth";
import { recordAuditEntry } from "@/server/audit-log";

const UpdateMemberSchema = z.object({
  name: z.string().min(1).optional(),
  role: z.enum(ROLE_IDS).optional(),
  permissions: z.array(z.string()).optional(),
});


export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const actor = await requireTeamAdmin(req);
    const { userId } = await params;
    const body = UpdateMemberSchema.parse(await req.json());

    // Someone in another workspace reads as not found, before anything is written.
    const target = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId } },
      select: { id: true, role: true },
    });
    if (!target) return apiError("Member not found", 404);

    // The same rank rules as Settings → Team: never someone at or above your own role, never
    // a role at or above your own, never the last Super Admin. This older route used to write
    // `role` straight onto the membership, so an Admin could make themselves a Super Admin.
    // "Your own" only when it really is you: under "view as" the actor is the previewed
    // teammate, and their account is not the viewer's to change (§430).
    if ((userId !== actor.id || actor.previewedBy) && !canManageRole(actor.role, target.role)) {
      return apiError("You can't manage a member at or above your own role.", 403);
    }
    if (body.permissions !== undefined) {
      return apiError("Permissions are set on Settings → Roles, not here.", 400);
    }

    if (body.role !== undefined) {
      await updateMember(target.id, { role: body.role }, actor);
    }
    if (body.name) {
      // The name is on the account, which may belong to other businesses too: only rename it
      // from the one business it belongs to.
      if (!(await onlyMembershipIn(userId, actor.workspaceId))) {
        return apiError("This person also belongs to another business, so only they can change their name.", 403);
      }
      await prisma.user.update({ where: { id: userId }, data: { name: body.name } });
    }

    const member = await prisma.workspaceMember.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId } },
      include: { user: { select: { name: true, email: true } } }, // never avatarImage (§430)
    });
    return apiOk({
      userId: member.userId,
      memberId: member.id,
      name: member.user.name,
      email: member.user.email,
      role: member.role,
      permissions: (member.permissions as string[]) ?? [],
    });
  } catch (err) {
    return fromError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  // Archives, never deletes: the User row keeps who did what on tasks, leave and documents
  // (§57). Same rules as Settings → Team: not yourself, not someone at or above your role,
  // never the last active Super Admin. Restorable for 30 days.
  try {
    const actor = await requireTeamAdmin(req);
    const { userId } = await params;

    if (userId === actor.id) {
      return apiError("You cannot remove your own account", 400);
    }

    const target = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId } },
      select: { id: true },
    });
    if (!target) return apiError("Member not found", 404);

    const archived = await archiveMember(target.id, actor);
    if (!archived) return apiError("Member not found", 404);

    await recordAuditEntry({
      workspaceId: actor.workspaceId,
      actorId: actor.id,
      action: "team.member.archived",
      target: `member:${target.id}`,
      metadata: { memberId: target.id, userId, via: "DELETE /api/team/[userId]" },
    });

    return apiOk({ ok: true, archived: true });
  } catch (err) {
    if (err instanceof Error && err.message.includes("last active Super Admin")) {
      return apiError(err.message, 400);
    }
    return fromError(err);
  }
}
