/**
 * Which Foundry workspace a Slack request belongs to (CLAUDE.md §270).
 *
 * The three Slack endpoints used to try `Workspace.slackTeamId` and then fall back to "any
 * workspace with a signing secret". With one business that was Gitwork; with two it could be
 * either, so one business's Slack could be answered with the other's data and bot token.
 *
 * Now the team id decides. The one fallback is the case that existed before: Gitwork's own
 * workspace, while its `slackTeamId` has not been recorded yet (`backfillSlackTeamId` records it
 * at start-up). It is never another business: their workspaces are only reached by their own id.
 * A request with no team id at all (Slack's URL check while an app is being set up) goes to
 * Gitwork, as it did before; the signature check still proves it came from Gitwork's Slack app.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authTest, getSlackBotToken } from "@/server/slack/client";
import { gitworkWorkspaceId } from "@/server/workspaces/home";

export async function slackWorkspaceForTeam<S extends Prisma.WorkspaceSelect>(
  teamId: string | null | undefined,
  select: S,
): Promise<Prisma.WorkspaceGetPayload<{ select: S }> | null> {
  if (teamId) {
    const byTeam = await prisma.workspace.findFirst({ where: { slackTeamId: teamId }, select });
    if (byTeam) return byTeam;
  }
  const homeId = await gitworkWorkspaceId();
  if (!homeId) return null;
  return prisma.workspace.findFirst({
    // With a team id, only while Gitwork's own is unrecorded (the single-business case);
    // without one, Gitwork's, as before.
    where: teamId ? { id: homeId, slackTeamId: null } : { id: homeId },
    select,
  });
}

/**
 * Start-up: if exactly one workspace has a Slack bot token and its team id is unrecorded, ask
 * Slack (`auth.test`) and record it, so strict routing finds it by id. Never throws; any doubt
 * (two such workspaces, Slack refusing) leaves things as they are.
 */
export async function backfillSlackTeamId(): Promise<string | null> {
  try {
    const candidates = await prisma.workspace.findMany({
      where: { slackTeamId: null, OR: [{ slackBotTokenEncrypted: { not: null } }, { slackBotToken: { not: null } }] },
      select: { id: true, slackBotToken: true, slackBotTokenEncrypted: true },
      take: 2,
    });
    if (candidates.length !== 1) return null;
    const [ws] = candidates;
    const token = getSlackBotToken(ws);
    if (!token) return null;
    const result = await authTest(token);
    const teamId = result.ok ? result.data.team_id : undefined;
    if (!teamId) return null;
    // Another workspace already holding this team id would make routing ambiguous: leave it.
    const taken = await prisma.workspace.findFirst({ where: { slackTeamId: teamId }, select: { id: true } });
    if (taken) return null;
    await prisma.workspace.update({
      where: { id: ws.id },
      data: { slackTeamId: teamId, ...(result.data.team ? { slackTeamName: result.data.team } : {}) },
    });
    return teamId;
  } catch (err) {
    console.warn("[slack] team id backfill skipped:", err instanceof Error ? err.message : err);
    return null;
  }
}
