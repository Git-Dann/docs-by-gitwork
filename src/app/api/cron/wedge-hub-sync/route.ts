import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { ensureBaseRecords } from "@/server/bootstrap";
import { runOnce } from "@/server/cron-single-run";
import { runWedgeHubSync } from "@/server/wedge-hub-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET /api/cron/wedge-hub-sync  (deploy/crontab, nightly)
 *
 * Sends the Wedge client's notes and course-request totals to the Wedge data hub
 * (src/server/wedge-hub-sync.ts, CLAUDE.md §464). Answers `{ skipped }` until
 * WEDGE_COURSE_API_URL and WEDGE_HUB_SEND_KEY are set, and 502 with the counts when the hub
 * didn't take everything, so the cron log shows a failure as one.
 */
export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    // Gitwork only, by design: Wedge is Gitwork's client, and so is the key.
    const { workspace } = await ensureBaseRecords();
    const result = await runOnce("wedge-hub-sync", () => runWedgeHubSync(workspace.id), 290_000);
    if (!result) return apiOk({ running: true });
    if ("ok" in result && !result.ok) {
      const { error, ok: _ok, ...counts } = result;
      void _ok;
      return apiError(error, 502, counts);
    }
    return apiOk(result);
  } catch (error) {
    return fromError(error);
  }
}
