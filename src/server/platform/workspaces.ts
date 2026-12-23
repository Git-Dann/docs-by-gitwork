/**
 * The Platform console's view of every business on Foundry, and the one change it can
 * make: which modules a business has, whether it may use Gitwork's AI keys, and creating
 * a new business with an owner invite.
 *
 * ⚠️ This module reads ACROSS workspaces on purpose. It is the only place that should,
 * and Phase 2 of docs/multi-tenant-roadmap.md adds a sweep that allow-lists this
 * folder by name, so the exception stays explicit. Every caller must have passed
 * requirePlatformAdmin first; nothing here checks it again.
 */

import type { Prisma, WorkspaceBillingStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { newInviteToken } from "@/server/invite-token";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { recordAuditEntry, type AuditAction } from "@/server/audit-log";
import { DEFAULT_WORKSPACE_SLUG } from "@/server/proposals";
import type {
  PlatformAuditItem,
  PlatformAuditPage,
  PlatformBillingUpdate,
  PlatformWorkspace,
  PlatformWorkspacePage,
  PlatformWorkspaceUpdate,
} from "@/lib/platform-types";
import { planNewBusiness, planWorkspaceBillingUpdate, planWorkspaceUpdate, type NewBusinessInput, type PlatformWorkspaceQuery } from "@/lib/platform-rules";
import { DEFAULT_TRIAL_DAYS, billingAccess } from "@/lib/billing-rules";
import { DEFAULT_BUSINESS_MODULES } from "@/lib/workspace-modules";
import { normaliseAllowedDomains } from "@/lib/email-domains";
import { HOME_WORKSPACE_SLUG, PlatformInputError } from "@/lib/platform-rules";
import { sendWorkspaceEmail } from "@/server/email";
import { integrationHealthFor } from "@/server/connections/status";
import { loadWorkspaceIdentity } from "@/server/workspace-identity";
import { renderWelcomeEmail } from "@/server/welcome-email";
import { seedBusinessTemplates } from "@/server/documents/business-templates";
export { PlatformConflictError, PlatformInputError, planWorkspaceUpdate } from "@/lib/platform-rules";

/** Every platform action is recorded under this prefix, in the target workspace's audit log. */
export const PLATFORM_AUDIT_PREFIX = "platform.";

/** What else a single business's Activity tab shows (§420): support visits and help requests. */
export const BUSINESS_ACTIVITY_PREFIXES = ["support.access.", "help.request.", "workspace.export."] as const;

const WORKSPACE_SELECT = {
  id: true,
  name: true,
  slug: true,
  createdAt: true,
  updatedAt: true,
  modulesRestricted: true,
  enabledModules: true,
  disabledModules: true,
  platformAiKeysAllowed: true,
  allowedEmailDomains: true,
  billingStatus: true,
  planId: true,
  trialEndsAt: true,
  pastDueSince: true,
  licensedUntil: true,
  stripeCustomerId: true,
  stripeSubscriptionId: true,
  billingSeats: true,
  isDemo: true,
  suspendedAt: true,
  suspendedReason: true,
  deletionRequestedAt: true,
  deletionScheduledFor: true,
  _count: { select: { members: { where: { ...ACTIVE_MEMBER } } } },
} as const satisfies Prisma.WorkspaceSelect;

type WorkspaceRow = Prisma.WorkspaceGetPayload<{ select: typeof WORKSPACE_SELECT }>;

function toPlatformWorkspace(w: WorkspaceRow, planNames: Map<string, string> = new Map()): PlatformWorkspace {
  return {
    id: w.id,
    name: w.name,
    slug: w.slug,
    createdAt: w.createdAt.toISOString(),
    updatedAt: w.updatedAt.toISOString(),
    isHome: w.slug === DEFAULT_WORKSPACE_SLUG,
    activeMembers: w._count.members,
    modulesRestricted: w.modulesRestricted,
    enabledModules: w.enabledModules,
    platformAiKeysAllowed: w.platformAiKeysAllowed,
    allowedEmailDomains: w.allowedEmailDomains,
    billing: {
      status: w.billingStatus,
      planId: w.planId,
      planName: w.planId ? (planNames.get(w.planId) ?? null) : null,
      trialEndsAt: w.trialEndsAt?.toISOString() ?? null,
      pastDueSince: w.pastDueSince?.toISOString() ?? null,
      licensedUntil: w.licensedUntil?.toISOString() ?? null,
      stripeCustomerId: w.stripeCustomerId,
      stripeSubscriptionId: w.stripeSubscriptionId,
      billingSeats: w.billingSeats,
      access: billingAccess({ status: w.billingStatus, trialEndsAt: w.trialEndsAt, pastDueSince: w.pastDueSince, licensedUntil: w.licensedUntil }).access,
    },
    isDemo: w.isDemo,
    suspendedAt: w.suspendedAt?.toISOString() ?? null,
    suspendedReason: w.suspendedReason,
    deletionRequestedAt: w.deletionRequestedAt?.toISOString() ?? null,
    deletionScheduledFor: w.deletionScheduledFor?.toISOString() ?? null,
  };
}

async function planNamesFor(rows: { planId: string | null }[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((r) => r.planId).filter((id): id is string => !!id))];
  if (!ids.length) return new Map();
  const plans = await prisma.plan.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(plans.map((p) => [p.id, p.name]));
}

