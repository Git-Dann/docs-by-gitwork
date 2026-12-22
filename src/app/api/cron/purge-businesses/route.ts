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
import { runOnce } from "@/server/cron-single-run";

export const dynamic = "force-dynamic";
export const maxDuration = 900;

export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    // `maxDuration` does nothing on the self-hosted server and run-cron.sh hangs up after 330s,
    // so a long run can still be working when a retry starts. Only one runs at a time (§430).
    const result = await runOnce("purge-businesses", () => purgeDueBusinesses(), 900_000);
    return apiOk(result ?? { skipped: "already running" });
  } catch (e) {
    return fromError(e);
  }
}
