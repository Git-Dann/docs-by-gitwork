import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { runWaitingSyncs } from "@/server/integrations/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET /api/cron/integrations-now  (VPS crontab, every minute — deploy/crontab)
 *
 * Only what's waiting: items a client's tool has just told us of, and cards just changed here
 * (CLAUDE.md §470). integrations-sync still goes over everything.
 */
export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    return apiOk(await runWaitingSyncs());
  } catch (error) {
    return fromError(error);
  }
}
