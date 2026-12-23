/**
 * Deleting a business with 30 days to change its mind (CLAUDE.md §420).
 *
 *   1. ASK. A platform admin (on the business's page) or the business's own Super Admin (Settings
 *      → Privacy & data) types the business's address to confirm. The business is suspended at
 *      once, its Stripe subscription is cancelled, and its owner is emailed a link to download
 *      everything, which works until the day it goes.
 *   2. WAIT. For 30 days its members see "This business is scheduled for deletion on <date>" and
 *      "Contact support to restore". Only a platform admin can restore it, and choose how it is
 *      billed when it comes back (complimentary, or a trial with an end date).
 *   3. PURGE. /api/cron/purge-businesses, daily, deletes every business whose day has passed,
 *      through the same `deletePlatformWorkspace` as an immediate delete, then deletes the people
 *      who now belong to no business at all, with what is only theirs.
 *
 * Gitwork's workspace and Demo Co are refused at every step. Every step is audited: the request and
 * restore in the business's log, the purge in Gitwork's (which outlives the business).
 *
 * ⚠️ Reads across workspaces, like the rest of src/server/platform. Every caller has passed
 * requirePlatformAdmin, or is the business's own Super Admin asking about their own business, or
 * is the cron.
 */

import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { sendWorkspaceEmail, escapeHtml } from "@/server/email";
import { billingConfigured } from "@/server/billing/config";
import { cancelSubscription } from "@/server/billing/stripe";
import { signToken, verifyToken } from "@/server/signed-token";
import { setWorkspaceSuspension } from "@/server/platform/suspension";
import { deletePlatformWorkspace } from "@/server/platform/workspace-data";
import { appUrl, getPlatformWorkspace } from "@/server/platform/workspaces";
import { HOME_WORKSPACE_SLUG, PlatformConflictError, PlatformInputError, planRestoreBilling } from "@/lib/platform-rules";
import {
  assertDeletable,
  deletionDate,
  deletionDateLabel,
  deletionDue,
  pickOwner,
  type RestoreBilling,
} from "@/lib/business-rules";

/** The suspension reason a deletion request writes. Platform admins see it; the business never does. */
export const DELETION_SUSPENSION_REASON = "Deletion requested";

interface ExportTokenPayload extends Record<string, unknown> {
  /** Workspace id. */
  w: string;
  /** When deletion was requested (ms): a restored-then-re-requested business gets a new link. */
  r: number;
}

/** The export link for a business waiting to be deleted. Valid while that request stands. */
export function exportLinkFor(ws: { id: string; deletionRequestedAt: Date }): string {
  const token = signToken("deletion-export", { w: ws.id, r: ws.deletionRequestedAt.getTime() } satisfies ExportTokenPayload);
  return `${appUrl()}/api/workspace-export/${token}`;
}

/**
 * The business an export link opens, or null: a bad signature, a business that was restored (or
 * asked again, so the link changed), or one whose day has passed.
 */
export async function workspaceForExportToken(token: string, now: Date = new Date()) {
  const payload = verifyToken<ExportTokenPayload>("deletion-export", token);
  if (!payload || typeof payload.w !== "string" || typeof payload.r !== "number") return null;
  const ws = await prisma.workspace.findUnique({
    where: { id: payload.w },
    select: { id: true, name: true, slug: true, deletionRequestedAt: true, deletionScheduledFor: true },
  });
  if (!ws || ws.slug === HOME_WORKSPACE_SLUG || !ws.deletionRequestedAt || !ws.deletionScheduledFor) return null;
  if (ws.deletionRequestedAt.getTime() !== payload.r) return null;
  if (ws.deletionScheduledFor.getTime() <= now.getTime()) return null;
  return ws;
}

/** The business's owner (src/lib/business-rules.ts `pickOwner`), with their name and email. */
export async function businessOwner(workspaceId: string) {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerUserId: true } });
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId, ...ACTIVE_MEMBER },
    select: { userId: true, role: true, createdAt: true, user: { select: { name: true, email: true } } },
  });
  return pickOwner(members, ws?.ownerUserId ?? null);
}

export interface DeletionRequestResult {
  scheduledFor: string;
  exportUrl: string;
  emailed: boolean;
  stripe: "canceled" | "already_gone" | "not_billed" | "failed";
}

