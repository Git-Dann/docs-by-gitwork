import { prisma } from "@/lib/prisma";
import { targetKey } from "@/lib/pulse-projects";
import { canSeeAllClients, type EffectiveUser } from "@/server/auth/effective-user";
import { assignedClientIds } from "@/server/tasks";

/**
 * Whose decisions a person sees on a Pulse project.
 *
 * What the team decided about a finding is kept per project, and a project is an address. So a
 * guest who scanned the same public address as a client's site used to read the team's decisions,
 * notes and names, and could change them. Someone who can't see every client shares a project's
 * decisions only when they may see every client it was scanned for. Otherwise they get a set of
 * their own: nothing of the team's is read or written, and nothing says there is a team's set.
 */
export type ProjectViewer = {
  userId: string | null;
  /** The clients they may see. */
  clientIds: string[];
} | null; // null: sees every client

export async function projectViewer(user: EffectiveUser | null): Promise<ProjectViewer> {
  if (!user || canSeeAllClients(user)) return null;
  return { userId: user.id, clientIds: await assignedClientIds(user) };
}

/** The same, from the scope the scan lists are read with. */
export function viewerFromScope(scope?: { clientIds?: string[] | null; triggeredByUserId?: string | null }): ProjectViewer {
  return scope?.clientIds == null ? null : { userId: scope.triggeredByUserId ?? null, clientIds: scope.clientIds };
}

/** May they see this one scan? The rule `listPulseScans` filters by. */
export function seesScan(viewer: ProjectViewer, scan: { clientId: string | null; triggeredByUserId: string | null }): boolean {
  if (!viewer) return true;
  return (viewer.userId !== null && scan.triggeredByUserId === viewer.userId) || (scan.clientId !== null && viewer.clientIds.includes(scan.clientId));
}

/**
 * The key each project's decisions are stored under for this person: the project's own, or one
 * only they use. A project with no client is theirs to share while nobody else has scanned it.
 */
export async function decisionKeys(workspaceId: string, viewer: ProjectViewer, keys: string[]): Promise<(key: string) => string> {
  if (!viewer || keys.length === 0) return (key) => key;
  const wanted = new Set(keys);
  const scans = (await prisma.pulseScan.findMany({
    where: { workspaceId },
    select: { clientId: true, triggeredByUserId: true, inputUrl: true, inputGithubRepo: true, projectName: true },
  })).filter((s) => wanted.has(targetKey(s)));
  const shared = new Set(keys.filter((key) => {
    const of = scans.filter((s) => targetKey(s) === key);
    const clients = of.map((s) => s.clientId).filter((id): id is string => id !== null);
    return clients.length > 0 ? clients.every((id) => viewer.clientIds.includes(id)) : of.length > 0 && of.every((s) => viewer.userId !== null && s.triggeredByUserId === viewer.userId);
  }));
  // In front, because a project's own key always starts url:, repo: or name:, so no address or
  // project name someone types can land on another person's set.
  return (key) => (shared.has(key) ? key : `user:${viewer.userId ?? "none"}|${key}`);
}

/**
 * Whose decisions a scan's report is drawn with. A shared report has no reader to ask, so it
 * follows the scan: a client's scan shows the team's, a guest's own scan shows the guest's.
 */
export async function viewerOfScan(scan: { workspaceId: string; clientId: string | null; triggeredByUserId: string | null }): Promise<ProjectViewer> {
  if (scan.clientId || !scan.triggeredByUserId) return null;
  const { resolveEffectiveUserById } = await import("@/server/mcp/auth");
  const user = await resolveEffectiveUserById(scan.triggeredByUserId, scan.workspaceId, { onlyThisWorkspace: true });
  // Somebody who has since left: their scan is still only theirs.
  return user ? projectViewer(user) : { userId: scan.triggeredByUserId, clientIds: [] };
}
