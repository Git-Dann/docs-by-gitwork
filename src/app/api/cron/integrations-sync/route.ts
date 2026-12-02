import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { runDueSyncs } from "@/server/integrations/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET /api/cron/integrations-sync  (VPS crontab, every 5 minutes — deploy/crontab)
 *
 * Pulls what changed in every connected client tool (Jira first) onto the client's board.
 * CLAUDE.md §192. Each connection holds its own claim, so a slow run is skipped, not doubled.
 */
export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    return apiOk(await runDueSyncs());
  } catch (error) {
    return fromError(error);
  }
}