/** Pure: the query as a Prisma filter. Exported for tests. */
export function platformWorkspaceWhere(q: Pick<PlatformWorkspaceQuery, "q" | "modules" | "ai">): Prisma.WorkspaceWhereInput {
  const and: Prisma.WorkspaceWhereInput[] = [];
  if (q.q) {
    and.push({
      OR: [{ name: { contains: q.q, mode: "insensitive" } }, { slug: { contains: q.q, mode: "insensitive" } }],
    });
  }
  if (q.modules === "every") and.push({ modulesRestricted: false });
  if (q.modules === "chosen") and.push({ modulesRestricted: true });
  if (q.ai === "gitwork") and.push({ platformAiKeysAllowed: true });
  if (q.ai === "own") and.push({ platformAiKeysAllowed: false });
  return and.length ? { AND: and } : {};
}

/**
 * One page of businesses. Counting, sorting and paging happen in the database, so the
 * console costs the same with five businesses or five thousand. The page is clamped to
 * the last one, so a narrowing filter never lands on an empty page.
 */
export async function listPlatformWorkspaces(q: PlatformWorkspaceQuery): Promise<PlatformWorkspacePage> {
  const where = platformWorkspaceWhere(q);
  const total = await prisma.workspace.count({ where });
  const pages = Math.max(1, Math.ceil(total / q.pageSize));
  const page = Math.min(q.page, pages - 1);
  // Members sorts on every membership (Prisma can't order by a filtered count); the
  // column shows active members. Close enough to order a list, and stated here.
  const orderBy: Prisma.WorkspaceOrderByWithRelationInput[] =
    q.sort === "name"
      ? [{ name: q.dir }, { id: "asc" }]
      : q.sort === "members"
        ? [{ members: { _count: q.dir } }, { id: "asc" }]
        : [{ createdAt: q.dir }, { id: "asc" }];
  const rows = await prisma.workspace.findMany({
    where,
    orderBy,
    skip: page * q.pageSize,
    take: q.pageSize,
    select: WORKSPACE_SELECT,
  });
  const names = await planNamesFor(rows);
  return { workspaces: rows.map((r) => toPlatformWorkspace(r, names)), total, page, pageSize: q.pageSize };
}

export async function getPlatformWorkspace(id: string): Promise<PlatformWorkspace | null> {
  const row = await prisma.workspace.findUnique({ where: { id }, select: WORKSPACE_SELECT });
  if (!row) return null;
  // Integration health for the business popup (§273). A failure here never hides the business.
  const integrations = await integrationHealthFor(id).catch(() => undefined);
  return { ...toPlatformWorkspace(row, await planNamesFor([row])), ...(integrations ? { integrations } : {}) };
}

