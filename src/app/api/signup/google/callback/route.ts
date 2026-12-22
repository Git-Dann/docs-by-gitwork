/**
 * GET /api/signup/google/callback — Google's redirect back after "Continue with Google" on
 * /signup (CLAUDE.md §424). Must be listed as a redirect URI on the business Google client
 * (docs/setup/google-oauth.md). Public: the one-use state, which must equal this browser's
 * httpOnly cookie, and Google's verified ID token are the auth.
 *
 * Made the business: on to /signup/google/finish, which signs the owner in with the business
 * Google client and lands them on /app/welcome. An address with an account already: back to
 * /signup with "You already have an account".
 */
import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import { appBase } from "@/server/connections/oauth-state";
import { SignupError } from "@/server/billing/signup";
import { SIGNUP_GOOGLE_COOKIE, finishGoogleSignup, googleSignupAvailable } from "@/server/billing/signup-google";

export const dynamic = "force-dynamic";

function to(path: string) {
  const res = NextResponse.redirect(`${appBase()}${path}`);
  res.cookies.set(SIGNUP_GOOGLE_COOKIE.name, "", { path: SIGNUP_GOOGLE_COOKIE.path, maxAge: 0 });
  return res;
}

const back = (message: string) => to(`/signup?google_error=${encodeURIComponent(message)}`);

export async function GET(req: NextRequest) {
  if (!googleSignupAvailable()) return apiError("Not found", 404);
  const url = new URL(req.url);
  if (url.searchParams.get("error")) return back("Google sign-up was cancelled.");
  try {
    const outcome = await finishGoogleSignup({
      state: url.searchParams.get("state"),
      cookie: req.cookies.get(SIGNUP_GOOGLE_COOKIE.name)?.value ?? null,
      code: url.searchParams.get("code"),
    });
    if (outcome.kind === "exists") return back("You already have an account. Sign in instead.");
    return to(`/signup/google/finish?email=${encodeURIComponent(outcome.email)}`);
  } catch (error) {
    if (error instanceof SignupError) return back(error.message);
    console.error("[signup-google] callback failed", { error: (error as Error).message });
    return back("Couldn't finish signing up with Google. Please try again.");
  }
}
