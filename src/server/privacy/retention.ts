/**
 * The privacy retention sweep (CLAUDE.md §425), run daily by GET /api/cron/privacy-retention.
 *
 * Deletes rows that have done their job and hold personal data or a credential nobody needs any
 * more. Each window here is what docs/legal/data-retention-schedule.md promises; change both
 * together. `privacy-retention.test.ts` checks the two agree.
 *
 *   - Sign-up links (SignupVerification: an email, a name and a password hash) 7 days after they
 *     were used or expired. A link lives 24 hours.
 *   - Password reset links (PasswordResetToken) 7 days after they were used or expired. A link
 *     lives one hour.
 *   - The iOS app's page-opening codes (WebSessionCode) 7 days after they were used or expired. A
 *     code lives one minute.
 *   - MCP sign-in codes (OAuthAuthCode) 7 days after they were used or expired. A code lives
 *     minutes.
 *   - Half-finished OAuth round trips (OAuthConnectState) once expired (they live 15 minutes).
 *   - Rate-limit counters (RateLimitHit) older than 7 days. Their bucket names carry IP addresses
 *     and email addresses; the longest window any limit counts is 24 hours. The platform's own
 *     housekeeping markers (buckets starting `system:`) are never touched.
 *
 * Never throws for one table: each runs on its own, and a failure is reported in the result.
 */

import { prisma } from "@/lib/prisma";

const DAY = 24 * 60 * 60 * 1000;

/** How long a spent or expired row is kept before the sweep deletes it. */
export const PRIVACY_RETENTION_DAYS = {
  signupVerification: 7,
  passwordResetToken: 7,
  webSessionCode: 7,
  oauthAuthCode: 7,
  rateLimitHit: 7,
} as const;

/** Buckets the sweep never deletes: the platform's own markers (src/server/system-markers.ts). */
export const SYSTEM_BUCKET_PREFIX = "system:";

export function retentionCutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY);
}

/** Spent (used) or expired, and older than the cutoff either way. */
function spentBefore(cutoff: Date) {
  return {
    OR: [{ usedAt: { lt: cutoff } }, { expiresAt: { lt: cutoff } }],
  };
}

export interface RetentionResult {
  deleted: Record<string, number>;
  errors: Record<string, string>;
}

export async function runPrivacyRetention(now: Date = new Date()): Promise<RetentionResult> {
  const jobs: Record<string, () => Promise<{ count: number }>> = {
    signupVerification: () =>
      prisma.signupVerification.deleteMany({ where: spentBefore(retentionCutoff(now, PRIVACY_RETENTION_DAYS.signupVerification)) }),
    passwordResetToken: () =>
      prisma.passwordResetToken.deleteMany({ where: spentBefore(retentionCutoff(now, PRIVACY_RETENTION_DAYS.passwordResetToken)) }),
    webSessionCode: () =>
      prisma.webSessionCode.deleteMany({ where: spentBefore(retentionCutoff(now, PRIVACY_RETENTION_DAYS.webSessionCode)) }),
    oauthAuthCode: () =>
      prisma.oAuthAuthCode.deleteMany({ where: spentBefore(retentionCutoff(now, PRIVACY_RETENTION_DAYS.oauthAuthCode)) }),
    oauthConnectState: () => prisma.oAuthConnectState.deleteMany({ where: { expiresAt: { lt: now } } }),
    rateLimitHit: () =>
      prisma.rateLimitHit.deleteMany({
        where: {
          createdAt: { lt: retentionCutoff(now, PRIVACY_RETENTION_DAYS.rateLimitHit) },
          NOT: { bucket: { startsWith: SYSTEM_BUCKET_PREFIX } },
        },
      }),
  };
  const result: RetentionResult = { deleted: {}, errors: {} };
  for (const [name, run] of Object.entries(jobs)) {
    try {
      result.deleted[name] = (await run()).count;
    } catch (err) {
      result.errors[name] = err instanceof Error ? err.message : String(err);
    }
  }
  return result;
}
