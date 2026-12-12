/**
 * GET /api/cron/library-refresh — fetch again the links in Dispatch's library whose copy is over a
 * week old (§303). Daily, CRON_SECRET-guarded, scheduled in deploy/crontab. At most 25 a run, one
 * at a time; a link that can't be fetched keeps its last good copy and is marked "needs a look".
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { refreshStaleLinks } from "@/server/dispatch/library";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    return apiOk(await refreshStaleLinks());
  } catch (e) {
    return fromError(e);
  }
}
