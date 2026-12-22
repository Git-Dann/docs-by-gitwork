/**
 * GET /api/cron/privacy-retention — the daily privacy retention sweep (CLAUDE.md §425): deletes
 * spent sign-up and password-reset links, MCP sign-in codes, expired OAuth round trips and old
 * rate-limit counters. CRON_SECRET-guarded; scheduled in deploy/crontab. What each window is, and
 * why, is in src/server/privacy/retention.ts and docs/legal/data-retention-schedule.md.
 *
 * A tidy-up, not a security control: every row it deletes is already unusable.
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { runPrivacyRetention } from "@/server/privacy/retention";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    return apiOk(await runPrivacyRetention());
  } catch (e) {
    return fromError(e);
  }
}
