import { prisma } from "@/lib/prisma";
import { currentPlacementWhere } from "@/lib/staff";

/**
 * Which clients a developer is on, and the checks every placement write shares. Used by the two
 * `current-client(s)` routes (Pipeline, the pickers, Portal's Developers list, iOS) and by the
 * schedule editor's placement routes.
 */

export interface CurrentPlacement {
  id: string;
  clientId: string | null;
  startDate: Date;
}

/**
 * What to do to someone's current placements so they are on exactly `clientIds`.
 *
 * - One with only a typed client name (`clientId` null) isn't in any picker, so it is left alone.
 *   It used to be ended by any change made to somebody's other clients.
 * - One that hasn't started yet is removed, not ended: ending it now left a placement that
 *   finished before it began.
 */
export function planCurrentClients(placements: CurrentPlacement[], clientIds: string[], now: Date) {
  const wanted = new Set(clientIds);
  const dropped = placements.filter((p) => p.clientId !== null && !wanted.has(p.clientId));
  const on = new Set(placements.map((p) => p.clientId));
  return {
    end: dropped.filter((p) => p.startDate <= now).map((p) => p.id),
    remove: dropped.filter((p) => p.startDate > now).map((p) => p.id),
    open: [...wanted].filter((id) => !on.has(id)),
  };
}

/** Put a developer on exactly these clients. False when one isn't this workspace's client. */
export async function setCurrentClients(args: { workspaceId: string; candidateId: string; clientIds: string[]; now?: Date }): Promise<boolean> {
  const { workspaceId, candidateId } = args;
  const now = args.now ?? new Date();
  const clientIds = [...new Set(args.clientIds)];
  const clients = clientIds.length
    ? await prisma.workspaceClient.findMany({ where: { id: { in: clientIds }, workspaceId }, select: { id: true, name: true } })
    : [];
  if (clients.length !== clientIds.length) return false;
  const nameOf = new Map(clients.map((c) => [c.id, c.name]));

  await prisma.$transaction(async (tx) => {
    const current = await tx.placement.findMany({
      where: { candidateId, ...currentPlacementWhere(now) },
      select: { id: true, clientId: true, startDate: true },
    });
    const plan = planCurrentClients(current, clientIds, now);
    if (plan.end.length) await tx.placement.updateMany({ where: { id: { in: plan.end } }, data: { endDate: now } });
    if (plan.remove.length) await tx.placement.deleteMany({ where: { id: { in: plan.remove } } });
    if (plan.open.length) {
      await tx.placement.createMany({
        data: plan.open.map((clientId) => ({
          candidateId,
          clientId,
          clientName: nameOf.get(clientId) ?? "",
          projectName: "Active engagement",
          startDate: now,
          endDate: null,
        })),
      });
    }
  });
  return true;
}

/**
 * Why a placement can't point at this client or platform, or null when it can. Both ids come from
 * the caller, so each is looked up in their own workspace, and the platform must be that client's.
 */
export async function placementLinkProblem(args: {
  workspaceId: string;
  clientId: string | null | undefined;
  clientPlatformId: string | null | undefined;
}): Promise<string | null> {
  const { workspaceId, clientId, clientPlatformId } = args;
  if (clientId) {
    const client = await prisma.workspaceClient.findFirst({ where: { id: clientId, workspaceId }, select: { id: true } });
    if (!client) return "Client not found in this workspace.";
  }
  if (clientPlatformId) {
    const platform = await prisma.clientPlatform.findFirst({
      where: { id: clientPlatformId, clientId: clientId ?? "" },
      select: { id: true },
    });
    if (!platform) return "That platform isn't one of this client's.";
  }
  return null;
}

/** True when a rate card row can be linked to this workspace's records. */
export async function rateCardInWorkspace(workspaceId: string, id: string): Promise<boolean> {
  return (await prisma.rateCardPerson.findFirst({ where: { id, workspaceId }, select: { id: true } })) !== null;
}

/** A create or rename that broke the one-handle-per-workspace rule, the only unique one here. */
export function isDuplicateHandle(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "P2002";
}
export const DUPLICATE_HANDLE = "Someone on Staff already has that GitHub handle.";
