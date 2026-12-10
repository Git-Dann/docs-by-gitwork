/**
 * POST /api/integrations/slack/disconnect — clears this workspace's Slack bot token and team id
 * (CLAUDE.md §273). Admin+. Only for Slack added through the shared Foundry app: a pasted-token
 * setup (Gitwork's) is managed in its own section and is never touched here.
 */
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertAtLeastAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { liveConnection } from "@/server/connections/workspace-connections";
import { disconnectSlack } from "@/server/slack/oauth";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertAtLeastAdmin(user);
    if (!(await liveConnection(user.workspaceId, "SLACK"))) {
      return apiError("Slack wasn't added with the Foundry app here, so there is nothing to disconnect.", 409);
    }
    await disconnectSlack(user.workspaceId, user.id);
    return apiOk({ disconnected: true });
  } catch (error) {
    return fromError(error);
  }
}
