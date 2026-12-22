/**
 * PUT /api/platform/workspaces/[id]/owner { userId } — make an active member the business's
 * owner. They become a Super Admin; the previous owner stays on as an Admin (CLAUDE.md §420).
 * Never Gitwork's own workspace. Platform admins only; audited.
 */

import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { transferOwnership } from "@/server/platform/business";

export const dynamic = "force-dynamic";

const schema = z.object({ userId: z.string().min(1).max(64) }).strict();

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const { userId } = schema.parse(await request.json());
    return apiOk(await transferOwnership(actor.id, id, userId));
  } catch (error) {
    return fromError(error);
  }
}
