/**
 * Seat limits, enforced (CLAUDE.md §368). A plan's `seatLimit` used to be shown in Settings →
 * Billing and Platform → Plans and enforced nowhere, so a business on a 5-seat plan could invite
 * its fiftieth person.
 *
 * Every path that makes someone an ACTIVE member calls `assertSeatAvailable` first: accepting an
 * invite (signed in, or with a new password), a business Google sign-in provisioned from an
 * invite or a domain, Settings → People's direct add, restoring an archived member and
 * reinstating a removed one. Creating an invite is refused once every seat is taken, so nobody
 * is sent a link that can't work. The guard test (seat-limit-entry-points.test.ts) holds them to it.
 *
 * Counting is `countActiveSeats`, which Settings → Billing and the Stripe seat sync use too:
 * every active member, guests included, exactly as the plan bills them. Gitwork's workspace has
 * no limit, ever, and neither does a business with no plan or a plan with no limit.
 *
 * Not atomic: two people accepting invites in the same instant can both take the last seat. That
 * is one seat over at worst, visible in Settings → Billing, and corrected by archiving.
 */

import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { effectiveSeatLimit, seatLimitRefusal } from "@/lib/billing-rules";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";

/** 409: the plan's seats are all taken. `fromError` maps the status. */
export class SeatLimitError extends Error {
  status = 409;
  constructor(message: string) {
    super(message);
    this.name = "SeatLimitError";
  }
}

/** Active members, as the plan counts them. The one count behind the display, the sync and the limit. */
export async function countActiveSeats(workspaceId: string): Promise<number> {
  return prisma.workspaceMember.count({ where: { workspaceId, ...ACTIVE_MEMBER } });
}

/**
 * The business's seat limit and how many are in use; `limit` null means none. A LICENSED business
 * with seats on its licence is held to those instead of the plan's (§422, `effectiveSeatLimit`).
 */
export async function seatUsage(workspaceId: string): Promise<{ limit: number | null; active: number }> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { slug: true, planId: true, billingStatus: true, billingSeats: true },
  });
  if (!ws || ws.slug === HOME_WORKSPACE_SLUG || !ws.planId) return { limit: null, active: 0 };
  const plan = await prisma.plan.findUnique({ where: { id: ws.planId }, select: { seatLimit: true } });
  const limit = effectiveSeatLimit(ws.billingStatus, ws.billingSeats, plan?.seatLimit);
  if (limit === null) return { limit: null, active: 0 };
  return { limit, active: await countActiveSeats(workspaceId) };
}

/** The refusal for adding `adding` active members to this business, or null when they fit. */
export async function seatRefusal(workspaceId: string, adding = 1): Promise<string | null> {
  const { limit, active } = await seatUsage(workspaceId);
  return seatLimitRefusal(limit, active, adding);
}

/** Throws SeatLimitError when `adding` more active members would go past the plan's seat limit. */
export async function assertSeatAvailable(workspaceId: string, adding = 1): Promise<void> {
  const refusal = await seatRefusal(workspaceId, adding);
  if (refusal) throw new SeatLimitError(refusal);
}
