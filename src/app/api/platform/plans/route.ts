import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { createPlan, listPlans, planInputSchema } from "@/server/billing/plans";
import { billingConfigured } from "@/server/billing/config";

/**
 * GET /api/platform/plans — every plan, archived last, and whether billing is set up.
 * POST — create a plan. Platform admins only; audited (CLAUDE.md §272).
 */
export const dynamic = "force-dynamic";


export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    return apiOk({ plans: await listPlans(), billingConfigured: billingConfigured() });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requirePlatformAdmin(request);
    const body = planInputSchema.parse(await request.json());
    return apiOk({ plan: await createPlan(actor.id, body) }, { status: 201 });
  } catch (error) {
    return fromError(error);
  }
}
