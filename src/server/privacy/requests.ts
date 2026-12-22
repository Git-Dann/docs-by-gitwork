/**
 * Data-protection requests in the database (CLAUDE.md §425). The rules are in
 * src/lib/privacy-requests.ts; this module reads and writes `PrivacyRequest` rows.
 *
 * Who calls what:
 *   - a signed-in person, from Settings → Account: `requestAccountDeletion` (Delete my account);
 *   - anyone, from the public form at /foundry/legal/privacy-request: `createPrivacyRequest`;
 *   - the (app) layout, when a signed-in request carries Global Privacy Control: `recordGpcSignal`;
 *   - platform admins, from /app/platform/privacy: list, update, log one from an email, and erase
 *     (src/server/privacy/erasure.ts). Every caller of those has passed requirePlatformAdmin.
 */

import { prisma } from "@/lib/prisma";
import { recordAuditEntry, type AuditAction } from "@/server/audit-log";
import { gitworkWorkspaceId } from "@/server/workspaces/home";
import {
  isClosedStatus,
  privacyRequestDueAt,
  sortPrivacyRequests,
  type PrivacyRequestKind,
  type PrivacyRequestRow,
  type PrivacyRequestSource,
  type PrivacyRequestStatus,
} from "@/lib/privacy-requests";
import { isErasedEmail } from "@/server/privacy/erasure-rules";

export class PrivacyRequestError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

/** Where a platform action on a request is written: the business it is about, or Gitwork's own log. */
async function auditWorkspaceFor(workspaceId: string | null): Promise<string | null> {
  return workspaceId ?? (await gitworkWorkspaceId());
}

export async function auditPrivacy(input: {
  workspaceId: string | null;
  actorId: string | null;
  action: AuditAction;
  requestId: string;
  after?: Record<string, unknown>;
}): Promise<void> {
  const workspaceId = await auditWorkspaceFor(input.workspaceId);
  if (!workspaceId) return;
  await recordAuditEntry({
    workspaceId,
    actorId: input.actorId,
    action: input.action,
    target: `privacyRequest.${input.requestId}`,
    after: input.after,
  });
}

export async function createPrivacyRequest(input: {
  email: string;
  kind: PrivacyRequestKind;
  source: PrivacyRequestSource;
  userId?: string | null;
  workspaceId?: string | null;
  details?: string | null;
  status?: PrivacyRequestStatus;
  resolution?: string | null;
  now?: Date;
}): Promise<{ id: string; dueAt: Date }> {
  const now = input.now ?? new Date();
  const status = input.status ?? "OPEN";
  const row = await prisma.privacyRequest.create({
    data: {
      email: input.email.trim().toLowerCase(),
      kind: input.kind,
      source: input.source,
      userId: input.userId ?? null,
      workspaceId: input.workspaceId ?? null,
      details: input.details ?? null,
      status,
      resolution: input.resolution ?? null,
      dueAt: privacyRequestDueAt(now),
      closedAt: isClosedStatus(status) ? now : null,
      createdAt: now,
    },
    select: { id: true, dueAt: true },
  });
  return row;
}

/**
 * "Delete my account", from Settings. One open request per person: asking again returns the one
 * already waiting rather than adding another.
 */
export async function requestAccountDeletion(user: { id: string; email: string; workspaceId: string }, details?: string | null) {
  const open = await prisma.privacyRequest.findFirst({
    where: { userId: user.id, kind: "DELETE", status: { in: ["OPEN", "IN_PROGRESS"] } },
    select: { id: true, dueAt: true },
  });
  if (open) return { ...open, alreadyOpen: true };
  const made = await createPrivacyRequest({
    email: user.email,
    kind: "DELETE",
    source: "ACCOUNT",
    userId: user.id,
    workspaceId: user.workspaceId,
    details: details ?? null,
  });
  await auditPrivacy({ workspaceId: user.workspaceId, actorId: user.id, action: "privacy.request.created", requestId: made.id, after: { kind: "DELETE", source: "ACCOUNT" } });
  return { ...made, alreadyOpen: false };
}

/** This person's own requests, newest first, for their account page. */
export async function listOwnPrivacyRequests(userId: string) {
  return prisma.privacyRequest.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, kind: true, status: true, dueAt: true, createdAt: true, closedAt: true },
  });
}

/**
 * Global Privacy Control from a signed-in person. Recorded once: the first time sets
 * `User.privacyGpcAt` and writes a closed OPT_OUT request as the record, since Foundry sells and
 * shares nothing and so has nothing further to do. Later signals change nothing. Never throws.
 */
