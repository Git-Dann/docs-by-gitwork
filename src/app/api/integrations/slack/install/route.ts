/**
 * GET /api/integrations/slack/install — "Add to Slack" (CLAUDE.md §273, docs/setup/slack-app.md).
 *
 * Admin+, signed in as themselves. Sends the browser to Slack with a one-use state that is stored
 * hashed and also set as an httpOnly cookie only the callback receives. A workspace whose Slack is
 * set up with a pasted token (Gitwork's way) is never replaced unless `?replace=1` says the admin
 * confirmed it in Settings.
 */
import { NextRequest, NextResponse } from "next/server";
import { assertAtLeastAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { OAUTH_COOKIES, OAUTH_STATE_MINUTES, appBase, connectFrom, startOAuthState } from "@/server/connections/oauth-state";
import { SlackInstallError, assertSlackInstallAllowed, slackAuthorizeUrl } from "@/server/slack/oauth";
import { fromError } from "@/lib/api-response";

export const dynamic = "force-dynamic";

const back = (query: string) => NextResponse.redirect(`${appBase()}/app/settings/integrations?${query}`);

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuthedUser(req);
    assertAtLeastAdmin(user);
    const replace = req.nextUrl.searchParams.get("replace") === "1";
    try {
      await assertSlackInstallAllowed(user.workspaceId, replace);
    } catch (err) {
      if (err instanceof SlackInstallError) return back(`slack_error=${encodeURIComponent(err.message)}`);
      throw err;
    }
    // `from=welcome` brings them back to the welcome page when it's done (§424).
    const from = connectFrom(req.nextUrl.searchParams.get("from"));
    const state = await startOAuthState({
      provider: "slack",
      workspaceId: user.workspaceId,
      userId: user.id,
      payload: from ? { replace, from } : { replace },
    });
    const res = NextResponse.redirect(slackAuthorizeUrl(state));
    const cookie = OAUTH_COOKIES.slack;
    res.cookies.set(cookie.name, state, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: cookie.path,
      maxAge: OAUTH_STATE_MINUTES * 60,
    });
    return res;
  } catch (error) {
    return fromError(error);
  }
}
