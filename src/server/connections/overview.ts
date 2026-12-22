/**
 * The facts behind Settings → Connections for a business other than Gitwork (CLAUDE.md §424),
 * beside `connectedServicesFor` (§273): how many Slack channels Foundry posts to, when a
 * connection broke, how many people have connected Google, where email is sent from, whose AI
 * runs, and how many clients have connected Jira. Names and counts only, never a credential.
 */

import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { connectionRow } from "@/server/connections/workspace-connections";
import { integrationHealthFor } from "@/server/connections/status";
import { jiraOAuthConfigured } from "@/server/integrations/jira/oauth";
import { isBrokenConnection } from "@/lib/connection-health";
import type { ConnectionsExtras } from "@/lib/connection-cards";

const later = <T>(run: () => PromiseLike<T>): Promise<T> => Promise.resolve().then(run);

function broken(row: { status: "CONNECTED" | "NEEDS_RECONNECT" | "DISCONNECTED"; lastError: string | null; lastCheckedAt: Date | null } | null) {
  if (!row || !isBrokenConnection(row)) return { brokenAt: null, brokenReason: null };
  return { brokenAt: row.lastCheckedAt?.toISOString() ?? null, brokenReason: row.lastError };
}

export async function connectionsExtrasFor(workspaceId: string): Promise<ConnectionsExtras> {
  const [ws, slackRow, githubRow, health, people, googlePeople, jira] = await Promise.all([
    later(() =>
      prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { slackChannels: true, emailProvider: true, emailFromAddress: true, aiProvider: true, platformAiKeysAllowed: true },
      })),
    later(() => connectionRow(workspaceId, "SLACK")),
    later(() => connectionRow(workspaceId, "GITHUB")),
    later(() => integrationHealthFor(workspaceId)),
    later(() => prisma.workspaceMember.count({ where: { workspaceId, ...ACTIVE_MEMBER } })),
    later(() =>
      prisma.workspaceMember.count({
        where: { workspaceId, ...ACTIVE_MEMBER, user: { googleBusinessRefreshToken: { not: null } } },
      })),
    later(() =>
      prisma.integrationConnection.groupBy({
        by: ["status"],
        where: { workspaceId, provider: "JIRA", status: { in: ["CONNECTED", "NEEDS_RECONNECT"] } },
        _count: { _all: true },
      })),
  ]);
  const channels = Array.isArray(ws?.slackChannels) ? ws.slackChannels.length : 0;
  const jiraCount = (status: string) => jira.find((r) => r.status === status)?._count._all ?? 0;
  return {
    slack: { channelCount: channels, ...broken(slackRow) },
    github: broken(githubRow),
    google: { peopleConnected: googlePeople, people },
    email: {
      mode: health.email === "own settings" ? "own" : health.email === "not set up" ? "none" : "foundry",
      provider: ws?.emailProvider ?? null,
      fromAddress: ws?.emailFromAddress ?? null,
    },
    ai: {
      mode: health.ai === "own key" ? "own" : health.ai === "Gitwork's keys" ? "foundry" : "none",
      provider: ws?.aiProvider ?? "ANTHROPIC",
      platformAllowed: ws?.platformAiKeysAllowed === true,
    },
    jira: { configured: jiraOAuthConfigured(), connected: jiraCount("CONNECTED"), needsReconnect: jiraCount("NEEDS_RECONNECT") },
  };
}
