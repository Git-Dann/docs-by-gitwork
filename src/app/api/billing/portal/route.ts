import { apiOk, fromError } from "@/lib/api-response";
import { requireWebBillingUser } from "@/server/billing/route-guard";
import { openBillingPortal } from "@/server/billing/workspace-billing";

/** POST /api/billing/portal — a Stripe customer portal link to manage the card and invoices (§272). Owners only. */
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await requireWebBillingUser(req);
    return apiOk(await openBillingPortal(user));
  } catch (error) {
    return fromError(error);
  }
}
