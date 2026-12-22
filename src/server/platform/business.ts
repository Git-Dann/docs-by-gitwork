/**
 * A business's own page in Platform (CLAUDE.md §420): its overview, its details, who owns it,
 * and the platform admins' notes about it.
 *
 * ⚠️ Reads across workspaces, like the rest of src/server/platform. Every caller has passed
 * requirePlatformAdmin; nothing here checks it again.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { recomputeMember } from "@/server/permissions";
import { isValidHostname } from "@/server/custom-hostname";
import { getPlatformWorkspace } from "@/server/platform/workspaces";
import { HOME_WORKSPACE_SLUG, PlatformConflictError, PlatformInputError } from "@/lib/platform-rules";
import { NOTE_MAX, pickOwner, planBusinessEdit, type BusinessEditInput } from "@/lib/business-rules";
import type { BusinessNote, BusinessOverview } from "@/lib/business-types";

function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Everything the Overview tab shows, in one read. Null when there's no such business. */
export async function getBusinessOverview(workspaceId: string, now: Date = new Date()): Promise<BusinessOverview | null> {
  const workspace = await getPlatformWorkspace(workspaceId);
  if (!workspace) return null;
  const extra = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { ownerUserId: true, customHostname: true, customHostnameVerified: true, deletionRequestedById: true },
  });
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId, ...ACTIVE_MEMBER },
    select: { userId: true, role: true, createdAt: true, user: { select: { name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });
  const owner = pickOwner(members, extra?.ownerUserId ?? null);

  const [clients, documents, ai, lastAudit, lastAi, openHelp, grant] = await Promise.all([
    prisma.workspaceClient.count({ where: { workspaceId } }),
    prisma.document.count({ where: { workspaceId } }),
    prisma.aiUsageLog.aggregate({ where: { workspaceId, createdAt: { gte: monthStart(now) } }, _sum: { costUsd: true } }),
    // The business's own activity: not ours (platform.*) and not a support visit.
    prisma.auditLog.findFirst({
      where: {
        workspaceId,
        NOT: [{ action: { startsWith: "platform." } }, { action: { startsWith: "support.access." } }],
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    prisma.aiUsageLog.findFirst({ where: { workspaceId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    prisma.supportRequest.count({ where: { workspaceId, status: { not: "DONE" } } }),
    prisma.supportGrant.findFirst({
      where: { workspaceId, revokedAt: null, expiresAt: { gt: now } },
      orderBy: { expiresAt: "desc" },
      select: { expiresAt: true, reason: true },
    }),
  ]);
  const lastActive = [lastAudit?.createdAt, lastAi?.createdAt].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];

  return {
    workspace,
    owner: owner ? { userId: owner.userId, name: owner.user.name, email: owner.user.email, named: owner.userId === extra?.ownerUserId } : null,
    members: members.map((m) => ({ userId: m.userId, name: m.user.name, email: m.user.email, role: m.role })),
    counts: { members: members.length, clients, documents },
    seats: { used: members.length, limit: workspace.billing?.billingSeats ?? null },
    aiSpendThisMonthUsd: Math.round((ai._sum.costUsd ?? 0) * 100) / 100,
    lastActiveAt: lastActive?.toISOString() ?? null,
    openHelpRequests: openHelp,
    supportGrant: grant ? { expiresAt: grant.expiresAt.toISOString(), reason: grant.reason } : null,
    customHostname: extra?.customHostname ?? null,
    customHostnameVerified: extra?.customHostnameVerified ?? false,
  };
}

/**
 * Change a business's name, address, seat limit or custom hostname. Never Gitwork's. The
 * address is checked against every other business's; a hostname against every other's too.
 */
export async function updateBusinessDetails(actorId: string, workspaceId: string, input: BusinessEditInput) {
  const current = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, slug: true, name: true, isDemo: true, billingSeats: true, customHostname: true, updatedAt: true },
  });
  if (!current) throw Object.assign(new Error("Business not found"), { status: 404 });
  const plan = planBusinessEdit({ ...current, updatedAt: current.updatedAt.toISOString() }, input);
  if (!Object.keys(plan.data).length) return (await getPlatformWorkspace(workspaceId))!;

  if (plan.data.slug) {
    const clash = await prisma.workspace.findFirst({ where: { slug: plan.data.slug, NOT: { id: workspaceId } }, select: { id: true } });
    if (clash) throw new PlatformConflictError("Another business already uses that address.");
  }
  const hostChanged = plan.data.customHostname !== undefined;
  if (hostChanged && plan.data.customHostname) {
    if (!isValidHostname(plan.data.customHostname)) {
      throw new PlatformInputError("Use a full hostname like docs.example.com, with no https:// or path.");
    }
    const clash = await prisma.workspace.findFirst({
      where: { customHostname: plan.data.customHostname, NOT: { id: workspaceId } },
      select: { id: true },
    });
    if (clash) throw new PlatformConflictError("Another business already uses that hostname.");
  }

  // Only if nobody saved in between (the same check as the draft's, made atomic).
  const res = await prisma.workspace.updateMany({
    where: { id: workspaceId, updatedAt: current.updatedAt },
    data: {
      ...plan.data,
      // A new hostname starts unverified: the business proves it owns it in Settings.
      ...(hostChanged ? { customHostnameVerified: false, customHostnameToken: null } : {}),
    },
  });
  if (res.count !== 1) throw new PlatformConflictError("Someone else changed this business since you opened it. Reload to see their change.");

  await recordAuditEntry({
    workspaceId,
    actorId,
    action: "platform.workspace.updated",
    target: `workspace.${plan.data.slug ?? current.slug}`,
    before: plan.before,
    after: plan.after,
  });
  return (await getPlatformWorkspace(workspaceId))!;
}

/**
 * Make an active member the business's owner: they become a Super Admin, and the previous owner
 * stays on as an Admin. Never Gitwork's.
 */
export async function transferOwnership(actorId: string, workspaceId: string, newOwnerUserId: string) {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, slug: true, ownerUserId: true } });
  if (!ws) throw Object.assign(new Error("Business not found"), { status: 404 });
  if (ws.slug === HOME_WORKSPACE_SLUG) throw new PlatformInputError("Gitwork's own workspace has no owner to change.");
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId, ...ACTIVE_MEMBER },
    select: { id: true, userId: true, role: true, createdAt: true },
  });
  const next = members.find((m) => m.userId === newOwnerUserId);
  if (!next) throw new PlatformInputError("The new owner has to be an active member of the business.");
  const previous = pickOwner(members, ws.ownerUserId);
  if (previous?.userId === next.userId) return { changed: false };

  await prisma.$transaction([
    prisma.workspace.update({ where: { id: workspaceId }, data: { ownerUserId: next.userId } }),
    prisma.workspaceMember.update({ where: { id: next.id }, data: { role: "SUPER_ADMIN", customRole: null } }),
    ...(previous ? [prisma.workspaceMember.update({ where: { id: previous.id }, data: { role: "ADMIN", customRole: null } })] : []),
  ]);
  await recomputeMember(next.id);
  if (previous) await recomputeMember(previous.id);
  await recordAuditEntry({
    workspaceId,
    actorId,
    action: "platform.workspace.owner_changed",
    target: `workspace.${ws.slug}`,
    before: { ownerUserId: previous?.userId ?? null, previousRole: previous?.role ?? null },
    after: { ownerUserId: next.userId, previousOwnerRole: previous ? "ADMIN" : null },
  });
  return { changed: true };
}