export async function updatePlatformWorkspace(
  actorId: string,
  workspaceId: string,
  input: PlatformWorkspaceUpdate,
): Promise<PlatformWorkspace> {
  const current = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, slug: true, updatedAt: true, modulesRestricted: true, enabledModules: true, disabledModules: true, platformAiKeysAllowed: true },
  });
  if (!current) throw Object.assign(new Error("Workspace not found"), { status: 404 });

  const { changed, before, next } = planWorkspaceUpdate({ ...current, updatedAt: current.updatedAt.toISOString() }, input);
  if (changed) {
    await prisma.workspace.update({ where: { id: workspaceId }, data: next });
    await recordAuditEntry({
      workspaceId,
      actorId,
      action: "platform.workspace.settings_changed",
      target: `workspace.${current.slug}`,
      before,
      after: next,
    });
  }
  return (await getPlatformWorkspace(workspaceId))!;
}

export async function listPlatformAudit(q: { page: number; pageSize: number; workspaceId: string | null }): Promise<PlatformAuditPage> {
  // One business's activity (its page in Platform, §420) also shows the support visits it
  // allowed and the help it asked for; the platform-wide feed stays platform actions only.
  const where: Prisma.AuditLogWhereInput = q.workspaceId
    ? {
        workspaceId: q.workspaceId,
        OR: [PLATFORM_AUDIT_PREFIX, ...BUSINESS_ACTIVITY_PREFIXES].map((p) => ({ action: { startsWith: p } })),
      }
    : { action: { startsWith: PLATFORM_AUDIT_PREFIX } };
  const total = await prisma.auditLog.count({ where });
  const pages = Math.max(1, Math.ceil(total / q.pageSize));
  const page = Math.min(q.page, pages - 1);
  const rows = await prisma.auditLog.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: page * q.pageSize,
    take: q.pageSize,
    select: {
      id: true,
      action: true,
      createdAt: true,
      before: true,
      after: true,
      workspace: { select: { name: true } },
      actor: { select: { name: true, email: true } },
    },
  });
  return {
    entries: rows.map(
      (r): PlatformAuditItem => ({
        id: r.id,
        action: r.action,
        workspaceName: r.workspace?.name ?? "—",
        actorName: r.actor?.name ?? r.actor?.email ?? "Someone",
        createdAt: r.createdAt.toISOString(),
        before: r.before,
        after: r.after,
      }),
    ),
    total,
    page,
    pageSize: q.pageSize,
  };
}

/** How long a new business's owner invite stays usable. */
export const OWNER_INVITE_TTL_DAYS = 14;

export interface NewBusinessResult {
  workspace: PlatformWorkspace;
  inviteUrl: string;
  emailed: boolean;
  emailError: string | null;
}

export function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "");
}

/**
 * The one way a business's workspace is made, shared by the Platform console and the public
 * sign-up (§272), so both get the same modules and AI settings. A business never gets
 * Gitwork's AI keys. With a plan, it gets that plan's modules instead of the default bundle.
 * Billing is COMPLIMENTARY unless a trial is asked for (the column's default).
 * It is the only place `onboardingRequired` is set (§274): a business made here is shown round;
 * every workspace that existed before, Gitwork included, keeps the column's default of false.
 */
