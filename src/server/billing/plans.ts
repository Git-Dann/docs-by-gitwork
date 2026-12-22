/**
 * Platform → Plans (CLAUDE.md §272). Plans are global and platform-managed; every caller
 * has passed requirePlatformAdmin. Every change is audited against Gitwork's workspace, where
 * platform activity is read.
 *
 * A plan is archived, never deleted: a business keeps its planId, and a Stripe price can still
 * be billing it. At most one plan is the default for sign-ups, enforced here (no unique, §2).
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { recordAuditEntry, type AuditAction } from "@/server/audit-log";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";
import { planPlanInput, BillingInputError, type PlanInput } from "@/lib/billing-rules";
import { WORKSPACE_MODULE_IDS } from "@/lib/workspace-modules";
import type { PlatformPlan } from "@/lib/platform-types";
import { sortPublicPlans } from "@/lib/pricing-rules";

export { BillingInputError };

/** The body Platform → Plans sends. The rules themselves are planPlanInput's. */
export const planInputSchema = z
  .object({
    name: z.string().max(200),
    priceModel: z.enum(["PER_SEAT", "FLAT"]),
    stripePriceId: z.string().max(200).nullable().optional(),
    seatLimit: z.number().int().nullable().optional(),
    modules: z.array(z.string().max(64)).max(64),
    trialDays: z.number().int().optional(),
    isDefault: z.boolean().optional(),
    priceMonthly: z.number().int().nullable().optional(),
    currency: z.string().max(3).nullable().optional(),
    public: z.boolean().optional(),
    description: z.string().max(1000).nullable().optional(),
    features: z.array(z.string().max(500)).max(50).optional(),
    displayPrice: z.string().max(200).nullable().optional(),
    requiresCard: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
    highlight: z.boolean().optional(),
  })
  .strict();

export const planUpdateSchema = planInputSchema
  .partial()
  .extend({ archived: z.boolean().optional(), expectedUpdatedAt: z.string().max(64).optional() })
  .strict();

type PlanRow = Awaited<ReturnType<typeof prisma.plan.findMany>>[number];

function toPlatformPlan(p: PlanRow, workspaces: number): PlatformPlan {
  return {
    id: p.id,
    name: p.name,
    priceModel: p.priceModel,
    stripePriceId: p.stripePriceId,
    seatLimit: p.seatLimit,
    modules: p.modules,
    trialDays: p.trialDays,
    isDefault: p.isDefault,
    priceMonthly: p.priceMonthly,
    currency: p.currency,
    public: p.public,
    description: p.description,
    features: p.features,
    displayPrice: p.displayPrice,
    requiresCard: p.requiresCard,
    sortOrder: p.sortOrder,
    highlight: p.highlight,
    archivedAt: p.archivedAt?.toISOString() ?? null,
    updatedAt: p.updatedAt.toISOString(),
    workspaces,
  };
}

async function homeWorkspaceId(): Promise<string | null> {
  return (await prisma.workspace.findUnique({ where: { slug: HOME_WORKSPACE_SLUG }, select: { id: true } }))?.id ?? null;
}

async function audit(actorId: string, action: AuditAction, target: string, before: unknown, after: unknown) {
  const workspaceId = await homeWorkspaceId();
  if (!workspaceId) return;
  await recordAuditEntry({ workspaceId, actorId, action, target, before, after });
}

export async function listPlans(includeArchived = true): Promise<PlatformPlan[]> {
  const rows = await prisma.plan.findMany({
    where: includeArchived ? {} : { archivedAt: null },
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }],
  });
  const counts = await prisma.workspace.groupBy({
    by: ["planId"],
    where: { planId: { in: rows.map((r) => r.id) } },
    _count: { _all: true },
  });
  const byPlan = new Map(counts.map((c) => [c.planId, c._count._all]));
  return rows.map((r) => toPlatformPlan(r, byPlan.get(r.id) ?? 0));
}

/** The live default plan for sign-ups, if one is set. */
export async function getDefaultPlan() {
  return prisma.plan.findFirst({ where: { isDefault: true, archivedAt: null }, orderBy: { updatedAt: "desc" } });
}