/** Ask for a business to be deleted in 30 days. See the module comment. */
export async function requestWorkspaceDeletion(
  actor: { id: string },
  workspaceId: string,
  confirmSlug: string,
  via: "platform" | "business",
  now: Date = new Date(),
): Promise<DeletionRequestResult> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, name: true, slug: true, isDemo: true, deletionRequestedAt: true, stripeSubscriptionId: true },
  });
  if (!ws) throw Object.assign(new Error("Business not found"), { status: 404 });
  assertDeletable(ws, confirmSlug);

  const scheduledFor = deletionDate(now);
  // Only if nobody asked in the meantime: two clicks make one request.
  const claimed = await prisma.workspace.updateMany({
    where: { id: ws.id, deletionRequestedAt: null },
    data: { deletionRequestedAt: now, deletionScheduledFor: scheduledFor, deletionRequestedById: actor.id },
  });
  if (claimed.count !== 1) throw new PlatformConflictError("This business is already waiting to be deleted.");

  await setWorkspaceSuspension(actor.id, ws.id, { suspend: true, reason: DELETION_SUSPENSION_REASON }, now);

  let stripe: DeletionRequestResult["stripe"] = "not_billed";
  if (ws.stripeSubscriptionId && billingConfigured()) {
    try {
      stripe = await cancelSubscription(ws.stripeSubscriptionId);
    } catch (error) {
      // The deletion stands: a platform admin can cancel it in Stripe by hand. Recorded below.
      stripe = "failed";
      console.error("[deletion] cancelling the subscription failed", { workspaceId: ws.id, error });
    }
  }

  const exportUrl = exportLinkFor({ id: ws.id, deletionRequestedAt: now });
  const owner = await businessOwner(ws.id);
  let emailed = false;
  if (owner?.user.email) {
    const when = deletionDateLabel(scheduledFor);
    const res = await sendWorkspaceEmail({
      // Foundry's own sender: the business is suspended and its own email settings are going.
      workspaceId: null,
      to: owner.user.email,
      subject: `${ws.name} will be deleted on ${when}`,
      text: deletionEmailText(ws.name, when, exportUrl),
      html: deletionEmailHtml(ws.name, when, exportUrl),
    }).catch(() => ({ ok: false }));
    emailed = !!res.ok;
  }

  await recordAuditEntry({
    workspaceId: ws.id,
    actorId: actor.id,
    action: "platform.workspace.deletion_requested",
    target: `workspace.${ws.slug}`,
    after: { deletionScheduledFor: scheduledFor.toISOString(), via, stripe, emailed },
  });

  return { scheduledFor: scheduledFor.toISOString(), exportUrl, emailed, stripe };
}

function deletionEmailText(name: string, when: string, url: string): string {
  return [
    `${name} has been asked to be deleted from Foundry.`,
    "",
    `It is suspended now, and everything in it will be deleted on ${when}.`,
    "",
    `Download a copy of everything before then: ${url}`,
    "",
    "Changed your mind? Reply to this email or contact Foundry support before that date and we can restore it.",
  ].join("\n");
}

function deletionEmailHtml(name: string, when: string, url: string): string {
  const n = escapeHtml(name);
  return `<p>${n} has been asked to be deleted from Foundry.</p>
<p>It is suspended now, and everything in it will be deleted on <strong>${escapeHtml(when)}</strong>.</p>
<p><a href="${escapeHtml(url)}">Download a copy of everything</a> before then. The link works until that date.</p>
<p>Changed your mind? Contact Foundry support before that date and we can restore it.</p>`;
}

/**
 * Restore a business waiting to be deleted: off the purge list, suspension lifted, and billed the
 * way the platform admin chose. Platform admins only; never once its day has passed.
 */
export async function restoreWorkspace(actorId: string, workspaceId: string, billing: RestoreBilling, now: Date = new Date()) {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      id: true,
      slug: true,
      deletionRequestedAt: true,
      deletionScheduledFor: true,
      billingStatus: true,
      trialEndsAt: true,
      stripeSubscriptionId: true,
    },
  });
  if (!ws) throw Object.assign(new Error("Business not found"), { status: 404 });
  if (ws.slug === HOME_WORKSPACE_SLUG) throw new PlatformInputError("Gitwork's own workspace is never deleted.");
  if (!ws.deletionRequestedAt) throw new PlatformConflictError("This business isn't waiting to be deleted.");
  if (deletionDue(ws.deletionScheduledFor, now)) throw new PlatformConflictError("Its deletion day has passed, so it can't be restored.");
  // Work out the billing BEFORE writing anything. It used to clear the schedule and lift the
  // suspension first, then ask the ordinary Billing save for a trial, which refuses a trial end
  // on a CANCELED business (the state a deletion request leaves it in): the restore threw half
  // done, leaving a business off the purge list but read-only.
  const next = planRestoreBilling(
    { slug: ws.slug, trialEndsAt: ws.trialEndsAt?.toISOString() ?? null },
    billing,
    now,
  );

  // One write, so a restore either happens whole or not at all. The subscription id goes too:
  // the deletion request cancelled it, and a stale id makes checkout think it is still paying.
  await prisma.workspace.update({
    where: { id: ws.id },
    data: {
      deletionRequestedAt: null,
      deletionScheduledFor: null,
      deletionRequestedById: null,
      suspendedAt: null,
      suspendedReason: null,
      billingStatus: next.billingStatus,
      trialEndsAt: next.trialEndsAt ? new Date(next.trialEndsAt) : null,
      stripeSubscriptionId: null,
    },
  });
  await recordAuditEntry({
    workspaceId: ws.id,
    actorId,
    action: "platform.workspace.restored",
    target: `workspace.${ws.slug}`,
    before: {
      deletionScheduledFor: ws.deletionScheduledFor?.toISOString() ?? null,
      billingStatus: ws.billingStatus,
      trialEndsAt: ws.trialEndsAt?.toISOString() ?? null,
      stripeSubscriptionId: ws.stripeSubscriptionId,
    },
    after: { billing: billing.mode, billingStatus: next.billingStatus, trialEndsAt: next.trialEndsAt, suspended: false },
  });
  return (await getPlatformWorkspace(ws.id))!;
}

