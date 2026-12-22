import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { archiveBillingCoupon } from "@/server/billing/admin-actions";

/**
 * PATCH /api/platform/billing/coupons/[id] { archived: true } — stop a coupon's code being used
 * (CLAUDE.md §421). Businesses already on it keep it. Platform admins only.
 */
export const dynamic = "force-dynamic";

const schema = z.object({ archived: z.literal(true) }).strict();

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    schema.parse(await request.json());
    const row = await archiveBillingCoupon(actor.id, id);
    return apiOk({ archived: true, id: row.id });
  } catch (error) {
    return fromError(error);
  }
}
