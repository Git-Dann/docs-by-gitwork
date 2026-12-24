/**
 * Every client's work that needs a look (§482): late, waiting on the client, answered by them,
 * stuck, or due this week, whichever tool it's planned in. Read by /api/client-work, Dispatch's
 * `client_work` and the MCP's `list_client_work`.
 *
 * Active clients the caller can open, and no others: the same rule as Portal's list. Top-level
 * tasks, as the boards count them.
 */

import { prisma } from "@/lib/prisma";
import { compareWork, groupOf, noWork } from "@/lib/tasks/client-work";
import { ForbiddenError, canSeeAllClients, type EffectiveUser } from "@/server/auth/effective-user";
import { assignedClientIds } from "@/server/tasks";
import { isAtLeast, isExternalRole } from "@/types/auth";
import type { ClientWorkClient, ClientWorkItem, ClientWorkResponse } from "@/types/client-work";

const LISTED = 1000;

export function assertClientWork(user: EffectiveUser): void {
  if (isExternalRole(user.role) || (!isAtLeast(user.role, "ADMIN") && !user.permissions.includes("clients"))) {
    throw new ForbiddenError("You don't have access to clients.");
  }
}

export async function loadClientWork(user: EffectiveUser, now: Date = new Date()): Promise<ClientWorkResponse> {
  assertClientWork(user);
  const { workspaceId } = user;
  const all = canSeeAllClients(user);
  const clients = await prisma.workspaceClient.findMany({
    where: { workspaceId, status: "ACTIVE", hidden: false, ...(all ? {} : { id: { in: await assignedClientIds(user) } }) },
    orderBy: { name: "asc" },
    select: { id: true, name: true, slug: true },
  });
  if (!clients.length) return { clients: [], items: [], more: 0 };
  const ids = clients.map((c) => c.id);
  const mayFix = isAtLeast(user.role, "ADMIN");

  const [tasks, connections] = await Promise.all([
    prisma.task.findMany({
      where: { workspaceId, clientId: { in: ids }, parentId: null, archivedAt: null, status: { not: "DONE" } },
      select: { id: true, clientId: true, title: true, status: true, priority: true, dueDate: true, startedAt: true, blockedReason: true, blockedAt: true, blockedResponseAt: true },
    }),
    prisma.integrationConnection.findMany({
      where: { workspaceId, clientId: { in: ids }, status: { in: ["CONNECTED", "NEEDS_RECONNECT"] } },
      orderBy: { createdAt: "asc" },
      select: { id: true, clientId: true, provider: true, status: true, lastSyncError: true, _count: { select: { reviews: { where: { status: "PENDING" } } } } },
    }),
  ]);

  const byId = new Map<string, ClientWorkClient>(clients.map((c) => [c.id, { ...c, open: 0, counts: noWork(), tools: [] }]));
  for (const c of connections) {
    const problem = c.status === "NEEDS_RECONNECT" ? "Needs reconnecting" : c.lastSyncError ? "Last sync failed" : null;
    byId.get(c.clientId)?.tools.push({ provider: c.provider, problem: mayFix ? problem : null, reviews: mayFix ? c._count.reviews : 0 });
  }

  const found = tasks.flatMap((t) => {
    const client = byId.get(t.clientId);
    if (!client) return [];
    client.open += 1;
    const g = groupOf(t, now);
    if (!g) return [];
    client.counts[g.group] += 1;
    return [{ t, g }];
  });
  found.sort((a, b) => compareWork(a.g, b.g) || a.t.title.localeCompare(b.t.title));
  const shown = found.slice(0, LISTED);

  const shownIds = shown.map((f) => f.t.id);
  const [people, links] = await Promise.all([
    prisma.task.findMany({
      where: { id: { in: shownIds } },
      select: { id: true, assignees: { select: { id: true, name: true, email: true, avatarUrl: true } }, assignee: { select: { id: true, name: true, email: true, avatarUrl: true } } },
    }),
    prisma.integrationLink.findMany({
      where: { connectionId: { in: connections.map((c) => c.id) }, entityType: "TASK", localId: { in: shownIds } },
      select: { localId: true, externalKey: true, connectionId: true },
    }),
  ]);
  const who = new Map(people.map((p) => [p.id, p.assignees.length ? p.assignees : p.assignee ? [p.assignee] : []]));
  const providerOf = new Map(connections.map((c) => [c.id, c.provider]));
  const tool = new Map(links.map((l) => [l.localId, { provider: providerOf.get(l.connectionId)!, key: l.externalKey }]));

  const items: ClientWorkItem[] = shown.map(({ t, g }) => ({
    id: t.id,
    clientId: t.clientId,
    title: t.title,
    status: t.status,
    priority: t.priority,
    ...g,
    ask: t.blockedReason,
    people: (who.get(t.id) ?? []).map((p) => ({ id: p.id, name: p.name?.trim() || p.email, avatarUrl: p.avatarUrl })),
    tool: tool.get(t.id) ?? null,
  }));
  return { clients: [...byId.values()], items, more: found.length - shown.length };
}
