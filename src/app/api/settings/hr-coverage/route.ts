/**
 * GET /api/settings/hr-coverage → { everyone, employees }: who HR looks after (§380), and the
 *   people who count as employees today (§384): active members whose Staff record says
 *   Employee or Director, the same rule backstage-people.ts applies.
 * PUT /api/settings/hr-coverage → { everyone: boolean }.
 *
 * `everyone: false` (the default, Gitwork's rule) is employees and directors on their Staff
 * record, not developers; `true` is everyone in the business. It only changes what HR who
 * isn't an Admin sees and approves: Admins always look after everyone. Read live on every
 * request (src/server/backstage-people.ts), so it takes effect at once.
 *
 * Super Admins only, both ways, read from the database (requireAuthedUser). Audit-logged.
 */

import { z } from "zod";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { gitworkUserIds, hrCoversEveryone } from "@/server/backstage-people";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { recordAuditEntry } from "@/server/audit-log";

export const dynamic = "force-dynamic";

const putSchema = z.object({ everyone: z.boolean() });

export async function GET(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    assertSuperAdmin(user);
    const [everyone, ids] = await Promise.all([hrCoversEveryone(user.workspaceId), gitworkUserIds(user.workspaceId)]);
    const members = ids.length
      ? await prisma.workspaceMember.findMany({
          where: { workspaceId: user.workspaceId, userId: { in: ids }, ...ACTIVE_MEMBER },
          select: { userId: true, user: { select: { name: true, email: true } } },
        })
      : [];
    const employees = members
      .map((m) => ({ id: m.userId, name: m.user.name?.trim() || m.user.email }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return apiOk({ everyone, employees });
  } catch (e) {
    return fromError(e);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireAuthedUser(request);
    assertSuperAdmin(actor);
    const parsed = putSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return apiError(parsed.error.issues.map((i) => i.message).join(", "), 400);
    const before = await hrCoversEveryone(actor.workspaceId);
    const everyone = parsed.data.everyone;
    if (before !== everyone) {
      await prisma.workspace.update({ where: { id: actor.workspaceId }, data: { hrCoversEveryone: everyone } });
      await recordAuditEntry({
        workspaceId: actor.workspaceId,
        actorId: actor.id,
        action: "settings.hr.coverage.updated",
        target: "workspace:hr-coverage",
        before: { everyone: before },
        after: { everyone },
      });
    }
    return apiOk({ everyone });
  } catch (e) {
    return fromError(e);
  }
}
