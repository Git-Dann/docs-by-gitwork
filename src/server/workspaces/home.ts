/**
 * Gitwork's own workspace (CLAUDE.md §270).
 *
 * Some things in Foundry belong to Gitwork the business, not to the product: Big Wedge's golf
 * console and course requests, the Pulse leads list, the env GitHub token and AI admin keys,
 * Gitwork's document templates. Each of those asks "is this caller's workspace Gitwork's?"
 * here, so a second business never reaches them, while Gitwork sees no change.
 *
 * Matched on the slug (`HOME_WORKSPACE_SLUG`), the same rule the Platform console uses. The id is
 * cached once found; "not found" is not cached, so a fresh database that creates the workspace
 * later still answers correctly.
 */

import { prisma } from "@/lib/prisma";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";
import { COURSE_REQUESTS_SLUGS, GOLF_DATA_SLUGS } from "@/lib/wiki-sections";
import { AGENCY_CLIENT_SLUG } from "@/lib/agency-client";

let cachedId: string | null = null;

/** Gitwork's workspace id, or null when this database has no Gitwork workspace. */
export async function gitworkWorkspaceId(): Promise<string | null> {
  if (cachedId) return cachedId;
  const ws = await prisma.workspace.findUnique({ where: { slug: HOME_WORKSPACE_SLUG }, select: { id: true } });
  if (ws) cachedId = ws.id;
  return ws?.id ?? null;
}

/** Is this Gitwork's own workspace? False for a missing id. */
export async function isGitworkWorkspace(workspaceId: string | null | undefined): Promise<boolean> {
  if (!workspaceId) return false;
  const id = await gitworkWorkspaceId();
  return id !== null && id === workspaceId;
}

/** Tests only: forget the cached id. */
export function resetGitworkWorkspaceCache(): void {
  cachedId = null;
}

/**
 * For a route that is Gitwork's alone (the Pulse leads list): throws a 404 for a caller in any
 * other workspace. A null caller is the env API key, which is Gitwork's, so it passes as before.
 */
export async function assertGitworkCaller(user: { workspaceId: string } | null): Promise<void> {
  if (user && !(await isGitworkWorkspace(user.workspaceId))) {
    throw Object.assign(new Error("Not found"), { status: 404 });
  }
}

/**
 * May this workspace read GitHub with the server's GITHUB_TOKEN? That token is Gitwork's GitHub
 * account, so only Gitwork's workspace: Dispatch and link checks acting for another business say
 * GitHub isn't connected instead of reading with Gitwork's access.
 */
export async function serverGithubFor(workspaceId: string | null | undefined): Promise<boolean> {
  return Boolean(process.env.GITHUB_TOKEN?.trim()) && (await isGitworkWorkspace(workspaceId));
}

/** Golf Data is Big Wedge's console: a `wedge` client in Gitwork's workspace, nowhere else. */
export async function hasGolfData(workspaceId: string | null | undefined, clientSlug: string | null | undefined): Promise<boolean> {
  return Boolean(clientSlug && GOLF_DATA_SLUGS.includes(clientSlug)) && (await isGitworkWorkspace(workspaceId));
}

/** Course requests are Big Wedge's pipeline: a `wedge` client in Gitwork's workspace, nowhere else. */
export async function hasCourseRequestsIn(
  workspaceId: string | null | undefined,
  clientSlug: string | null | undefined,
): Promise<boolean> {
  return Boolean(clientSlug && COURSE_REQUESTS_SLUGS.includes(clientSlug)) && (await isGitworkWorkspace(workspaceId));
}

/**
 * Where "View all monitors" goes. Gitwork's board lives on its own wiki (§104); another business
 * has no Gitwork wiki, so it gets the Monitors page (§108).
 */
export async function allMonitorsPath(workspaceId: string | null | undefined): Promise<string> {
  return (await isGitworkWorkspace(workspaceId)) ? `/app/portal/${AGENCY_CLIENT_SLUG}/wiki#monitors` : "/app/monitors";
}

/**
 * A workspace's own email domains: whose addresses are "us", not a client. Gitwork keeps the list
 * each caller has always used (`gitworkDomains`); another business uses the domains its members
 * sign in with (`Workspace.allowedEmailDomains`), never Gitwork's.
 */
export async function ownEmailDomains(
  workspaceId: string | null | undefined,
  gitworkDomains: readonly string[],
): Promise<string[]> {
  if (!workspaceId || (await isGitworkWorkspace(workspaceId))) return [...gitworkDomains];
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { allowedEmailDomains: true } });
  return (ws?.allowedEmailDomains ?? []).map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
}
