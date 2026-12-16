/**
 * PUT /api/account/dashboard → { layout: { blocks, tabs, seen } | null } (§382).
 *
 * The caller's own HQ dashboard; `null` puts them back on their role's. Their own membership
 * only, and refused during "view as", so a Super Admin previewing someone can't rearrange that
 * person's HQ. Not audit-logged: it changes nothing anyone else sees.
 */

import { z } from "zod";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { setMemberDashboard } from "@/server/role-dashboards";
import { HQ_LAYOUT_MAX_BLOCKS } from "@/lib/hq-layout";

export const dynamic = "force-dynamic";

const blockList = z.array(z.string().max(40)).max(HQ_LAYOUT_MAX_BLOCKS);
const putSchema = z.object({
  layout: z.object({ blocks: blockList, tabs: z.boolean(), seen: blockList }).nullable(),
});

export async function PUT(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    if (user.previewedBy) return apiError("You're viewing as someone else. Stop previewing to change your own dashboard.", 403);
    const parsed = putSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return apiError(parsed.error.issues.map((i) => i.message).join(", "), 400);
    const { after } = await setMemberDashboard(user.membershipId, parsed.data.layout);
    return apiOk({ layout: after });
  } catch (e) {
    return fromError(e);
  }
}
