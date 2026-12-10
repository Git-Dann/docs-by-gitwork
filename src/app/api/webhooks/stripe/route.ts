import { apiError, apiOk } from "@/lib/api-response";
import { verifyStripeSignature } from "@/server/billing/stripe";
import { handleStripeEvent, type StripeEventLike } from "@/server/billing/workspace-billing";

/**
 * POST /api/webhooks/stripe — Stripe's billing events (CLAUDE.md §272, docs/setup/stripe.md §4).
 * Public in the middleware; the Stripe-Signature HMAC over the RAW body is the auth, so the body
 * is read as text and only parsed once it has verified. Idempotent on the event id.
 */
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) return apiError("Billing isn't set up", 404);
  const raw = await req.text();
  const check = verifyStripeSignature(raw, req.headers.get("stripe-signature"), secret);
  if (!check.ok) return apiError("Invalid signature", 400);

  let event: StripeEventLike;
  try {
    event = JSON.parse(raw) as StripeEventLike;
  } catch {
    return apiError("Invalid JSON", 400);
  }
  if (!event?.id || !event.type || !event.data?.object) return apiError("Not a Stripe event", 400);

  try {
    const outcome = await handleStripeEvent(event);
    return apiOk({ received: true, outcome });
  } catch (error) {
    // A 500 makes Stripe retry, which is what a database blip needs.
    console.error("[stripe-webhook] failed", { id: event.id, type: event.type, error: error instanceof Error ? error.message : error });
    return apiError("Could not process the event", 500);
  }
}
