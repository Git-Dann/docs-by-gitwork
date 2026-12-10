import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { planUpdateSchema, updatePlan } from "@/server/billing/plans";

/**
 * PATCH /api/platform/plans/[id] — edit, archive (`archived: true`) or restore a plan. Sends
 * `expectedUpdatedAt` so a stale edit is refused (409). Platform admins only; audited (§272).
 */
export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const body = planUpdateSchema.parse(await request.json());
    return apiOk({ plan: await updatePlan(actor.id, id, body) });
  } catch (error) {
    return fromError(error);
  }
}