export async function createBusinessWorkspace(input: {
  name: string;
  baseSlug: string;
  modules?: readonly string[] | null;
  /**
   * A trial by default (§272). Buying Foundry (§422) makes it ACTIVE with its Stripe ids, or
   * LICENSED with the licence's end and seats.
   */
  billing?: {
    planId: string | null;
    trialEndsAt?: Date | null;
    status?: "TRIALING" | "ACTIVE" | "LICENSED";
    licensedUntil?: Date | null;
    stripeCustomerId?: string | null;
    stripeSubscriptionId?: string | null;
    billingSeats?: number | null;
  };
}, opts: { db?: Prisma.TransactionClient } = {}): Promise<{ id: string; slug: string; modules: string[] }> {
  // Inside a caller's transaction (a sign-up makes the workspace and its owner together, §430),
  // the starter templates wait for the caller to seed them after the commit: a failed query
  // inside a Postgres transaction aborts the rest of it, and seeding is allowed to fail.
  const db = opts.db ?? prisma;
  // A free slug: the name's, else the name's with -2, -3 …
  let slug = input.baseSlug;
  for (let n = 2; await db.workspace.findUnique({ where: { slug }, select: { id: true } }); n += 1) {
    slug = `${input.baseSlug}-${n}`;
  }
  const modules = input.modules?.length ? [...input.modules] : [...DEFAULT_BUSINESS_MODULES];
  const workspace = await db.workspace.create({
    data: {
      name: input.name,
      slug,
      modulesRestricted: true,
      enabledModules: modules,
      platformAiKeysAllowed: false,
      onboardingRequired: true,
      ...(input.billing
        ? {
            billingStatus: input.billing.status ?? ("TRIALING" as const),
            planId: input.billing.planId,
            trialEndsAt: input.billing.trialEndsAt ?? null,
            licensedUntil: input.billing.licensedUntil ?? null,
            stripeCustomerId: input.billing.stripeCustomerId ?? null,
            stripeSubscriptionId: input.billing.stripeSubscriptionId ?? null,
            billingSeats: input.billing.billingSeats ?? null,
          }
        : {}),
    },
    select: { id: true, slug: true },
  });
  if (!opts.db) await seedNewBusinessTemplates(workspace);
  return { ...workspace, modules };
}

/**
 * A new business's own starter templates (§423). A failure here never stops the business being
 * made; the script `scripts/seed-business-templates.ts` can fill them in later.
 */
export async function seedNewBusinessTemplates(workspace: { id: string; slug: string }): Promise<void> {
  await seedBusinessTemplates(prisma, workspace.id, { apply: true }).catch((error: unknown) => {
    console.error("[business-templates] seeding failed", workspace.slug, error);
  });
}

/**
 * Create a business for a customer (multi-tenant Phase 3, "created by us"). The workspace
 * gets the default module bundle and only its own AI keys; its owner gets an invite,
 * addressed to them, that makes them its Super Admin. Nothing is copied from Gitwork.
 */
export async function createPlatformBusiness(actorId: string, input: NewBusinessInput): Promise<NewBusinessResult> {
  const plan = planNewBusiness(input);
  const workspace = await createBusinessWorkspace({ name: plan.name, baseSlug: plan.slug });
  const slug = workspace.slug;
  const invite = await prisma.workspaceInvite.create({
    data: {
      token: newInviteToken(), // §430: random, not the cuid default
      workspaceId: workspace.id,
      invitedById: actorId,
      email: plan.ownerEmail,
      role: "SUPER_ADMIN",
      label: plan.ownerName ? `${plan.ownerName} (owner)` : "Owner",
      status: "PENDING",
      expiresAt: new Date(Date.now() + OWNER_INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
    },
    select: { token: true },
  });
  await recordAuditEntry({
    workspaceId: workspace.id,
    actorId,
    action: "platform.workspace.created",
    target: `workspace.${slug}`,
    after: { name: plan.name, slug, ownerEmail: plan.ownerEmail, modules: workspace.modules },
  });

  const inviteUrl = `${appUrl()}/invite/${invite.token}`;
  // The welcome email (§274): what to do first, with the invite as its button. Once the owner
  // has made their account they land on /app/welcome.
  const mail = renderWelcomeEmail({
    identity: await loadWorkspaceIdentity(workspace.id),
    firstName: plan.ownerName?.split(/\s+/)[0] ?? null,
    actionUrl: inviteUrl,
    actionLabel: "Create your account",
    actionNote: `Start by creating your account and setting a password. The link works for ${OWNER_INVITE_TTL_DAYS} days.`,
    appOrigin: appUrl(),
  });
  const sent = await sendWorkspaceEmail({
    workspaceId: workspace.id,
    to: plan.ownerEmail,
    subject: `Your Foundry workspace for ${plan.name} is ready`,
    text: mail.text,
    html: mail.html,
  }).catch((error: unknown) => ({ ok: false as const, error: String(error) }));

  return {
    workspace: (await getPlatformWorkspace(workspace.id))!,
    inviteUrl,
    emailed: sent.ok,
    emailError: sent.ok ? null : sent.error,
  };
}

/**
 * Set which email domains may sign in to a business with Google (src/lib/email-domains.ts).
 * A domain another business already lists is refused, so one domain is never two businesses'.
 */
export async function setPlatformWorkspaceDomains(actorId: string, workspaceId: string, input: string[]): Promise<PlatformWorkspace> {
  const current = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { slug: true, allowedEmailDomains: true } });
  if (!current) throw Object.assign(new Error("Workspace not found"), { status: 404 });
  if (current.slug === HOME_WORKSPACE_SLUG) throw new PlatformInputError("Gitwork signs in with its own Google client.");
  const next = normaliseAllowedDomains(input);
  const taken = await prisma.workspace.findFirst({
    where: { id: { not: workspaceId }, allowedEmailDomains: { hasSome: next } },
    select: { name: true, allowedEmailDomains: true },
  });
  if (taken) {
    const clash = next.find((d) => taken.allowedEmailDomains.includes(d));
    throw new PlatformInputError(`${clash} already signs in to ${taken.name}.`);
  }
  if (JSON.stringify(next) !== JSON.stringify(current.allowedEmailDomains)) {
    await prisma.workspace.update({ where: { id: workspaceId }, data: { allowedEmailDomains: next } });
    await recordAuditEntry({
      workspaceId,
      actorId,
      action: "platform.workspace.settings_changed",
      target: `workspace.${current.slug}`,
      before: { allowedEmailDomains: current.allowedEmailDomains },
      after: { allowedEmailDomains: next },
    });
  }
  return (await getPlatformWorkspace(workspaceId))!;
}

