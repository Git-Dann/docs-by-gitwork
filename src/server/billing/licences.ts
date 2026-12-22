/**
 * Licence codes (CLAUDE.md §422, docs/setup/licences.md): a plan paid for outside Stripe, for
 * example sold on a marketplace, redeemed without a card.
 *
 * - Platform → Payments → Licences makes them (one to a hundred at a time), lists them with their
 *   uses, and archives them. Every change is audited `platform.licence.*` against Gitwork's
 *   workspace, where platform activity is read.
 * - A code is shown once, when it is made. Only its SHA-256 is kept (`codeHash`).
 * - Redeeming one, at sign-up or in Settings → Billing, makes the business LICENSED on the code's
 *   plan, its modules and its seats, until `licensedUntil` (or for good). Audited
 *   `billing.licence.redeemed`. Gitwork can never redeem one.
 * - A use is taken with a compare-and-set on `redemptions` (`reserveRedemption`), so two people
 *   redeeming the last use of a code at the same instant can't both have it.
 */

import type { PlatformLicence } from "@/lib/payments-types";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { recordBillingEvent } from "@/server/billing/ledger";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";
import {
  LicenceInputError,
  LICENCE_UNKNOWN,
  generateLicenceCode,
  licenceCodePrefix,
  licenceCodesCsv,
  licenceRefusal,
  licensedUntilFor,
  normaliseLicenceCode,
  planLicenceBatch,
  type LicenceBatchInput,
} from "@/lib/licence-rules";

export { LicenceInputError };

/** 400 with the words a person sees: why a code can't be used. */
export class LicenceRedeemError extends Error {
  status = 400;
}

export function hashLicenceCode(canonical: string): string {
  return createHash("sha256").update(canonical).digest("hex");
}

async function homeWorkspaceId(): Promise<string | null> {
  return (await prisma.workspace.findUnique({ where: { slug: HOME_WORKSPACE_SLUG }, select: { id: true } }))?.id ?? null;
}

// ─── Platform → Payments → Licences ──────────────────────────────────────────

export const licenceBatchSchema = z
  .object({
    planId: z.string().min(1).max(64),
    seats: z.number().int().nullable().optional(),
    months: z.number().int().nullable().optional(),
    maxRedemptions: z.number().int().optional(),
    expiresAt: z.string().max(40).nullable().optional(),
    note: z.string().max(1000).nullable().optional(),
    count: z.number().int().optional(),
  })
  .strict();

export type { PlatformLicence };

/**
 * Make a batch of codes. Returns the codes themselves and a CSV of them: the only time they exist
 * outside the buyer's hands. The plan must be live.
 */
export async function createLicenceBatch(
  actorId: string,
  input: LicenceBatchInput,
  now: Date = new Date(),
): Promise<{ codes: string[]; csv: string; ids: string[] }> {
  const batch = planLicenceBatch(input, now);
  const plan = await prisma.plan.findFirst({ where: { id: batch.planId, archivedAt: null }, select: { id: true, name: true } });
  if (!plan) throw new LicenceInputError("That plan doesn't exist, or is archived.");
  const codes: string[] = [];
  const ids: string[] = [];
  const seen = new Set<string>();
  while (codes.length < batch.count) {
    const code = generateLicenceCode((n) => randomBytes(n));
    const codeHash = hashLicenceCode(code);
    // Vanishingly unlikely, but a repeat must never become two rows for one code (no unique, §2).
    if (seen.has(codeHash) || (await prisma.licenceCode.findFirst({ where: { codeHash }, select: { id: true } }))) continue;
    seen.add(codeHash);
    const row = await prisma.licenceCode.create({
      data: {
        codeHash,
        codePrefix: licenceCodePrefix(code),
        planId: plan.id,
        seats: batch.seats,
        months: batch.months,
        maxRedemptions: batch.maxRedemptions,
        expiresAt: batch.expiresAt,
        note: batch.note,
        createdById: actorId,
      },
      select: { id: true },
    });
    codes.push(code);
    ids.push(row.id);
  }
  const home = await homeWorkspaceId();
  if (home) {
    await recordAuditEntry({
      workspaceId: home,
      actorId,
      action: "platform.licence.created",
      target: `plan.${plan.id}`,
      // Never the codes: only who made how many of what.
      after: {
        count: codes.length,
        planId: plan.id,
        seats: batch.seats,
        months: batch.months,
        maxRedemptions: batch.maxRedemptions,
        expiresAt: batch.expiresAt?.toISOString() ?? null,
        note: batch.note,
        prefixes: codes.map(licenceCodePrefix),
      },
    });
  }
  return { codes, ids, csv: licenceCodesCsv(codes, { planName: plan.name, ...batch }) };
}

