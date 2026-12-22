/**
 * GET /api/cron/connection-health — daily (deploy/crontab). Checks each business's own Slack and
 * GitHub with the provider and tells its Super Admins, once per break, when one needs reconnecting
 * (src/server/connections/health-alerts.ts, CLAUDE.md §424). CRON_SECRET-guarded. Never Gitwork.
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { runConnectionHealth } from "@/server/connections/health-alerts";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    return apiOk(await runConnectionHealth());
  } catch (e) {
    return fromError(e);
  }
}
