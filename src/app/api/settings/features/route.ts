/**
 * GET /api/settings/features → the business's products and whether each is on (§379).
 * PUT /api/settings/features → { disabled: string[] }: the products to switch off.
 *
 * Super Admins only, both ways, read from the database (requireAuthedUser). Audit-logged.
 * Everyone's sidebar follows on their next page load (/api/account reads it live), and the
 * page and API gate within five minutes (the session recheck in src/auth.ts).
 */

import { z } from "zod";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { listWorkspaceFeatures, setDisabledFeatures } from "@/server/workspace-features";
import { recordAuditEntry } from "@/server/audit-log";

export const dynamic = "force-dynamic";

const putSchema = z.object({ disabled: z.array(z.string().max(40)).max(50) });

export async function GET(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    assertSuperAdmin(user);
    return apiOk({ features: await listWorkspaceFeatures(user.workspaceId) });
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
    const { before, after, features } = await setDisabledFeatures(actor.workspaceId, parsed.data.disabled);
    await recordAuditEntry({
      workspaceId: actor.workspaceId,
      actorId: actor.id,
      action: "settings.features.updated",
      target: "workspace:features",
      before: { disabled: before },
      after: { disabled: after },
    });
    return apiOk({ features });
  } catch (e) {
    return fromError(e);
  }
}
