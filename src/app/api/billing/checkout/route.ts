import { apiOk, fromError } from "@/lib/api-response";
import { requireWebBillingUser } from "@/server/billing/route-guard";
import { startCheckout } from "@/server/billing/workspace-billing";

/** POST /api/billing/checkout — a Stripe Checkout link to add a card (§272). Owners only. */
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await requireWebBillingUser(req);
    return apiOk(await startCheckout(user));
  } catch (error) {
    return fromError(error);
  }
}