/**
 * The rows that are a person's own, not any business's (workspace-scope.ts NOT_BUSINESS_DATA),
 * deleted before the person. Most cascade from User already; listing them makes the intent plain
 * and covers any that don't.
 */
async function deletePersonalRows(userId: string, email: string) {
  await prisma.$transaction([
    prisma.webPushSubscription.deleteMany({ where: { userId } }),
    prisma.deviceToken.deleteMany({ where: { userId } }),
    prisma.notificationPreference.deleteMany({ where: { userId } }),
    prisma.passwordResetToken.deleteMany({ where: { userId } }),
    prisma.webSessionCode.deleteMany({ where: { userId } }),
    prisma.oAuthAuthCode.deleteMany({ where: { userId } }),
    prisma.oAuthToken.deleteMany({ where: { userId } }),
    prisma.signupVerification.deleteMany({ where: { email } }),
    prisma.user.delete({ where: { id: userId } }),
  ]);
}

/**
 * Delete the people in `userIds` who now belong to no business at all (no WorkspaceMember row,
 * archived or not), with what is only theirs. Anyone still in another business is kept, and so
 * is any platform admin. One person failing never stops the rest.
 */
export async function purgeOrphanUsers(userIds: string[]): Promise<{ deleted: number; kept: number; failed: number }> {
  let deleted = 0;
  let kept = 0;
  let failed = 0;
  for (const userId of [...new Set(userIds)]) {
    try {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, isPlatformAdmin: true, _count: { select: { memberships: true } } },
      });
      if (!user) continue;
      if (user._count.memberships > 0 || user.isPlatformAdmin) {
        kept++;
        continue;
      }
      await deletePersonalRows(user.id, user.email);
      deleted++;
    } catch (error) {
      failed++;
      console.error("[purge-businesses] could not delete a person", { userId, error });
    }
  }
  return { deleted, kept, failed };
}

export interface PurgeRun {
  purged: { id: string; slug: string }[];
  failed: { id: string; slug: string; error: string }[];
  users: { deleted: number; kept: number; failed: number };
}

/**
 * The daily purge: every business whose deletion day has passed, then the people it leaves with
 * no business. Gitwork and Demo Co are never selected, and `deletePlatformWorkspace` refuses them
 * again.
 */
export async function purgeDueBusinesses(now: Date = new Date()): Promise<PurgeRun> {
  const due = await prisma.workspace.findMany({
    where: {
      deletionRequestedAt: { not: null },
      deletionScheduledFor: { lte: now },
      isDemo: false,
      slug: { not: HOME_WORKSPACE_SLUG },
    },
    select: { id: true, slug: true, deletionScheduledFor: true },
    orderBy: { deletionScheduledFor: "asc" },
    take: 20,
  });
  const run: PurgeRun = { purged: [], failed: [], users: { deleted: 0, kept: 0, failed: 0 } };
  const people: string[] = [];
  for (const ws of due) {
    if (!deletionDue(ws.deletionScheduledFor, now)) continue;
    try {
      // includes-archived: an archived member's account is just as orphaned once the business goes.
      const members = await prisma.workspaceMember.findMany({ where: { workspaceId: ws.id }, select: { userId: true } });
      await deletePlatformWorkspace(null, ws.id, ws.slug, { scheduled: true });
      people.push(...members.map((m) => m.userId));
      run.purged.push({ id: ws.id, slug: ws.slug });
    } catch (error) {
      run.failed.push({ id: ws.id, slug: ws.slug, error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (people.length) {
    run.users = await purgeOrphanUsers(people);
    const home = await prisma.workspace.findUnique({ where: { slug: HOME_WORKSPACE_SLUG }, select: { id: true } });
    if (home && run.users.deleted) {
      await recordAuditEntry({
        workspaceId: home.id,
        actorId: null,
        action: "platform.users.purged",
        target: "users",
        after: { ...run.users, businesses: run.purged.map((p) => p.slug) },
      });
    }
  }
  return run;
}
