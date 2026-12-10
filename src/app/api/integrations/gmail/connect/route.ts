import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { apiError } from "@/lib/api-response";
import { findHomeMembership } from "@/server/auth/home-membership";
import { OAUTH_COOKIES, OAUTH_STATE_MINUTES, startOAuthState } from "@/server/connections/oauth-state";

export const dynamic = "force-dynamic";

/**
 * "Connect Gmail" with Gitwork's own Google client. Who may use it is unchanged: anyone signed in
 * (the callback stores the token on the signed-in user). Since §273 the round trip carries a
 * one-use state, stored hashed and set as an httpOnly cookie only the callback receives, so a
 * callback URL lured onto someone else's browser can no longer attach the wrong Gmail to them.
 */
export async function GET() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return apiError("GOOGLE_CLIENT_ID env var not configured", 500);
  }

  const base = process.env.NEXTAUTH_URL ?? "https://foundry.gitwork.co.uk";
  const session = await auth();
  if (!session?.user?.id) {
    // The callback refused a signed-out caller anyway; say so before the trip to Google.
    return NextResponse.redirect(`${base}/app/settings?gmail_error=not_authenticated`);
  }
  const membership = await findHomeMembership(session.user.id);
  const state = await startOAuthState({ provider: "gmail", workspaceId: membership?.workspaceId ?? "", userId: session.user.id });

  const redirectUri = `${base}/api/integrations/gmail/callback`;

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "https://www.googleapis.com/auth/gmail.readonly",
    access_type: "offline",
    prompt: "consent",
    state,
  });

  const res = NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  res.cookies.set(OAUTH_COOKIES.gmail.name, state, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: OAUTH_COOKIES.gmail.path,
    maxAge: OAUTH_STATE_MINUTES * 60,
  });
  return res;
}
