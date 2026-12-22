import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { getBusinessBilling } from "@/server/billing/payments";

/**
 * GET /api/platform/billing/workspaces/[id] — one business's billing: plan, status, seats, trial,
 * the live subscription when Stripe is connected, its invoices and payments, and its timeline
 * (CLAUDE.md §421). Platform admins only.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePlatformAdmin(request);
    const { id } = await params;
    return apiOk({ billing: await getBusinessBilling(id) });
  } catch (error) {
    return fromError(error);
  }
}
