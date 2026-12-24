/**
 * Sending one note to the client's tool (CLAUDE.md §483), because whoever wrote it ticked the box.
 *
 * ⚠️ It's added there by whoever's key is connected, who is often the client, so it opens with who
 * wrote it and where they're from. And it's tried once: an answer that never came leaves it open
 * whether it arrived, so a person decides whether to send it again.
 */

import { prisma } from "@/lib/prisma";
import { providerInfo } from "@/lib/integrations/providers";
import { NOTE_LAPSED_MS } from "@/lib/tasks/note-lapsed";
import { ForbiddenError, type EffectiveUser } from "@/server/auth/effective-user";
import { recordAuditEntry } from "@/server/audit-log";
import { assertClientAccess } from "@/server/client-assignments";
import { ADAPTERS } from "@/server/integrations/adapters";
import { outgoing } from "@/server/integrations/comments";
import { IntegrationError } from "@/server/integrations/connections";
import { claimSoon, release, writeContext } from "@/server/integrations/engine";
import { isAtLeast, isExternalRole } from "@/types/auth";

/** Where a card's notes can be sent, for somebody who may send them. Null when nowhere. */
async function whereTo(user: EffectiveUser, task: { id: string; clientId: string }) {
  if (isExternalRole(user.role)) return null;
  const link = await prisma.integrationLink.findFirst({
    where: { entityType: "TASK", localId: task.id, connection: { workspaceId: user.workspaceId, clientId: task.clientId, status: "CONNECTED", sendChanges: true } },
    select: { externalId: true, externalKey: true, connection: true },
  });
  if (!link?.connection.scopeKey || !ADAPTERS[link.connection.provider].comments) return null;
  return link;
}

export const canSendNotes = async (user: EffectiveUser, task: { id: string; clientId: string }): Promise<boolean> => (await whereTo(user, task)) !== null;

/** Before the note is saved, so a tick that can't be honoured is an answer and not a surprise. */
export async function noteDestination(user: EffectiveUser, task: { id: string; clientId: string }): Promise<{ via: NonNullable<Awaited<ReturnType<typeof whereTo>>>["connection"]["provider"]; sendState: "SENDING"; sendAt: Date }> {
  const link = await whereTo(user, task);
  if (!link) throw new IntegrationError("This card's notes can't be sent to the client's tool: it isn't linked, or changes aren't being sent.", 409);
  return { via: link.connection.provider, sendState: "SENDING", sendAt: new Date() };
}

/** Send a note already marked SENDING. Never throws: how it went is on the note. */
export async function deliverNote(user: EffectiveUser, task: { id: string; clientId: string }, commentId: string): Promise<void> {
  const mine = { id: commentId, taskId: task.id, sendState: "SENDING" };
  try {
    const link = await whereTo(user, task);
    const note = await prisma.taskComment.findFirst({ where: mine, select: { body: true, via: true, author: { select: { name: true } } } });
    if (!note) return;
    if (!link || link.connection.provider !== note.via) throw new Error("This card isn't linked to it any more, or changes aren't being sent.");
    const { connection } = link;
    const { label } = providerInfo(connection.provider);
    // Held while it's sent, so a sync can't meet it there before we know its id and take it for the client's.
    if (!(await claimSoon(connection.id))) throw new Error(`${label} is syncing at the moment. Try again in a minute.`);
    try {
      const { name } = await prisma.workspace.findUniqueOrThrow({ where: { id: user.workspaceId }, select: { name: true } });
      const externalId = await ADAPTERS[connection.provider].comments!.add(writeContext({ ...connection, scopeKey: connection.scopeKey! }), { id: link.externalId, key: link.externalKey }, outgoing(name, note));
      await prisma.taskComment.updateMany({ where: mine, data: { sendState: "SENT", sendError: null, externalId } });
    } finally {
      await release(connection.id);
    }
    await recordAuditEntry({ workspaceId: user.workspaceId, actorId: user.id, action: "integrations.note.sent", target: task.clientId, metadata: { connectionId: connection.id, taskId: task.id, commentId } }).catch(() => undefined);
  } catch (err) {
    await prisma.taskComment.updateMany({ where: mine, data: { sendState: "FAILED", sendError: ((err as Error).message || "It couldn't be sent.").slice(0, 500) } });
  }
}

/** Try again with one that didn't go: only its author or an Admin, and only one that was meant to. */
export async function resendNote(user: EffectiveUser, taskId: string, commentId: string): Promise<void> {
  const task = await prisma.task.findFirst({ where: { id: taskId, workspaceId: user.workspaceId }, select: { id: true, clientId: true } });
  if (!task) throw new IntegrationError("Task not found.", 404);
  await assertClientAccess(user, task.clientId);
  const note = await prisma.taskComment.findFirst({ where: { id: commentId, taskId }, select: { authorId: true } });
  if (!note) throw new IntegrationError("Note not found.", 404);
  if (note.authorId !== user.id && !isAtLeast(user.role, "ADMIN")) throw new ForbiddenError("Only whoever wrote it, or an Admin, can send it.");
  const { via, ...sending } = await noteDestination(user, task);
  const claimed = await prisma.taskComment.updateMany({
    where: { id: commentId, taskId, via, OR: [{ sendState: "FAILED" }, { sendState: "SENDING", sendAt: { lt: new Date(Date.now() - NOTE_LAPSED_MS) } }] },
    data: { ...sending, sendError: null },
  });
  if (!claimed.count) throw new IntegrationError("That note has been sent, or is being sent now.", 409);
  await deliverNote(user, task, commentId);
}