export async function listLicences(): Promise<PlatformLicence[]> {
  const rows = await prisma.licenceCode.findMany({
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }],
    take: 500,
  });
  const planIds = [...new Set(rows.map((r) => r.planId))];
  const plans = planIds.length ? await prisma.plan.findMany({ where: { id: { in: planIds } }, select: { id: true, name: true } }) : [];
  const planNames = new Map(plans.map((p) => [p.id, p.name]));
  const redemptions = rows.length
    ? await prisma.licenceRedemption.findMany({ where: { codeId: { in: rows.map((r) => r.id) } }, orderBy: { createdAt: "desc" } })
    : [];
  const wsIds = [...new Set(redemptions.map((r) => r.workspaceId))];
  const workspaces = wsIds.length ? await prisma.workspace.findMany({ where: { id: { in: wsIds } }, select: { id: true, name: true } }) : [];
  const wsNames = new Map(workspaces.map((w) => [w.id, w.name]));
  return rows.map((r) => ({
    id: r.id,
    codePrefix: r.codePrefix,
    planId: r.planId,
    planName: planNames.get(r.planId) ?? "Unknown plan",
    seats: r.seats,
    months: r.months,
    maxRedemptions: r.maxRedemptions,
    redemptions: r.redemptions,
    expiresAt: r.expiresAt?.toISOString() ?? null,
    note: r.note,
    archivedAt: r.archivedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    redeemedBy: redemptions
      .filter((x) => x.codeId === r.id)
      .map((x) => ({ workspaceId: x.workspaceId, name: wsNames.get(x.workspaceId) ?? "A deleted business", at: x.createdAt.toISOString() })),
  }));
}

/** Archive a code: nobody can redeem it from now on. Businesses already licensed keep their licence. */
export async function archiveLicence(actorId: string, id: string, now: Date = new Date()): Promise<void> {
  const row = await prisma.licenceCode.findUnique({ where: { id }, select: { id: true, codePrefix: true, archivedAt: true, planId: true } });
  if (!row) throw Object.assign(new Error("Licence code not found"), { status: 404 });
  if (row.archivedAt) return;
  await prisma.licenceCode.update({ where: { id }, data: { archivedAt: now } });
  const home = await homeWorkspaceId();
  if (home) {
    await recordAuditEntry({ workspaceId: home, actorId, action: "platform.licence.archived", target: `licence.${id}`, after: { prefix: row.codePrefix } });
  }
}

// ─── Redeeming ───────────────────────────────────────────────────────────────

type CodeRow = NonNullable<Awaited<ReturnType<typeof prisma.licenceCode.findFirst>>>;
type PlanRow = NonNullable<Awaited<ReturnType<typeof prisma.plan.findFirst>>>;

/** The code someone typed, checked: its row and plan, or a LicenceRedeemError in plain words. */
export async function checkLicenceCode(raw: string, now: Date = new Date()): Promise<{ code: CodeRow; plan: PlanRow; canonical: string }> {
  const canonical = normaliseLicenceCode(raw);
  if (!canonical) throw new LicenceRedeemError(LICENCE_UNKNOWN);
  return checkLicenceHash(hashLicenceCode(canonical), now).then((r) => ({ ...r, canonical }));
}

/** As checkLicenceCode, from a hash kept in a pending sign-up. */
export async function checkLicenceHash(codeHash: string, now: Date = new Date()): Promise<{ code: CodeRow; plan: PlanRow }> {
  const code = await prisma.licenceCode.findFirst({ where: { codeHash } });
  const plan = code ? await prisma.plan.findUnique({ where: { id: code.planId } }) : null;
  const refusal = licenceRefusal(code, plan, now);
  if (refusal) throw new LicenceRedeemError(refusal);
  return { code: code!, plan: plan! };
}

/**
 * Take one use of a code, or throw when there is none left. A compare-and-set: the update only
 * lands if `redemptions` is still the number just read, so of two redeemers racing for a
 * single-use code exactly one wins. A multi-use code under contention retries a few times.
 */
export async function reserveRedemption(codeId: string, now: Date = new Date()): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = await prisma.licenceCode.findUnique({ where: { id: codeId } });
    const plan = code ? await prisma.plan.findUnique({ where: { id: code.planId }, select: { archivedAt: true } }) : null;
    const refusal = licenceRefusal(code, plan, now);
    if (refusal) throw new LicenceRedeemError(refusal);
    const taken = await prisma.licenceCode.updateMany({
      where: { id: codeId, redemptions: code!.redemptions, archivedAt: null },
      data: { redemptions: code!.redemptions + 1 },
    });
    if (taken.count === 1) return;
  }
  throw new LicenceRedeemError("This licence code has already been used.");
}

/** Give a use back, when what it was taken for failed. Never below zero. */
export async function releaseRedemption(codeId: string): Promise<void> {
  await prisma.licenceCode
    .updateMany({ where: { id: codeId, redemptions: { gt: 0 } }, data: { redemptions: { decrement: 1 } } })
    .catch((error: unknown) => console.error("[licence] could not give a use back", codeId, error));
}

