import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertWithinRateLimit, clientIpFrom } from "@/server/rate-limit";
import { assertValidTurnstileToken } from "@/server/pulse-lite/turnstile";
import { signupEnabled } from "@/server/billing/config";
import { createSignupCheckoutSession } from "@/server/billing/stripe";
import { checkoutSignupStatus, startSignupCheckout } from "@/server/billing/signup";

/**
 * Buying Foundry by card (CLAUDE.md §422). Public, like the rest of /api/signup, and 404 while the
 * sign-up is off (SIGNUP_ENABLED and Stripe).
 *
 * POST { planId, businessName, name, email, seats?, turnstileToken?, website? } → { url }: Stripe
 *   Checkout for the plan. Nothing is made until Stripe's webhook says it was paid for.
 *   `website` is a honeypot.
 * GET ?session_id=cs_… → { status: "ready" | "pending" | "unknown" }: the welcome page's poll.
 */
export const dynamic = "force-dynamic";

const schema = z
  .object({
    planId: z.string().min(1).max(64),
    businessName: z.string().max(200),
    name: z.string().max(200),
    email: z.string().max(320),
    seats: z.number().int().optional(),
    /** Required (§425); startSignupCheckout refuses without it. */
    acceptTerms: z.boolean().optional(),
    turnstileToken: z.string().max(4096).optional(),
    website: z.string().max(500).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    if (!signupEnabled()) return apiError("Not found", 404);
    const ip = clientIpFrom(req.headers);
    await assertWithinRateLimit({
      bucket: `signup-checkout:ip:${ip ?? "unknown"}`,
      max: 10,
      windowMs: 60 * 60 * 1000,
      message: "Too many tries from here. Try again in an hour.",
    });
    const body = schema.parse(await req.json());
    if (body.website) return apiError("Something went wrong. Try again.", 400);
    await assertValidTurnstileToken(body.turnstileToken, ip, process.env.TURNSTILE_SECRET_KEY ?? null);
    return apiOk(await startSignupCheckout(body, createSignupCheckoutSession));
  } catch (error) {
    return fromError(error);
  }
}

export async function GET(req: NextRequest) {
  try {
    if (!signupEnabled()) return apiError("Not found", 404);
    const ip = clientIpFrom(req.headers) ?? "unknown";
    await assertWithinRateLimit({ bucket: `signup-checkout-status:ip:${ip}`, max: 120, windowMs: 60 * 60 * 1000 });
    const sessionId = req.nextUrl.searchParams.get("session_id") ?? "";
    return apiOk(await checkoutSignupStatus(sessionId));
  } catch (error) {
    return fromError(error);
  }
}