/**
 * Platform → a business → Billing (§272): its plan, complimentary or on a trial, and the
 * trial's end. Gitwork's own workspace is refused in planWorkspaceBillingUpdate. Choosing a
 * plan also gives the business that plan's modules; the Modules section can still adjust them.
 */
export async function updatePlatformWorkspaceBilling(
  actorId: string,
  workspaceId: string,
  input: PlatformBillingUpdate,
  /** Platform → Payments (§421) records its own action name and summary; the console's Billing form keeps the default. */
  audit: { action: AuditAction; after?: Record<string, unknown> } = { action: "platform.workspace.billing_changed" },
): Promise<PlatformWorkspace> {
  const current = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, slug: true, updatedAt: true, billingStatus: true, planId: true, trialEndsAt: true },
  });
  if (!current) throw Object.assign(new Error("Workspace not found"), { status: 404 });
  const livePlans = await prisma.plan.findMany({ where: { archivedAt: null }, select: { id: true, trialDays: true, modules: true } });
  const chosen = livePlans.find((p) => p.id === (input.planId ?? current.planId));
  const { changed, before, next } = planWorkspaceBillingUpdate(
    {
      slug: current.slug,
      updatedAt: current.updatedAt.toISOString(),
      billingStatus: current.billingStatus,
      planId: current.planId,
      trialEndsAt: current.trialEndsAt?.toISOString() ?? null,
    },
    input,
    {
      now: new Date(),
      defaultTrialDays: chosen?.trialDays ?? DEFAULT_TRIAL_DAYS,
      planExists: (id) => livePlans.some((p) => p.id === id),
    },
  );
  if (changed) {
    const planModules = next.planId && next.planId !== current.planId ? livePlans.find((p) => p.id === next.planId)?.modules : undefined;
    await prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        billingStatus: next.billingStatus as WorkspaceBillingStatus,
        planId: next.planId,
        trialEndsAt: next.trialEndsAt ? new Date(next.trialEndsAt) : null,
        ...(planModules?.length ? { modulesRestricted: true, enabledModules: planModules } : {}),
      },
    });
    await recordAuditEntry({
      workspaceId,
      actorId,
      action: audit.action,
      target: `workspace.${current.slug}`,
      before,
      after: { ...next, ...(planModules?.length ? { enabledModules: planModules } : {}), ...(audit.after ?? {}) },
    });
  }
  return (await getPlatformWorkspace(workspaceId))!;
}
