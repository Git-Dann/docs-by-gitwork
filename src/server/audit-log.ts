/**
 * Audit log helper — append-only record of critical workspace events.
 *
 * Call `recordAuditEntry()` from server modules whenever a sensitive setting changes
 * (AI provider, API key rotation, member role change, integration connect/disconnect).
 *
 * Never throws — audit failures should not block the underlying action. Errors are logged
 * to the console for ops review.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type AuditAction =
  // Settings
  | "settings.ai_provider.changed"
  | "api_key.created"
  | "api_key.revoked"
  | "settings.ai_key.rotated"
  | "settings.external_key.rotated"
  | "settings.branding.updated"
  | "settings.defaults.updated"
  | "settings.pulse_pricing.updated"
  | "settings.pulse_embed.updated"
  | "settings.dispatch.updated"
  // An Admin or Super Admin confirmed a Foundry action Dispatch proposed (§243); target = the action.
  | "dispatch.foundry_action"
  | "dispatch.library_upload"
  | "dispatch.library_change"
  // §303: a web page added (or fetched again) as a source of truth; target = the library row.
  | "dispatch.library_link"
  | "dispatch.library_delete"
  // §304: a Super Admin recorded a cause for a rated answer, or resolved / reopened it.
  | "dispatch.rating_review"
  // §305: a new version of Dispatch's vocabulary, rules and approved answers made live, or an old one restored to the draft.
  | "dispatch.tuning_publish"
  | "dispatch.tuning_restore"
  | "dispatch.tuning_discard"
  // Platform console (src/server/platform) — Gitwork acting on a business
  | "platform.workspace.settings_changed"
  | "platform.workspace.created"
  // Billing (§272): a business's plan, trial or complimentary flag; Platform → Plans
  | "platform.workspace.billing_changed"
  | "platform.plan.created"
  | "platform.plan.updated"
  | "platform.plan.archived"
  // Demo Co (§366): Gitwork's own demo business, made from Platform
  | "platform.demo.created"
  // A business suspended, or its suspension lifted (§368)
  | "platform.workspace.suspended"
  | "platform.workspace.unsuspended"
  // Export and delete a business (§369). A deletion is recorded in Gitwork's own log, before it
  // runs, so the record outlives the business.
  | "platform.workspace.exported"
  | "platform.workspace.deleted"
  | "platform.workspace.delete_failed"
  // §367: what the old demo seed routes wrote into a real business, removed from Platform
  | "platform.demo.leftovers_removed"
  // §420: a business's own page in Platform, its notes, and deletion with 30 days' grace
  | "platform.workspace.updated"
  | "platform.workspace.owner_changed"
  | "platform.note.created"
  | "platform.note.updated"
  | "platform.note.pinned"
  | "platform.note.deleted"
  | "platform.workspace.deletion_requested"
  | "platform.workspace.restored"
  | "platform.workspace.purged"
  | "platform.workspace.purge_failed"
  | "platform.users.purged"
  | "workspace.export.downloaded"
  // §420: support access a business has given Foundry, and its use
  | "support.access.granted"
  | "support.access.revoked"
  | "support.access.started"
  | "support.access.ended"
  | "support.access.viewed"
  // §420: "Get help" requests to Foundry support
  | "help.request.created"
  | "help.request.replied"
  | "help.request.status_changed"
  // Platform → Payments (§421): a platform admin changed a business's billing, or Foundry's coupons.
  // `after.summary` says what in words, `after.amount` the money in minor units when there is some.
  | "platform.billing.trial_extended"
  | "platform.billing.trial_ended"
  | "platform.billing.complimentary_changed"
  | "platform.billing.plan_changed"
  | "platform.billing.seats_changed"
  | "platform.billing.coupon_applied"
  | "platform.billing.discount_given"
  | "platform.billing.cancel_scheduled"
  | "platform.billing.canceled"
  | "platform.billing.resumed"
  | "platform.billing.refunded"
  | "platform.billing.invoice_retried"
  | "platform.billing.invoice_resent"
  | "platform.billing.synced"
  | "platform.billing.coupon_created"
  | "platform.billing.coupon_archived"
  // Licence codes (§422): a platform admin made or archived some; a business redeemed one.
  | "platform.licence.created"
  | "platform.licence.archived"
  | "billing.licence.redeemed"
  // A business bought Foundry through Checkout (§422), or an owner cancelled from Settings → Billing.
  | "billing.checkout.signup"
  | "billing.cancel_scheduled"
  | "billing.resumed"
  // Team
  | "team.member.invited"
  | "team.member.role_changed"
  | "team.member.removed"
  | "team.member.archived"
  | "team.member.restored"
  | "team.member.reinstated"
  | "team.member.purged"
  | "team.password.reset"
  | "roles.matrix.updated"
  // §379: a business's own roles. A built-in renamed; a custom role added, changed or archived.
  | "roles.builtin.renamed"
  | "roles.custom.created"
  | "roles.custom.updated"
  | "roles.custom.archived"
  // §379: a Super Admin switched one of the business's products off or on (Settings → Features).
  | "settings.features.updated"
  // §380: a Super Admin changed who HR looks after (Settings → Roles).
  | "settings.hr.coverage.updated"
  // §381: a Super Admin changed (or reset) a role's HQ dashboard (Settings → Roles).
  | "roles.dashboard.updated"
  // §390: a client's wiki Invoices page set up, switched off, or a client user ticked/unticked.
  | "wiki.invoices.setup"
  | "wiki.invoices.off"
  | "wiki.invoices.viewer.added"
  | "wiki.invoices.viewer.removed"
  // Staff (people without a login; members go through team.member.*)
  | "staff.record.archived"
  | "staff.record.restored"
  | "staff.record.deleted"
  | "staff.record.merged"
  // Integrations
  | "integration.google.connected"
  | "integration.google.disconnected"
  | "integration.slack.connected"
  | "integration.slack.disconnected"
  | "integration.github.connected"
  | "integration.github.disconnected"
  | "integration.email.configured"
  | "integration.mcp.enabled"
  | "integration.mcp.disabled"
  | "integration.mcp.connected"
  | "integration.mcp.revoked"
  // Templates
  | "template.set_default"
  | "template.duplicated"
  // Foundry automation
  | "foundry.proposal_draft.previewed"
  | "foundry.proposal_draft.prepared"
  | "foundry.onboarding_link.prepared"
  | "foundry.client.activated"
  | "foundry.client.restored"
  | "foundry.client.purged"
  | "foundry.client.team_auto_unassigned"
  | "foundry.delivery_plan.seeded"
  | "foundry.nudge.updated"
  // Client sensitive reads / AI spend
  | "client.bank.revealed"
  | "client.meeting.ingested"
  // Privacy
  | "workspace.data_exported"
  | "workspace.deleted"
  // §425: a person's own data rights and Foundry's Terms. Never carries the person's email or name.
  | "privacy.request.created"
  | "privacy.export.downloaded"
  | "platform.privacy.updated"
  | "platform.privacy.logged"
  | "platform.privacy.erased"
  | "legal.terms.accepted"
  // Curator (background maintenance agent)
  | "curator.run.completed"
  | "curator.proposal.applied"
  | "curator.proposal.dismissed"
  | "curator.run.restored"
  // Foreman (daily delivery-risk watchdog)
  | "foreman.run.completed"
  // Importing a client's plan from their own planning tool (src/server/forge-import.ts)
  | "tasks.forge_import.applied"
  | "tasks.sheets_to_board.applied"
  // Integrations with a client's own tools (src/server/integrations/, CLAUDE.md §193)
  | "integrations.connect_link.created"
  | "integrations.connection.connected"
  | "integrations.connection.disconnected"
  | "integrations.connection.removed"
  | "integrations.reviews.decided"
  | "integrations.sending.changed"
  | "integrations.push_address.created"
  | "integrations.statuses.changed"
  | "integrations.columns.changed"
  | "integrations.people.changed"
  | "integrations.card.added"
  | "integrations.note.sent";

export interface RecordAuditEntryInput {
  workspaceId: string;
  actorId: string | null;
  action: AuditAction;
  target?: string;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
}

export async function recordAuditEntry(input: RecordAuditEntryInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        action: input.action,
        target: input.target ?? null,
        before:
          input.before === undefined ? Prisma.JsonNull : (input.before as Prisma.InputJsonValue),
        after:
          input.after === undefined ? Prisma.JsonNull : (input.after as Prisma.InputJsonValue),
        metadata:
          input.metadata === undefined
            ? Prisma.JsonNull
            : (input.metadata as Prisma.InputJsonValue),
      },
    });
  } catch (error) {
    console.error("[audit-log] failed to record entry", { input, error });
  }
}

export interface AuditLogEntry {
  id: string;
  action: string;
  target: string | null;
  before: unknown;
  after: unknown;
  metadata: unknown;
  createdAt: string;
  actor: { id: string; name: string | null; email: string } | null;
}

export interface ListAuditLogParams {
  workspaceId: string;
  action?: string;
  limit?: number;
  cursor?: string;
}

export async function listAuditLog(params: ListAuditLogParams): Promise<{
  entries: AuditLogEntry[];
  nextCursor: string | null;
}> {
  const limit = Math.min(params.limit ?? 50, 200);
  const rows = await prisma.auditLog.findMany({
    where: {
      workspaceId: params.workspaceId,
      ...(params.action ? { action: params.action } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
    include: {
      actor: { select: { id: true, name: true, email: true } },
    },
  });

  const hasMore = rows.length > limit;
  const trimmed = hasMore ? rows.slice(0, limit) : rows;

  return {
    entries: trimmed.map((row) => ({
      id: row.id,
      action: row.action,
      target: row.target,
      before: row.before,
      after: row.after,
      metadata: row.metadata,
      createdAt: row.createdAt.toISOString(),
      actor: row.actor,
    })),
    nextCursor: hasMore ? trimmed[trimmed.length - 1].id : null,
  };
}

/**
 * Distinct actions actually present in this workspace's log, with counts,
 * most-frequent first. Drives the activity filter so it offers every event
 * that exists rather than a hand-maintained subset (which silently omitted
 * most of the AuditAction union — e.g. every foreman.* and curator.* event).
 */
export async function listAuditActions(
  workspaceId: string,
): Promise<Array<{ action: string; count: number }>> {
  const rows = await prisma.auditLog.groupBy({
    by: ["action"],
    where: { workspaceId },
    _count: { action: true },
  });
  return rows
    .map((row) => ({ action: row.action, count: row._count.action }))
    .sort((a, b) => b.count - a.count || a.action.localeCompare(b.action));
}
