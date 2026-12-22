import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { syncAllFromStripe } from "@/server/billing/admin-actions";

/**
 * POST /api/platform/billing/sync — copy every billed business's invoices, payments and refunds
 * from Stripe into the ledger (CLAUDE.md §421). 409 when Stripe isn't connected. Platform admins only.
 */
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const actor = await requirePlatformAdmin(request);
    return apiOk(await syncAllFromStripe(actor.id));
  } catch (error) {
    return fromError(error);
  }
}
