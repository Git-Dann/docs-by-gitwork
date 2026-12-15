/**
 * What Dispatch → Settings shows (§156), shared by its route and the MCP (§345). Super Admins
 * only, checked by the caller. Never a secret: only whether one is set.
 */

import { prisma } from "@/lib/prisma";
import { resolveDispatchConfig } from "@/server/dispatch/config";
import { budgetStatus } from "@/server/dispatch/assistant/budget";
import { stopApplies } from "@/server/ai-budget-gate";
import { readSecret } from "@/server/stored-secret";
import { anthropicAdminKey, anthropicAdminKeyFromServer } from "@/server/ai-cost";

export async function dispatchSettingsView(workspaceId: string) {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { dispatchConfig: true, figmaToken: true, anthropicAdminApiKey: true },
  });
  const config = resolveDispatchConfig(ws?.dispatchConfig);
  const spend = await budgetStatus(workspaceId);
  return {
    assistantEnabled: config.assistantEnabled,
    budgetUsd: config.budgetUsd,
    budgetSince: config.budgetSince,
    budgetHardStop: config.budgetHardStop,
    figmaConnected: Boolean(readSecret(ws?.figmaToken)),
    anthropicConnected: Boolean(ws && (await anthropicAdminKey({ id: workspaceId, anthropicAdminApiKey: ws.anthropicAdminApiKey }))),
    /** Set on the server (ANTHROPIC_ADMIN_KEY, Gitwork only, §270), so it can't be changed here. */
    anthropicKeyFromServer: await anthropicAdminKeyFromServer(workspaceId),
    spend,
    /** The hard stop is on and spend has reached the budget: Foundry's AI is paused (§376). */
    hardStopInForce: stopApplies(config.budgetHardStop, spend.spentUsd, spend.budgetUsd),
    slack: await slackWeek(workspaceId),
  };
}

/** The last week in Slack (§306): status and timing only, never the text. */
async function slackWeek(workspaceId: string) {
  const { slackHealth } = await import("@/lib/dispatch/slack-health");
  const days = 7;
  const rows = await prisma.dispatchExchange.findMany({
    where: { workspaceId, createdAt: { gte: new Date(Date.now() - days * 86_400_000) } },
    select: { status: true, latencyMs: true, error: true },
    take: 5000,
  });
  return slackHealth(rows, days);
}
