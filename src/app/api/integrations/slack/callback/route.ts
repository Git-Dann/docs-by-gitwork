/**
 * GET /api/integrations/slack/callback — Slack's redirect back after "Add to Slack" (CLAUDE.md §273).
 * Must match the redirect URL in docs/slack-app-manifest.multi.json exactly.
 *
 * Acts only for an Admin+ signed in as the person who started the install, with a one-use,
 * 15-minute state (stored hashed) that equals the httpOnly cookie this browser was given.
 */
import { NextRequest, NextResponse } from "next/server";
import { assertAtLeastAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { CONNECT_RETURN_PATHS, OAUTH_COOKIES, OAuthStateError, appBase, connectReturnPath, consumeOAuthState } from "@/server/connections/oauth-state";
import { SlackInstallError, completeSlackInstall, exchangeSlackCode } from "@/server/slack/oauth";

export const dynamic = "force-dynamic";

function back(query: string, path: string = CONNECT_RETURN_PATHS.settings) {
  const res = NextResponse.redirect(`${appBase()}${path}?${query}`);
  res.cookies.set(OAUTH_COOKIES.slack.name, "", { path: OAUTH_COOKIES.slack.path, maxAge: 0 });
  return res;
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  let user;
  try {
    user = await requireAuthedUser(req);
    assertAtLeastAdmin(user);
  } catch {
    return back(`slack_error=${encodeURIComponent("Only an Admin signed in to Foundry can add Slack.")}`);
  }

  if (url.searchParams.get("error")) return back(`slack_error=${encodeURIComponent("Slack wasn't added: the install was cancelled.")}`);

  try {
    const { workspaceId, payload } = await consumeOAuthState({
      provider: "slack",
      state: url.searchParams.get("state"),
      cookie: req.cookies.get(OAUTH_COOKIES.slack.name)?.value,
      userId: user.id,
    });
    // The state was minted in the workspace the admin was in; they must still be in it.
    if (workspaceId !== user.workspaceId) throw new OAuthStateError("You switched business while Slack was open. Please start again.");
    const code = url.searchParams.get("code");
    if (!code) return back(`slack_error=${encodeURIComponent("Slack's reply was missing its code.")}`);
    const replace = Boolean(payload && typeof payload === "object" && (payload as { replace?: unknown }).replace === true);
    const install = await exchangeSlackCode(code);
    await completeSlackInstall({ workspaceId, actorId: user.id, install, replace });
    return back("slack_connected=1", connectReturnPath(payload));
  } catch (err) {
    const message = err instanceof OAuthStateError || err instanceof SlackInstallError ? err.message : "Couldn't finish adding Slack.";
    if (!(err instanceof OAuthStateError || err instanceof SlackInstallError)) {
      console.error("[integrations] slack callback failed", { error: (err as Error).message });
    }
    return back(`slack_error=${encodeURIComponent(message)}`);
  }
}
