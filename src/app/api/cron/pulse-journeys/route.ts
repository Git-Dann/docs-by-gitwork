import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { runDueJourneys } from "@/server/pulse-journeys/schedule";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Walks the journeys that are due (hourly or daily), one browser at a time. Every ten minutes
 * from deploy/crontab; each journey keeps to its own schedule.
 */
export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    return apiOk(await runDueJourneys());
  } catch (error) {
    return fromError(error);
  }
}
