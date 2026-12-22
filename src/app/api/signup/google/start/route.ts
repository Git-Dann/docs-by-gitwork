/**
 * GET /api/signup/google/start?businessName=… — "Continue with Google" on /signup (CLAUDE.md
 * §424). Public. 404 unless the sign-up is live and the business Google client is set up. Sends
 * the browser to Google with a one-use state, also set as an httpOnly cookie only the callback
 * receives. Nothing is made until the callback.
 */
import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import { RateLimitedError, assertWithinRateLimit, clientIpFrom } from "@/server/rate-limit";
import { OAUTH_STATE_MINUTES, appBase } from "@/server/connections/oauth-state";
import { SignupError } from "@/server/billing/signup";
import { SIGNUP_GOOGLE_COOKIE, googleSignupAvailable, startGoogleSignup } from "@/server/billing/signup-google";

export const dynamic = "force-dynamic";

const back = (message: string) => NextResponse.redirect(`${appBase()}/signup?google_error=${encodeURIComponent(message)}`);

export async function GET(req: NextRequest) {
  if (!googleSignupAvailable()) return apiError("Not found", 404);
  try {
    const ip = clientIpFrom(req.headers) ?? "unknown";
    await assertWithinRateLimit({
      bucket: `signup-google:ip:${ip}`,
      max: 10,
      windowMs: 60 * 60 * 1000,
      message: "Too many sign-ups from here. Try again in an hour.",
    });
    const { state, url } = await startGoogleSignup({
      businessName: req.nextUrl.searchParams.get("businessName") ?? "",
      acceptTerms: req.nextUrl.searchParams.get("acceptTerms") === "1",
    });
    const res = NextResponse.redirect(url);
    res.cookies.set(SIGNUP_GOOGLE_COOKIE.name, state, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: SIGNUP_GOOGLE_COOKIE.path,
      maxAge: OAUTH_STATE_MINUTES * 60,
    });
    return res;
  } catch (error) {
    if (error instanceof SignupError || error instanceof RateLimitedError) return back(error.message);
    console.error("[signup-google] start failed", { error: (error as Error).message });
    return back("Couldn't start signing up with Google. Please try again.");
  }
}
