/**
 * The workspace gate (CLAUDE.md §368): one answer to "may this business be used right now?",
 * shared by every way into Foundry. The rule itself is pure, in src/lib/workspace-gate.ts.
 *
 * Who calls it, and with what:
 *
 *   - Browser, iOS app and workspace API keys: `requireAuthedUser` → `assertRequestUsable`, with
 *     the billing state it already read alongside the membership (no extra query). A suspended
 *     business is refused on every /api path except signing in and out; a read-only one only on
 *     writes (src/lib/billing-rules.ts `isBlockedWrite`, which still lets it pay).
 *   - The MCP: `/api/mcp` checks "read" for every request, and each tool call checks "write"
 *     unless the tool only reads (src/server/mcp/tool-modules.ts `mcpToolUse`).
 *   - Slack: events, slash commands and interactivity check "write" before doing anything for
 *     a business. A lapsed business's Slack gets one plain line back, never an answer.
 *   - Dispatch: `runTurn` and `draftTaskField` check "write" (an answer costs AI money), so the panel,
 *     Slack, the MCP's ask_dispatch and test runs are all covered at the one place they meet.
 *   - `/api/agents/pulse-scan`: "write" (a scan costs compute) as the caller's own business.
 *   - Crons: `forEachWorkspace` and the job queue skip a suspended business (ACTIVE_WORKSPACE).
 *
 * ⚠️ Gitwork's own workspace returns on the rule's first line. Nothing here can refuse it.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { billingConfigured } from "@/server/billing/config";
import { isBlockedWrite } from "@/lib/billing-rules";
import { workspaceUsability, type WorkspaceGateState, type WorkspaceUse, type WorkspaceUsability } from "@/lib/workspace-gate";

export type { WorkspaceUse } from "@/lib/workspace-gate";

/** 402: the business is read-only until it pays. `fromError` maps the status. */
export class PaymentRequiredError extends Error {
  status = 402;
  constructor(message: string) {
    super(message);
    this.name = "PaymentRequiredError";
  }
}

/** 403: a platform admin suspended this business. Deliberately not a ForbiddenError subclass (import cycle). */
export class WorkspaceSuspendedError extends Error {
  status = 403;
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceSuspendedError";
  }
}

/** Is this one of the gate's refusals? For callers that turn it into a message instead of a status. */
export function isWorkspaceGateError(err: unknown): err is PaymentRequiredError | WorkspaceSuspendedError {
  return err instanceof PaymentRequiredError || err instanceof WorkspaceSuspendedError;
}

/** The columns the rule reads. Spread into a workspace select so the gate costs no extra query. */
export const WORKSPACE_GATE_SELECT = {
  slug: true,
  billingStatus: true,
  trialEndsAt: true,
  pastDueSince: true,
  licensedUntil: true,
  suspendedAt: true,
  // §430: a business suspended because it asked to be deleted still lets its people download
  // their own data and ask for help (DELETION_ALLOWED_PREFIXES).
  suspendedReason: true,
  deletionScheduledFor: true,
} as const satisfies Prisma.WorkspaceSelect;

/**
 * The where-fragment for scheduled work: a suspended business is skipped. Spread it into a
 * workspace where, or nest it (`workspace: ACTIVE_WORKSPACE`). Gitwork is never suspended
 * (src/lib/workspace-gate.ts `planSuspension` refuses it), so it always matches.
 */
export const ACTIVE_WORKSPACE = { suspendedAt: null } as const;

function refuse(verdict: Exclude<WorkspaceUsability, { ok: true }>): never {
  if (verdict.reason === "read_only") throw new PaymentRequiredError(verdict.message);
  throw new WorkspaceSuspendedError(verdict.message);
}

/** Throws when a workspace already read (with WORKSPACE_GATE_SELECT) may not be used for `use`. */
export function assertWorkspaceStateUsable(
  ws: WorkspaceGateState | null | undefined,
  use: WorkspaceUse,
  opts: { forApp?: boolean; now?: Date } = {},
): void {
  const verdict = workspaceUsability(ws, use, { billingOn: billingConfigured(), forApp: opts.forApp, now: opts.now });
  if (!verdict.ok) refuse(verdict);
}