export async function recordRedemption(input: {
  codeId: string;
  codePrefix: string;
  workspaceId: string;
  workspaceSlug: string;
  userId: string | null;
  planName: string;
  licensedUntil: Date | null;
  via: "signup" | "settings";
}): Promise<void> {
  await prisma.licenceRedemption.create({
    data: { codeId: input.codeId, workspaceId: input.workspaceId, redeemedById: input.userId, licensedUntil: input.licensedUntil },
  });
  const until = input.licensedUntil
    ? `until ${input.licensedUntil.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`
    : "for good";
  await recordBillingEvent({
    workspaceId: input.workspaceId,
    kind: "licence",
    summary: `Licence code FNDY-${input.codePrefix}-… redeemed: ${input.planName}, ${until}`,
    byUserId: input.userId,
    data: { codeId: input.codeId, via: input.via },
  });
  if (input.userId) {
    await recordAuditEntry({
      workspaceId: input.workspaceId,
      actorId: input.userId,
      action: "billing.licence.redeemed",
      target: `workspace.${input.workspaceSlug}`,
      after: { codeId: input.codeId, prefix: input.codePrefix, licensedUntil: input.licensedUntil?.toISOString() ?? null, via: input.via },
    });
  }
}

/** The pure part of a redemption: what the business's columns become. Exported for tests. */
export function licensedWorkspaceData(
  code: { seats: number | null; months: number | null },
  plan: { id: string; modules: string[] },
  current: { billingStatus: string; licensedUntil: Date | null },
  now: Date,
) {
  const licensedUntil = licensedUntilFor(code.months, now, { status: current.billingStatus, licensedUntil: current.licensedUntil });
  return {
    billingStatus: "LICENSED" as const,
    planId: plan.id,
    licensedUntil,
    billingSeats: code.seats,
    pastDueSince: null,
    ...(plan.modules.length ? { modulesRestricted: true, enabledModules: plan.modules } : {}),
  };
}

export interface RedeemOutcome {
  licensedUntil: string | null;
  planName: string;
  /** A card subscription was set to end at its period end. */
  subscriptionCancelled: boolean;
}

/**
 * Settings → Billing: an existing business redeems a code. Owners only (the caller has checked);
 * never Gitwork or a complimentary business. A business paying by card must say yes to its
 * subscription ending at the period end (`confirmCancel`), which happens before the licence is
 * applied; if Stripe refuses, nothing changes and the use is given back.
 */
export async function redeemForWorkspace(
  input: { workspaceId: string; userId: string; code: string; confirmCancel?: boolean },
  deps: { cancelAtPeriodEnd: (subscriptionId: string, key: string) => Promise<unknown>; stripeOn: boolean },
  now: Date = new Date(),
): Promise<RedeemOutcome> {
  const ws = await prisma.workspace.findUnique({
    where: { id: input.workspaceId },
    select: { id: true, slug: true, billingStatus: true, licensedUntil: true, stripeSubscriptionId: true },
  });
  if (!ws || ws.slug === HOME_WORKSPACE_SLUG || ws.billingStatus === "COMPLIMENTARY") {
    throw Object.assign(new Error("This workspace isn't billed, so it doesn't need a licence."), { status: 404 });
  }
  if (ws.billingStatus === "LICENSED" && ws.licensedUntil === null) {
    throw new LicenceRedeemError("Your licence already never ends. You don't need another code.");
  }
  const { code, plan } = await checkLicenceCode(input.code, now);
  const live = !!ws.stripeSubscriptionId && ws.billingStatus !== "CANCELED" && ws.billingStatus !== "LICENSED";
  if (live && !input.confirmCancel) {
    throw Object.assign(
      new LicenceRedeemError("You pay by card now. Redeeming this code ends your card subscription at the end of the period you've paid for. Confirm to go ahead."),
      { status: 409, needsConfirm: true },
    );
  }
  await reserveRedemption(code.id, now);
  let subscriptionCancelled = false;
  try {
    if (live) {
      if (!deps.stripeOn) throw Object.assign(new Error("Payments aren't switched on, so your card subscription can't be ended. Contact Foundry support."), { status: 409 });
      await deps.cancelAtPeriodEnd(ws.stripeSubscriptionId!, `licence-cancel-${ws.id}-${code.id}`);
      subscriptionCancelled = true;
    }
    const data = licensedWorkspaceData(code, plan, ws, now);
    await prisma.workspace.update({ where: { id: ws.id }, data });
    await recordRedemption({
      codeId: code.id,
      codePrefix: code.codePrefix,
      workspaceId: ws.id,
      workspaceSlug: ws.slug,
      userId: input.userId,
      planName: plan.name,
      licensedUntil: data.licensedUntil,
      via: "settings",
    });
    return { licensedUntil: data.licensedUntil?.toISOString() ?? null, planName: plan.name, subscriptionCancelled };
  } catch (error) {
    // Give the use back whatever failed, so trying again works. A cancellation that did go through
    // is repeated on the retry with the same idempotency key, so Stripe treats it as one.
    await releaseRedemption(code.id);
    throw error;
  }
}
