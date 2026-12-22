/**
 * GET /api/integrations/google/connect — "Connect Google" for someone at a business other than
 * Gitwork (CLAUDE.md §273, docs/setup/google-oauth.md). Their own Google account, for their own
 * calendar and files: any member may connect, signed in as themselves.
 *
 * Gitwork's people never come through here: they connect with Gitwork's own Google sign-in, and
 * mixing a token from this client into theirs would break it.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { assertNotGitworkGoogle } from "@/server/google-business-access";
import { OAUTH_COOKIES, OAUTH_STATE_MINUTES, appBase, connectFrom, startOAuthState } from "@/server/connections/oauth-state";
import { businessGoogleClientConfigured, googleBusinessAuthorizeUrl } from "@/server/google-business-oauth";
import { fromError } from "@/lib/api-response";

export const dynamic = "force-dynamic";

const back = (query: string) => NextResponse.redirect(`${appBase()}/app/settings/integrations?${query}`);

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuthedUser(req);
    const refusal = await assertNotGitworkGoogle(user);
    if (refusal) return back(`google_error=${encodeURIComponent(refusal)}`);
    if (!businessGoogleClientConfigured()) {
      return back(`google_error=${encodeURIComponent("Google isn't set up on this server yet.")}`);
    }
    // `from=welcome` brings them back to the welcome page when it's done (§424).
    const from = connectFrom(req.nextUrl.searchParams.get("from"));
    const state = await startOAuthState({
      provider: "google",
      workspaceId: user.workspaceId,
      userId: user.id,
      ...(from ? { payload: { from } } : {}),
    });
    const res = NextResponse.redirect(googleBusinessAuthorizeUrl(state, user.email));
    res.cookies.set(OAUTH_COOKIES.google.name, state, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: OAUTH_COOKIES.google.path,
      maxAge: OAUTH_STATE_MINUTES * 60,
    });
    return res;
  } catch (error) {
    return fromError(error);
  }
}
