/**
 * PUT /api/roles/[key]/dashboard → { layout: { blocks: string[], tabs: boolean, locked?: string[] } | null } (§381, locks §382).
 *
 * Sets one role's HQ dashboard; `null` puts it back to Foundry's default. Super Admins only,
 * read from the database (requireAuthedUser), audit-logged. Guests aren't offered: a guest's
 * HQ is whatever products a Super Admin gave them. Everyone holding the role sees the change
 * on their next HQ load (/api/account reads it live).
 */

import { z } from "zod";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { setRoleDashboard } from "@/server/role-dashboards";
import { recordAuditEntry } from "@/server/audit-log";
import { HQ_LAYOUT_MAX_BLOCKS } from "@/lib/hq-layout";

export const dynamic = "force-dynamic";

const putSchema = z.object({
  layout: z
    .object({
      blocks: z.array(z.string().max(40)).max(HQ_LAYOUT_MAX_BLOCKS),
      tabs: z.boolean(),
      // Blocks nobody holding the role can take off their own dashboard (§382).
      locked: z.array(z.string().max(40)).max(HQ_LAYOUT_MAX_BLOCKS).optional(),
    })
    .nullable(),
});

export async function PUT(request: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const actor = await requireAuthedUser(request);
    assertSuperAdmin(actor);
    const { key } = await params;
    const parsed = putSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return apiError(parsed.error.issues.map((i) => i.message).join(", "), 400);
    const { before, after } = await setRoleDashboard(actor.workspaceId, key, parsed.data.layout);
    await recordAuditEntry({
      workspaceId: actor.workspaceId,
      actorId: actor.id,
      action: "roles.dashboard.updated",
      target: `role:${key}`,
      before,
      after,
    });
    return apiOk({ layout: after });
  } catch (e) {
    return fromError(e);
  }
}
