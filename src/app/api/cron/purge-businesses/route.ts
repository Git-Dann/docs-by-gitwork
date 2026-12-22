/**
 * GET /api/cron/purge-businesses — delete every business whose 30 days' grace has run out, then
 * the people it leaves with no business at all (CLAUDE.md §420). Daily, CRON_SECRET-guarded,
 * scheduled in deploy/crontab (docs/vps-crons.md).
 *
 * Each business goes through the same `deletePlatformWorkspace` as an immediate delete, recorded
 * first in Gitwork's own log as `platform.workspace.purged`. Gitwork and Demo Co are never
 * selected and are refused again inside. If this doesn't run, nothing is deleted early: the
 * businesses stay suspended until it does.
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { purgeDueBusinesses } from "@/server/platform/deletion";

export const dynamic = "force-dynamic";
export const maxDuration = 900;

export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    return apiOk(await purgeDueBusinesses());
  } catch (e) {
    return fromError(e);
  }
}