export async function loadWorkspaceGateState(workspaceId: string): Promise<RequestGateState | null> {
  return prisma.workspace.findUnique({ where: { id: workspaceId }, select: WORKSPACE_GATE_SELECT });
}

/**
 * THE shared gate: throws PaymentRequiredError (402) or WorkspaceSuspendedError (403) when the
 * business may not be used for `use`. Every entry point that doesn't come through
 * requireAuthedUser calls this (the guard test, workspace-gate-entry-points.test.ts, checks).
 */
export async function assertWorkspaceUsable(
  workspaceId: string,
  opts: { use: WorkspaceUse; forApp?: boolean },
): Promise<void> {
  assertWorkspaceStateUsable(await loadWorkspaceGateState(workspaceId), opts.use, { forApp: opts.forApp });
}

/** `assertWorkspaceUsable` as a message, for Slack, which answers in words rather than a status. Null: go ahead. */
export async function workspaceRefusal(workspaceId: string, use: WorkspaceUse): Promise<string | null> {
  try {
    await assertWorkspaceUsable(workspaceId, { use });
    return null;
  } catch (err) {
    if (isWorkspaceGateError(err)) return err.message;
    throw err;
  }
}

/**
 * API paths a suspended business's people may still call: signing in and out. Everything else,
 * billing included, waits until a platform admin lifts the suspension: it is their decision,
 * not one a card can undo.
 */
export const SUSPENDED_ALLOWED_PREFIXES = ["/api/auth"] as const;

/**
 * The reason a deletion request suspends a business with. Must equal DELETION_SUSPENSION_REASON
 * in src/server/platform/deletion.ts (a test checks); not imported, because that module pulls in
 * the platform console and this one is on every request's path.
 */
export const DELETION_SUSPENSION_REASON_TEXT = "Deletion requested";

/**
 * §430: while a business waits out its 30 days before deletion it is suspended, but its people
 * keep the rights the deletion notice promises them: downloading their own data and asking a
 * privacy question (/api/account/privacy), and asking Foundry for help (/api/help). Only for that
 * suspension: one a platform admin made for any other reason still refuses these too.
 */
export const DELETION_ALLOWED_PREFIXES = ["/api/account/privacy", "/api/help"] as const;

/** The gate's columns, plus why the business is suspended, where the caller read it. */
export type RequestGateState = WorkspaceGateState & {
  suspendedReason?: string | null;
  deletionScheduledFor?: Date | string | null;
};

/**
 * Pure: is this business suspended only because it asked to be deleted? The reason is the
 * deletion one when the caller read it; a caller that read only the deletion date (the membership
 * select) is trusted on that, since a restore clears it. Exported for tests.
 */
export function isDeletionSuspension(ws: RequestGateState): boolean {
  if (!ws.suspendedAt || !ws.deletionScheduledFor) return false;
  return ws.suspendedReason === undefined || ws.suspendedReason === DELETION_SUSPENSION_REASON_TEXT;
}

const matchesPrefix = (path: string, prefixes: readonly string[]) => prefixes.some((p) => path === p || path.startsWith(p + "/"));

function pathOf(req: Request): string | null {
  try {
    return new URL(req.url).pathname;
  } catch {
    return null;
  }
}

/**
 * The per-request gate `requireAuthedUser` runs, with the workspace it read alongside the
 * membership. The use is the request's own: a write by method and path (`isBlockedWrite`, which
 * leaves paying and taking people out of the team open), a read otherwise. A missing workspace
 * (a caller with no membership row in hand) is left to the caller's own checks, as before.
 */
export function assertRequestUsable(
  req: Request,
  ws: RequestGateState | null | undefined,
  forApp: boolean,
  now: Date = new Date(),
): void {
  if (!ws) return;
  const path = pathOf(req);
  if (path && matchesPrefix(path, SUSPENDED_ALLOWED_PREFIXES)) return;
  if (path && matchesPrefix(path, DELETION_ALLOWED_PREFIXES) && isDeletionSuspension(ws)) return;
  const use: WorkspaceUse = path && isBlockedWrite(req.method, path) ? "write" : "read";
  assertWorkspaceStateUsable(ws, use, { forApp, now });
}