export async function recordGpcSignal(userId: string, workspaceId: string | null, now: Date = new Date()): Promise<boolean> {
  try {
    const claimed = await prisma.user.updateMany({ where: { id: userId, privacyGpcAt: null }, data: { privacyGpcAt: now } });
    if (claimed.count !== 1) return false;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (!user) return false;
    await createPrivacyRequest({
      email: user.email,
      kind: "OPT_OUT",
      source: "GPC",
      userId,
      workspaceId,
      status: "DONE",
      resolution: "Recorded automatically from the browser's Global Privacy Control signal. Foundry does not sell or share personal information, so nothing else was needed.",
      now,
    });
    return true;
  } catch (err) {
    console.warn("[privacy] could not record a GPC signal:", err instanceof Error ? err.message : err);
    return false;
  }
}

/** Every request for the console, open ones first by due date. */
export async function listPrivacyRequests(filter: { status: "open" | "all" }): Promise<PrivacyRequestRow[]> {
  const rows = await prisma.privacyRequest.findMany({
    where: filter.status === "open" ? { status: { in: ["OPEN", "IN_PROGRESS"] } } : {},
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  const workspaceIds = [...new Set(rows.map((r) => r.workspaceId).filter((x): x is string => Boolean(x)))];
  const emails = [...new Set(rows.map((r) => r.email))];
  const userIds = [...new Set(rows.map((r) => r.userId).filter((x): x is string => Boolean(x)))];
  const [workspaces, usersByEmail, usersById] = await Promise.all([
    workspaceIds.length ? prisma.workspace.findMany({ where: { id: { in: workspaceIds } }, select: { id: true, name: true } }) : [],
    emails.length ? prisma.user.findMany({ where: { email: { in: emails } }, select: { email: true } }) : [],
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } }) : [],
  ]);
  const wsName = new Map(workspaces.map((w) => [w.id, w.name]));
  const byId = new Map(usersById.map((u) => [u.id, u.email]));
  const emailsWithAccount = new Set(usersByEmail.map((u) => u.email));
  const out: PrivacyRequestRow[] = rows.map((r) => {
    const linkedEmail = r.userId ? byId.get(r.userId) : undefined;
    return {
      id: r.id,
      userId: r.userId,
      email: r.email,
      workspaceId: r.workspaceId,
      workspaceName: r.workspaceId ? (wsName.get(r.workspaceId) ?? null) : null,
      kind: r.kind as PrivacyRequestRow["kind"],
      source: r.source as PrivacyRequestRow["source"],
      status: r.status as PrivacyRequestRow["status"],
      dueAt: r.dueAt.toISOString(),
      details: r.details,
      resolution: r.resolution,
      closedAt: r.closedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      accountExists: Boolean(linkedEmail) || emailsWithAccount.has(r.email),
      accountErased: linkedEmail ? isErasedEmail(linkedEmail) : false,
    };
  });
  return sortPrivacyRequests(out);
}

export async function updatePrivacyRequest(
  id: string,
  actorId: string,
  update: { status?: PrivacyRequestStatus; resolution?: string | null },
  now: Date = new Date(),
) {
  const current = await prisma.privacyRequest.findUnique({ where: { id }, select: { id: true, status: true, workspaceId: true } });
  if (!current) throw new PrivacyRequestError("Request not found", 404);
  const nextStatus = update.status ?? current.status;
  const closing = isClosedStatus(nextStatus) && !isClosedStatus(current.status);
  const reopening = !isClosedStatus(nextStatus) && isClosedStatus(current.status);
  await prisma.privacyRequest.update({
    where: { id },
    data: {
      ...(update.status ? { status: update.status } : {}),
      ...(update.resolution !== undefined ? { resolution: update.resolution?.trim() || null } : {}),
      handledById: actorId,
      ...(closing ? { closedAt: now } : reopening ? { closedAt: null } : {}),
    },
  });
  await auditPrivacy({
    workspaceId: current.workspaceId,
    actorId,
    action: "platform.privacy.updated",
    requestId: id,
    after: { status: nextStatus, ...(update.resolution !== undefined ? { notesChanged: true } : {}) },
  });
}

/** A request that arrived by email, logged by a platform admin. Due a month from when it arrived. */
export async function logEmailedPrivacyRequest(
  actorId: string,
  input: { email: string; kind: PrivacyRequestKind; details?: string; receivedAt?: string },
) {
  const received = input.receivedAt ? new Date(input.receivedAt) : new Date();
  const account = await prisma.user.findUnique({ where: { email: input.email.trim().toLowerCase() }, select: { id: true } });
  const made = await createPrivacyRequest({
    email: input.email,
    kind: input.kind,
    source: "EMAIL",
    userId: account?.id ?? null,
    details: input.details ?? null,
    now: received,
  });
  await auditPrivacy({ workspaceId: null, actorId, action: "platform.privacy.logged", requestId: made.id, after: { kind: input.kind, source: "EMAIL" } });
  return made;
}
