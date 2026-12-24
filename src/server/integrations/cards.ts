/**
 * One card and the client's tool (CLAUDE.md §447): what it is linked to, and, for an Admin, adding
 * it to a tool it isn't in yet. The task drawer's side of two-way sync.
 */

import { prisma } from "@/lib/prisma";
import { providerInfo } from "@/lib/integrations/providers";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { recordAuditEntry } from "@/server/audit-log";
import { assertClientAccess } from "@/server/client-assignments";
import { canSendNotes } from "@/server/integrations/comment-send";
import { IntegrationError } from "@/server/integrations/connections";
import { createFromCard, whyStuck } from "@/server/integrations/engine";
import { isAtLeast } from "@/types/auth";
import type { CardIntegration } from "@/types/integrations";

async function cardFor(user: EffectiveUser, taskId: string) {
  const task = await prisma.task.findFirst({ where: { id: taskId, workspaceId: user.workspaceId }, select: { id: true, clientId: true, parentId: true, archivedAt: true, metadata: true } });
  if (!task) throw new IntegrationError("Task not found.", 404);
  await assertClientAccess(user, task.clientId);
  return task;
}

export async function cardIntegration(user: EffectiveUser, taskId: string): Promise<CardIntegration> {
  const task = await cardFor(user, taskId);
  const link = await prisma.integrationLink.findFirst({
    where: { entityType: "TASK", localId: task.id, connection: { workspaceId: user.workspaceId, clientId: task.clientId } },
    select: { externalKey: true, holds: true, connection: { select: { provider: true, sendChanges: true } } },
  });
  if (link) {
    const { provider, sendChanges } = link.connection;
    // The address is kept on the card itself, under the tool's name (engine.ts, itemMeta).
    const meta = (task.metadata as Record<string, { url?: unknown } | undefined> | null)?.[provider.toLowerCase()];
    const url = typeof meta?.url === "string" && /^https?:\/\//i.test(meta.url) ? meta.url : null;
    return { linked: { tool: providerInfo(provider).label, key: link.externalKey, url, stuck: sendChanges ? whyStuck(link.holds) : [], canSendNotes: await canSendNotes(user, task) }, canAddTo: [] };
  }
  if (!isAtLeast(user.role, "ADMIN") || task.parentId || task.archivedAt) return { linked: null, canAddTo: [] };
  const open = await prisma.integrationConnection.findMany({
    where: { workspaceId: user.workspaceId, clientId: task.clientId, status: "CONNECTED", sendChanges: true, scopeKey: { not: null } },
    select: { id: true, provider: true, scopeName: true },
    orderBy: { createdAt: "asc" },
  });
  return { linked: null, canAddTo: open.map((c) => ({ id: c.id, tool: providerInfo(c.provider).label, name: c.scopeName ?? providerInfo(c.provider).label })) };
}

/** Make the card in the client's tool. The caller has checked the person is an Admin. */
export async function addCardToTool(user: EffectiveUser, taskId: string, connectionId: string): Promise<CardIntegration> {
  const task = await cardFor(user, taskId);
  const conn = await prisma.integrationConnection.findFirst({ where: { id: connectionId, workspaceId: user.workspaceId, clientId: task.clientId } });
  if (!conn) throw new IntegrationError("Connection not found.", 404);
  if (task.parentId || task.archivedAt) throw new IntegrationError(task.parentId ? "Subtasks can't be added on their own." : "An archived card can't be added.", 409);
  const made = await createFromCard(conn, task.id);
  await recordAuditEntry({ workspaceId: user.workspaceId, actorId: user.id, action: "integrations.card.added", target: task.clientId, metadata: { connectionId: conn.id, taskId: task.id, key: made.key } });
  return cardIntegration(user, taskId);
}