// ─── Notes ───────────────────────────────────────────────────────────────────

const NOTE_SELECT = {
  id: true,
  body: true,
  pinned: true,
  createdAt: true,
  updatedAt: true,
  authorId: true,
  author: { select: { name: true, email: true } },
} as const satisfies Prisma.PlatformNoteSelect;

function toNote(n: {
  id: string;
  body: string;
  pinned: boolean;
  createdAt: Date;
  updatedAt: Date;
  authorId: string | null;
  author: { name: string | null; email: string } | null;
}): BusinessNote {
  return {
    id: n.id,
    body: n.body,
    pinned: n.pinned,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
    authorId: n.authorId,
    authorName: n.author?.name ?? n.author?.email ?? "Someone who has left",
  };
}

function cleanNote(body: unknown): string {
  const text = typeof body === "string" ? body.trim() : "";
  if (!text) throw new PlatformInputError("Write the note first.");
  if (text.length > NOTE_MAX) throw new PlatformInputError(`Keep a note under ${NOTE_MAX.toLocaleString("en-GB")} characters.`);
  return text;
}

export async function listBusinessNotes(workspaceId: string): Promise<BusinessNote[]> {
  const rows = await prisma.platformNote.findMany({
    where: { workspaceId },
    orderBy: [{ pinned: "desc" }, { createdAt: "desc" }],
    select: NOTE_SELECT,
    take: 200,
  });
  return rows.map(toNote);
}

async function noteIn(workspaceId: string, noteId: string) {
  const note = await prisma.platformNote.findFirst({ where: { id: noteId, workspaceId }, select: { id: true, authorId: true, pinned: true } });
  if (!note) throw Object.assign(new Error("Note not found"), { status: 404 });
  return note;
}

export async function addBusinessNote(actorId: string, workspaceId: string, body: unknown): Promise<BusinessNote> {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } });
  if (!ws) throw Object.assign(new Error("Business not found"), { status: 404 });
  const note = await prisma.platformNote.create({ data: { workspaceId, authorId: actorId, body: cleanNote(body) }, select: NOTE_SELECT });
  await recordAuditEntry({ workspaceId, actorId, action: "platform.note.created", target: `note.${note.id}` });
  return toNote(note);
}

/** Edit a note: only its own author may. */
export async function editBusinessNote(actorId: string, workspaceId: string, noteId: string, body: unknown): Promise<BusinessNote> {
  const note = await noteIn(workspaceId, noteId);
  if (note.authorId !== actorId) throw Object.assign(new Error("Only the person who wrote a note can edit it."), { status: 403 });
  const updated = await prisma.platformNote.update({ where: { id: note.id }, data: { body: cleanNote(body) }, select: NOTE_SELECT });
  await recordAuditEntry({ workspaceId, actorId, action: "platform.note.updated", target: `note.${note.id}` });
  return toNote(updated);
}

/** Pin or unpin: any platform admin may, so the team can keep the important ones on top. */
export async function pinBusinessNote(actorId: string, workspaceId: string, noteId: string, pinned: boolean): Promise<BusinessNote> {
  const note = await noteIn(workspaceId, noteId);
  const updated = await prisma.platformNote.update({ where: { id: note.id }, data: { pinned }, select: NOTE_SELECT });
  if (note.pinned !== pinned) {
    await recordAuditEntry({ workspaceId, actorId, action: "platform.note.pinned", target: `note.${note.id}`, after: { pinned } });
  }
  return toNote(updated);
}

/** Delete a note: only its own author may. */
export async function deleteBusinessNote(actorId: string, workspaceId: string, noteId: string): Promise<void> {
  const note = await noteIn(workspaceId, noteId);
  if (note.authorId !== actorId) throw Object.assign(new Error("Only the person who wrote a note can delete it."), { status: 403 });
  await prisma.platformNote.delete({ where: { id: note.id } });
  await recordAuditEntry({ workspaceId, actorId, action: "platform.note.deleted", target: `note.${note.id}` });
}
