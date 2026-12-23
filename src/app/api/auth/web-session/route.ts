/**
 * GET /api/auth/web-session?code=… : the link the iOS app opens a wiki page with (CLAUDE.md §442).
 * Uses the code up, signs this browser in, and goes to the page the code was issued for.
 *
 * Public, as every /api/auth route is: the code is the credential. A code that is used, expired
 * or refused still goes to its page, which asks the person to sign in as it always has.
 *
 * ⚠️ Signing a browser in from a link is also how someone could be signed in to an account that
 * isn't theirs. So a link followed from another website never signs anyone in, and a browser
 * already signed in is left as it is.
 */

import { NextRequest, NextResponse } from "next/server";
import { auth, signIn } from "@/auth";
import { APP_WEB_SESSION_PROVIDER } from "@/lib/app-web-session";
import { originFrom } from "@/lib/request-origin";
import { lookUpWebSessionCode } from "@/server/auth/web-session-code";

export const dynamic = "force-dynamic";

function go(request: NextRequest, path: string) {
  const response = NextResponse.redirect(new URL(path, originFrom(request)), 303);
  response.headers.set("Cache-Control", "no-store");
  // The code is in this address: never pass it on to the page.
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code") ?? "";
  const issued = await lookUpWebSessionCode(code);
  if (!issued) return go(request, "/login");

  const fromAnotherSite = request.headers.get("sec-fetch-site") === "cross-site";
  const signedIn = Boolean((await auth())?.user?.id);
  if (!fromAnotherSite && !signedIn) {
    try {
      await signIn(APP_WEB_SESSION_PROVIDER, { code, redirect: false });
    } catch (error) {
      // Auth.js throws for a refused code. The page asks for a sign-in instead.
      console.warn("[web-session] code refused:", error instanceof Error ? error.name : "unknown");
    }
  }
  return go(request, issued.nextPath);
}
