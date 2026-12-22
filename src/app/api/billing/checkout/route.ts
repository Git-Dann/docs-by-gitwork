import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requireWebBillingUser } from "@/server/billing/route-guard";
import { checkoutRequestSchema, startCheckout } from "@/server/billing/workspace-billing";

/**
 * POST /api/billing/checkout — a Stripe Checkout link to add a card (§272). Owners only. With
 * { planId, seats } (§422) it is a plan chosen in Settings → Billing; with no body, the business's
 * own plan. Stripe sends the owner back to Settings → Billing?upgraded=1.
 */
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await requireWebBillingUser(req);
    const text = await req.text();
    let raw: unknown = {};
    try {
      raw = text.trim() ? JSON.parse(text) : {};
    } catch {
      return apiError("Send JSON.", 400);
    }
    const body = checkoutRequestSchema.parse(raw);
    return apiOk(await startCheckout(user, body));
  } catch (error) {
    return fromError(error);
  }
}
