import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertWithinRateLimit, clientIpFrom } from "@/server/rate-limit";
import { assertValidTurnstileToken } from "@/server/pulse-lite/turnstile";
import { signupEnabled } from "@/server/billing/config";
import { requestSignup } from "@/server/billing/signup";

/**
 * POST /api/signup { businessName, name, email, password, acceptTerms, planId?, licenceCode?,
 * turnstileToken?, website? } — start a free trial (CLAUDE.md §272), or a licensed business with a
 * code (§422). acceptTerms is required (§425). A licence code that can't be used is said straight
 * away (400), before any email. Public. 404 while the sign-up is off (SIGNUP_ENABLED and Stripe).
 * Answers the same for a new and an existing address, so it can't be used to find accounts.
 * `website` is a honeypot: a person never sees it, so a value means a bot, which gets the same
 * answer and nothing else.
 */
export const dynamic = "force-dynamic";

const schema = z
  .object({
    businessName: z.string().max(200),
    name: z.string().max(200),
    email: z.string().max(320),
    password: z.string().max(200),
    /** "I agree to the Terms and have read the Privacy notice" (§425); requestSignup refuses without it. */
    acceptTerms: z.boolean().optional(),
    /** §422: a no-card plan chosen on /pricing, or a licence code to redeem. */
    planId: z.string().max(64).optional(),
    licenceCode: z.string().max(64).optional(),
    turnstileToken: z.string().max(4096).optional(),
    website: z.string().max(500).optional(),
  })
  .strict();

const SENT = { ok: true, message: "Check your email for a link to confirm your address." };

export async function POST(req: NextRequest) {
  try {
    if (!signupEnabled()) return apiError("Not found", 404);
    const ip = clientIpFrom(req.headers);
    await assertWithinRateLimit({
      bucket: `signup:ip:${ip ?? "unknown"}`,
      max: 5,
      windowMs: 60 * 60 * 1000,
      message: "Too many sign-ups from here. Try again in an hour.",
    });
    const body = schema.parse(await req.json());
    if (body.website) return apiOk(SENT);
    await assertValidTurnstileToken(body.turnstileToken, ip, process.env.TURNSTILE_SECRET_KEY ?? null);
    await requestSignup(body);
    return apiOk(SENT);
  } catch (error) {
    return fromError(error);
  }
}
