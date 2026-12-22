/**
 * GET /api/integrations/google/callback — Google's redirect back after "Connect Google"
 * (CLAUDE.md §273). Must match the redirect URI on the "Foundry (business)" Google client.
 *
 * Acts only for the signed-in person who started it, with a one-use, 15-minute state (stored
 * hashed) that equals the httpOnly cookie this browser was given. The token is exchanged with the
 * business client and stored encrypted on `User.googleBusinessRefreshToken`, apart from Gitwork's.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { assertNotGitworkGoogle } from "@/server/google-business-access";
import { CONNECT_RETURN_PATHS, OAUTH_COOKIES, OAuthStateError, appBase, connectReturnPath, consumeOAuthState } from "@/server/connections/oauth-state";
import { exchangeBusinessGoogleCode, saveBusinessGoogle } from "@/server/google-business-oauth";
import { recordAuditEntry } from "@/server/audit-log";

export const dynamic = "force-dynamic";

function back(query: string, path: string = CONNECT_RETURN_PATHS.settings) {
  const res = NextResponse.redirect(`${appBase()}${path}?${query}`);
  res.cookies.set(OAUTH_COOKIES.google.name, "", { path: OAUTH_COOKIES.google.path, maxAge: 0 });
  return res;
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  let user;
  try {
    user = await requireAuthedUser(req);
  } catch {
    return back(`google_error=${encodeURIComponent("Sign in to Foundry first, then connect Google.")}`);
  }
  const refusal = await assertNotGitworkGoogle(user);
  if (refusal) return back(`google_error=${encodeURIComponent(refusal)}`);
  if (url.searchParams.get("error")) return back(`google_error=${encodeURIComponent("Google wasn't connected: access wasn't allowed.")}`);

  try {
    const { workspaceId, payload } = await consumeOAuthState({
      provider: "google",
      state: url.searchParams.get("state"),
      cookie: req.cookies.get(OAUTH_COOKIES.google.name)?.value,
      userId: user.id,
    });
    const code = url.searchParams.get("code");
    if (!code) return back(`google_error=${encodeURIComponent("Google's reply was missing its code.")}`);
    const tokens = await exchangeBusinessGoogleCode(code);
    await saveBusinessGoogle(user.id, tokens);
    await recordAuditEntry({
      workspaceId,
      actorId: user.id,
      action: "integration.google.connected",
      target: user.id,
      metadata: { scopes: tokens.scopes },
    });
    return back("google_connected=1", connectReturnPath(payload));
  } catch (err) {
    if (err instanceof OAuthStateError) return back(`google_error=${encodeURIComponent(err.message)}`);
    console.error("[integrations] google callback failed", { error: (err as Error).message });
    return back(`google_error=${encodeURIComponent("Couldn't finish connecting Google.")}`);
  }
}
