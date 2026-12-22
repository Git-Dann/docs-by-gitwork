import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { billingActionSchema, runBillingAction } from "@/server/billing/admin-actions";

/**
 * POST /api/platform/billing/workspaces/[id]/actions { action, … } — change a business's billing:
 * trial, complimentary, plan, seats, coupon, discount, cancel, resume, refund, retry or resend an
 * invoice, sync (CLAUDE.md §421, src/server/billing/admin-actions.ts). Refused for Gitwork. The
 * Stripe ones answer 409 while Stripe isn't connected. Platform admins only; audited.
 */
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const input = billingActionSchema.parse(await request.json());
    return apiOk({ result: await runBillingAction(actor.id, id, input) });
  } catch (error) {
    return fromError(error);
  }
}
