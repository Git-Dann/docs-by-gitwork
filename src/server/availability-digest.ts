// Availability digest — a once-a-morning Slack post of who's on approved LEAVE
// (holidays). Absences are deliberately NOT included here: they get their own
// instant post at mark time, so listing them again in the digest just doubled up.
// Runs each weekday morning: Monday posts a week roll-up, Tue–Fri "on leave today".
// Silent when nobody's on leave. Holidays surface here when ACTIVE (no post on booking).

import { prisma } from "@/lib/prisma";
import { getSlackBotToken, postMessage } from "@/server/slack/client";
import {
  formatAvailabilityDigest,
  mondayOf,
  type DigestMode,
} from "@/lib/availability-digest-format";
import { ACTIVE_WORKSPACE } from "@/server/workspaces/gate";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { isNonWorkingDay } from "@/server/backstage-holidays";

const BOOTSTRAP_USER_EMAIL = "owner@gitwork.io";

// Compose the digest text for a workspace + mode. Returns null when nobody's on leave.
// The wording lives in src/lib/availability-digest-format.ts (pure and tested).
export async function buildAvailabilityDigest(
  workspaceId: string,
  mode: DigestMode,
  ref = new Date(),
): Promise<string | null> {
  const today = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate()));
  const monday = mondayOf(today);
  const rangeStart = mode === "weekly" ? monday : today;
  // Mon–Fri: the weekly post is about the working week, and says so in its heading.
  const rangeEnd = mode === "weekly" ? new Date(monday.getTime() + 4 * 86_400_000) : today;

  const leave = await prisma.leaveRequest.findMany({
    where: {
      workspaceId,
      status: "APPROVED",
      startDate: { lte: rangeEnd },
      endDate: { gte: rangeStart },
      // Someone who has left keeps their approved leave on file, but isn't "off".
      user: {
        email: { not: BOOTSTRAP_USER_EMAIL },
        memberships: { some: { workspaceId, ...ACTIVE_MEMBER } },
      },
    },
    include: { user: { select: { name: true, email: true } } },
    orderBy: { startDate: "asc" },
  });

  return formatAvailabilityDigest(
    leave.map((l) => ({
      name: l.user.name?.trim() ? l.user.name : l.user.email,
      type: l.type,
      startDate: l.startDate,
      endDate: l.endDate,
      halfDayStart: l.halfDayStart,
      halfDayEnd: l.halfDayEnd,
    })),
    mode,
    today,
    // Same calendar the post itself keeps, so nobody is "back Fri 25 Dec".
    (d) => isNonWorkingDay(d, "GB"),
  );
}

// Cron entry: post the digest for every workspace that has a digest channel
// configured. Monday (or the week's first working day) → weekly roll-up; other weekdays →
// today; weekends and bank holidays skipped.
export async function runAvailabilityDigest(ref = new Date()): Promise<{ posted: number }> {
  const dow = ref.getUTCDay();
  // No posts on a weekend or an England & Wales bank holiday (§430): it posted on Christmas Day.
  if (isNonWorkingDay(ref, "GB")) return { posted: 0 };
  // The week's roll-up goes out on its first working day, so a bank-holiday Monday moves it to
  // Tuesday rather than skipping it.
  const yesterday = new Date(ref.getTime() - 86_400_000);
  const mode: DigestMode = dow === 1 || (dow === 2 && isNonWorkingDay(yesterday, "GB")) ? "weekly" : "daily";

  const workspaces = await prisma.workspace.findMany({
    // A suspended business gets no posts (§368).
    where: { availabilityDigestChannelId: { not: null }, ...ACTIVE_WORKSPACE },
    select: {
      id: true,
      availabilityDigestChannelId: true,
      slackBotToken: true,
      slackBotTokenEncrypted: true,
    },
  });

  let posted = 0;
  for (const ws of workspaces) {
    // All of one workspace's work inside its own try (§430): a bad stored token or a failed
    // query used to throw out of the loop, so every workspace after it got no post.
    try {
      const token = getSlackBotToken(ws);
      if (!token || !ws.availabilityDigestChannelId) continue;
      const text = await buildAvailabilityDigest(ws.id, mode, ref);
      if (!text) continue;
      const res = await postMessage(token, { channel: ws.availabilityDigestChannelId, text });
      if (res.ok) posted += 1;
    } catch (err) {
      // Skip this workspace; next run retries.
      console.warn(`[availability-digest] ${ws.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { posted };
}