/**
 * The plans anyone may buy (§422): public and not archived, in /pricing's order. What /pricing,
 * the sign-up and Settings → Billing's picker show; never the Stripe ids' secrets (there are none).
 */
export async function listPublicPlans() {
  const rows = await prisma.plan.findMany({ where: { public: true, archivedAt: null } });
  return sortPublicPlans(rows);
}

export async function getLivePlan(id: string) {
  return prisma.plan.findFirst({ where: { id, archivedAt: null } });
}

async function clearOtherDefaults(keepId: string) {
  await prisma.plan.updateMany({ where: { id: { not: keepId }, isDefault: true }, data: { isDefault: false } });
}

export async function createPlan(actorId: string, input: PlanInput): Promise<PlatformPlan> {
  const checked = planPlanInput(input, WORKSPACE_MODULE_IDS);
  const row = await prisma.plan.create({ data: checked });
  if (checked.isDefault) await clearOtherDefaults(row.id);
  await audit(actorId, "platform.plan.created", `plan.${row.id}`, undefined, checked);
  return toPlatformPlan(row, 0);
}

export async function updatePlan(
  actorId: string,
  id: string,
  input: Partial<PlanInput> & { archived?: boolean; expectedUpdatedAt?: string },
): Promise<PlatformPlan> {
  const current = await prisma.plan.findUnique({ where: { id } });
  if (!current) throw Object.assign(new Error("Plan not found"), { status: 404 });
  if (input.expectedUpdatedAt && Date.parse(input.expectedUpdatedAt) !== current.updatedAt.getTime()) {
    throw Object.assign(new Error("Someone else changed this plan since you opened it. Reload to see their change."), { status: 409 });
  }
  const checked = planPlanInput(
    {
      name: input.name ?? current.name,
      priceModel: input.priceModel ?? current.priceModel,
      stripePriceId: input.stripePriceId === undefined ? current.stripePriceId : input.stripePriceId,
      seatLimit: input.seatLimit === undefined ? current.seatLimit : input.seatLimit,
      modules: input.modules ?? current.modules,
      trialDays: input.trialDays ?? current.trialDays,
      isDefault: input.isDefault ?? current.isDefault,
      priceMonthly: input.priceMonthly === undefined ? current.priceMonthly : input.priceMonthly,
      currency: input.currency ?? current.currency,
      public: input.public ?? current.public,
      description: input.description === undefined ? current.description : input.description,
      features: input.features ?? current.features,
      displayPrice: input.displayPrice === undefined ? current.displayPrice : input.displayPrice,
      requiresCard: input.requiresCard ?? current.requiresCard,
      sortOrder: input.sortOrder ?? current.sortOrder,
      highlight: input.highlight ?? current.highlight,
    },
    WORKSPACE_MODULE_IDS,
  );
  const archivedAt = input.archived === undefined ? current.archivedAt : input.archived ? (current.archivedAt ?? new Date()) : null;
  // An archived plan can't be the one sign-ups start on.
  if (archivedAt && checked.isDefault) {
    if (input.isDefault) throw new BillingInputError("An archived plan can't be the default for sign-ups.");
    checked.isDefault = false;
  }
  const row = await prisma.plan.update({ where: { id }, data: { ...checked, archivedAt } });
  if (checked.isDefault) await clearOtherDefaults(id);
  const before = {
    name: current.name,
    priceModel: current.priceModel,
    stripePriceId: current.stripePriceId,
    seatLimit: current.seatLimit,
    modules: current.modules,
    trialDays: current.trialDays,
    isDefault: current.isDefault,
    priceMonthly: current.priceMonthly,
    currency: current.currency,
    public: current.public,
    description: current.description,
    features: current.features,
    displayPrice: current.displayPrice,
    requiresCard: current.requiresCard,
    sortOrder: current.sortOrder,
    highlight: current.highlight,
    archived: !!current.archivedAt,
  };
  await audit(actorId, archivedAt && !current.archivedAt ? "platform.plan.archived" : "platform.plan.updated", `plan.${id}`, before, {
    ...checked,
    archived: !!archivedAt,
  });
  const count = await prisma.workspace.count({ where: { planId: id } });
  return toPlatformPlan(row, count);
}
