import { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { requireTeamAdmin } from "@/server/auth/team-admin";
import { prisma } from "@/lib/prisma";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { ROLE_IDS, canManageRole } from "@/types/auth";
import { recomputeMember } from "@/server/permissions";
import { isSeedAccountEmail } from "@/server/seed-accounts";
import { assertSeatAvailable } from "@/server/billing/seats";
import { queueSeatSync } from "@/server/billing/workspace-billing";

const CreateMemberSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(8),
  role: z.enum(ROLE_IDS),
  permissions: z.array(z.string()).default([]),
});


export async function GET(req: NextRequest) {
  try {
  const actor = await requireTeamAdmin(req);

  const workspace = await prisma.workspace.findUnique({
    where: { id: actor.workspaceId },
    include: {
      members: {
        // Only the fields the list reads, never avatarImage (§430).
        include: { user: { select: { email: true, name: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!workspace) return apiError("Workspace not found", 404);

  // Exclude seed/bootstrap accounts (owner@gitwork.io, admin@example.com, INITIAL_ADMIN_EMAIL) —
  // they exist to make the app usable pre-first-real-admin, not to show up as pickable teammates
  // (this mirrors the filtering src/server/team.ts's listMembers() already does; this route is a
  // separate, older query path that never picked up the same convention).
  const members = workspace.members
    .filter((m) => !isSeedAccountEmail(m.user.email))
    .map((m) => ({
      userId: m.userId,
      memberId: m.id,
      name: m.user.name,
      email: m.user.email,
      role: m.role,
      permissions: (m.permissions as string[]) ?? [],
      createdAt: m.createdAt,
    }));

  return apiOk({ members });
  } catch (err) {
    return fromError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireTeamAdmin(req);
    const body = CreateMemberSchema.parse(await req.json());

    const workspace = await prisma.workspace.findUnique({
      where: { id: actor.workspaceId },
    });
    if (!workspace) return apiError("Workspace not found", 404);

    // Never a role at or above your own: an Admin can't create a Super Admin (or an Admin).
    if (!canManageRole(actor.role, body.role)) {
      return apiError("You can't create a member at or above your own role.", 403);
    }
    const existing = await prisma.user.findUnique({ where: { email: body.email } });
    if (existing) return apiError("A user with that email already exists", 409);
    // A new member takes a seat (§368), checked before the account is made.
    await assertSeatAvailable(workspace.id);

    const passwordHash = await bcrypt.hash(body.password, 12);

    const user = await prisma.user.create({
      data: { email: body.email, name: body.name, passwordHash },
    });

    const member = await prisma.workspaceMember.create({
      data: {
        workspaceId: workspace.id,
        userId: user.id,
        role: body.role,
        permissions: body.permissions,
      },
    });
    // Resolve the cached effective permissions from the role matrix (new member →
    // empty overrides → role defaults). Keeps `permissions` consistent with the model.
    await recomputeMember(member.id);
    queueSeatSync(workspace.id);

    return apiOk({
      userId: user.id,
      memberId: member.id,
      name: user.name,
      email: user.email,
      role: member.role,
      permissions: (member.permissions as string[]) ?? [],
    }, { status: 201 });
  } catch (err) {
    return fromError(err);
  }
}
