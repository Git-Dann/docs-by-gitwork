/**
 * Work sent to us (CLAUDE.md §448): any tool that Zapier, Make, n8n or a few lines of code can
 * reach. What arrives goes through the same engine as everything else, so it's matched to cards
 * that are there, compared field by field, and never overwrites an edit silently.
 *
 * The key in the address is the sign-in. Only its hash is kept, it reaches one client's one
 * connection, and it can only add and change that connection's own items: it reads nothing.
 */

import { prisma } from "@/lib/prisma";
import { parsePush } from "@/lib/integrations/feed-map";
import { assertWithinRateLimit } from "@/server/rate-limit";
import { IntegrationError } from "@/server/integrations/connections";
import { runConnectionSync, type SyncOutcome } from "@/server/integrations/engine";
import { hashToken, looksLikeToken } from "@/server/integrations/tokens";
import { assertWorkspaceUsable } from "@/server/workspaces/gate";

export const PUSH_MAX_BYTES = 1024 * 1024;
/** Two at once: the second waits this long for the first. */
const WAITS_MS = [250, 500, 1000, 2000, 4000];

export interface PushResult {
  created: number;
  matched: number;
  updated: number;
  toReview: number;
  /** Rows with neither an id nor a title. */
  skipped: number;
  problems: string[];
}

/** The connection an address belongs to, if it still works and its business may use it. */
export async function connectionForPush(key: string): Promise<{ id: string; workspaceId: string }> {
  const c = looksLikeToken(key) ? await prisma.integrationConnection.findFirst({ where: { pushKeyHash: hashToken(key), provider: "PUSH", status: "CONNECTED" }, select: { id: true, workspaceId: true } }) : null;
  if (!c) throw new IntegrationError("This address isn't in use. Make a new one in Foundry.", 404);
  await assertWorkspaceUsable(c.workspaceId, { use: "write" });
  await assertWithinRateLimit({ bucket: `integration-push:${c.id}`, max: 120, windowMs: 60_000 });
  return c;
}

export async function receivePush(connectionId: string, body: string, form: boolean): Promise<PushResult> {
  const read = parsePush(body, form);
  if ("error" in read) throw new IntegrationError(read.error, 400);
  let r: SyncOutcome = await runConnectionSync(connectionId, { items: read.items });
  for (const ms of WAITS_MS) {
    if (r.status !== "busy") break;
    await new Promise((done) => setTimeout(done, ms));
    r = await runConnectionSync(connectionId, { items: read.items });
  }
  if (r.status !== "synced") throw new IntegrationError("Foundry is still taking in what was sent before. Send it again in a minute.", 503);
  const s = r.stats;
  const problems = [...s.failures, ...(s.notes ?? []), ...(s.partial ? ["Not everything was taken in. Send it again, in smaller batches."] : [])];
  // Nothing worked: say so in a way an automation notices.
  if (s.failed && s.failed === s.issues) throw new IntegrationError(problems[0] ?? "None of it could be taken in.", 422);
  return { created: s.created, matched: s.matched ?? 0, updated: s.updated, toReview: s.toReview ?? 0, skipped: read.skipped, problems };
}
