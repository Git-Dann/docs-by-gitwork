/**
 * A business's own connected services (CLAUDE.md §273): one live `WorkspaceConnection` per
 * workspace and provider. There is no @unique to lean on (CLAUDE.md §2), so the rule lives here:
 * writing a connection reuses the workspace's existing row for that provider and retires any
 * duplicate.
 */

import type { WorkspaceConnection, WorkspaceConnectionProvider, WorkspaceConnectionStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** The workspace's row for this provider, live or not (the oldest, if somehow several). */
export async function connectionRow(workspaceId: string, provider: WorkspaceConnectionProvider): Promise<WorkspaceConnection | null> {
  return prisma.workspaceConnection.findFirst({ where: { workspaceId, provider }, orderBy: { createdAt: "asc" } });
}

/** The live (CONNECTED) connection, or null. */
export async function liveConnection(workspaceId: string, provider: WorkspaceConnectionProvider): Promise<WorkspaceConnection | null> {
  const row = await connectionRow(workspaceId, provider);
  return row?.status === "CONNECTED" ? row : null;
}

export interface ConnectionWrite {
  workspaceId: string;
  provider: WorkspaceConnectionProvider;
  status?: WorkspaceConnectionStatus;
  credentials?: string | null;
  externalId?: string | null;
  externalName?: string | null;
  connectedById?: string | null;
  lastError?: string | null;
}

/** Writes the workspace's one row for this provider, and removes any duplicate beside it. */
export async function saveConnection(input: ConnectionWrite): Promise<WorkspaceConnection> {
  const now = new Date();
  const data = {
    status: input.status ?? "CONNECTED",
    credentials: input.credentials ?? null,
    externalId: input.externalId ?? null,
    externalName: input.externalName ?? null,
    connectedById: input.connectedById ?? null,
    connectedAt: now,
    lastCheckedAt: now,
    lastError: input.lastError ?? null,
    // Connected again: a later break alerts the business's Super Admins once more (§424).
    alertedAt: null,
  } as const;
  const existing = await connectionRow(input.workspaceId, input.provider);
  const row = existing
    ? await prisma.workspaceConnection.update({ where: { id: existing.id }, data })
    : await prisma.workspaceConnection.create({ data: { workspaceId: input.workspaceId, provider: input.provider, ...data } });
  await prisma.workspaceConnection.deleteMany({
    where: { workspaceId: input.workspaceId, provider: input.provider, id: { not: row.id } },
  });
  return row;
}

/** Marks the provider disconnected and drops its credential. Safe to call when nothing is there. */
export async function markDisconnected(
  workspaceId: string,
  provider: WorkspaceConnectionProvider,
  reason: string | null = null,
): Promise<void> {
  await prisma.workspaceConnection.updateMany({
    where: { workspaceId, provider },
    data: { status: "DISCONNECTED", credentials: null, lastError: reason, lastCheckedAt: new Date() },
  });
}
