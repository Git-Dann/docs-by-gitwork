import { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { requireTeamAdmin } from "@/server/auth/team-admin";
import { prisma } from "@/lib/prisma";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { canManageRole } from "@/types/auth";
import { onlyMembershipIn } from "@/server/team";

const ResetPasswordSchema = z.object({
  newPassword: z.string().min(8, "Password must be at least 8 characters"),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const actor = await requireTeamAdmin(req);
    const { userId } = await params;
    const { newPassword } = ResetPasswordSchema.parse(await req.json());
    // A password is the real account's, and "view as" honours writes as the previewed person
    // (§430). A Super Admin viewing as a teammate would otherwise pass every check below as
    // "their own" and set the teammate's global password. Never while viewing as someone.
    if (actor.previewedBy) return apiError("Only the person themselves can change their password.", 403);
    const ownPassword = userId === actor.id && !actor.previewedBy;

    // Only someone in the caller's own workspace. Anyone else reads as not found.
    const target = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId } },
      select: { id: true, role: true },
    });
    if (!target) return apiError("Member not found", 404);
    // Never up the role ladder: an Admin can't reset a Super Admin's (or another Admin's)
    // password. Your own is always allowed.
    if (!ownPassword && !canManageRole(actor.role, target.role)) {
      return apiError("You can't reset the password of someone at or above your role.", 403);
    }

    // The password is on the account, not the membership, and it signs in to every business
    // the person belongs to. An admin of one business never sets it for someone who also
    // belongs to another: that was a way to take over an account elsewhere.
    if (!ownPassword && !(await onlyMembershipIn(userId, actor.workspaceId))) {
      return apiError("This person also belongs to another business, so only they can reset their password.", 403);
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await prisma.user.update({ where: { id: userId }, data: { passwordHash } });

    return apiOk({ ok: true });
  } catch (err) {
    return fromError(err);
  }
}
