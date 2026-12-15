/**
 * Runs a connection's sync through its provider's adapter (CLAUDE.md §193). The cron calls
 * `runDueSyncs` every five minutes; "Sync now" and a just-completed connect link call
 * `runConnectionSync` directly.
 */

import { prisma } from "@/lib/prisma";
import { runJiraSync, type SyncOutcome } from "@/server/integrations/jira/sync";
import { ACTIVE_WORKSPACE } from "@/server/workspaces/gate";

export async function runConnectionSync(connectionId: string, opts: { full?: boolean } = {}): Promise<SyncOutcome> {
  const c = await prisma.integrationConnection.findUnique({ where: { id: connectionId }, select: { provider: true } });
  if (!c) return { status: "skipped", reason: "connection not found" };
  switch (c.provider) {
    case "JIRA":
      return runJiraSync(connectionId, opts);
  }
}

/** Every live connection, one after another (each holds its own claim, so overlaps are skipped). */
export async function runDueSyncs(): Promise<{ connections: number; synced: number; busy: number; failed: number }> {
  const due = await prisma.integrationConnection.findMany({
    where: { status: "CONNECTED", scopeKey: { not: null }, client: { workspace: ACTIVE_WORKSPACE } }, // §368
    select: { id: true },
    orderBy: { lastSyncedAt: { sort: "asc", nulls: "first" } },
  });
  const summary = { connections: due.length, synced: 0, busy: 0, failed: 0 };
  for (const { id } of due) {
    try {
      const r = await runConnectionSync(id);
      if (r.status === "synced") summary.synced++;
      else if (r.status === "busy") summary.busy++;
    } catch (err) {
      summary.failed++;
      console.error("[integrations] sync failed", { id, error: (err as Error).message });
    }
  }
  return summary;
}
