/**
 * A business's own GitHub token (CLAUDE.md §273, docs/setup/github.md).
 *
 * The server's GITHUB_TOKEN is Gitwork's GitHub account, so it reads for Gitwork only
 * (src/server/workspaces/home.ts, serverGithubFor).
 * Every other business pastes a fine-grained token in Settings → Integrations → GitHub; it is
 * stored encrypted on a `WorkspaceConnection` GITHUB row and used only for that workspace.
 */

import { readSecret, storeSecret } from "@/server/stored-secret";
import { recordAuditEntry } from "@/server/audit-log";
import { isGitworkWorkspace, serverGithubFor } from "@/server/workspaces/home";
import { liveConnection, markDisconnected, saveConnection } from "@/server/connections/workspace-connections";

/**
 * How this workspace reads GitHub, or null when it can't:
 * - `{ token: undefined }` — the server's GITHUB_TOKEN (Gitwork only, exactly as before);
 * - `{ token }` — the workspace's own connected token.
 */
export type GithubAccess = { token: string | undefined; source: "server" | "workspace" };

export async function githubAccessFor(workspaceId: string | null | undefined): Promise<GithubAccess | null> {
  if (!workspaceId) return null;
  if (await isGitworkWorkspace(workspaceId)) {
    return (await serverGithubFor(workspaceId)) ? { token: undefined, source: "server" } : null;
  }
  const conn = await liveConnection(workspaceId, "GITHUB");
  const token = readSecret(conn?.credentials);
  return token ? { token, source: "workspace" } : null;
}

export class GithubTokenError extends Error {}

/** GET /user and the repositories the token can see. Throws GithubTokenError with a plain reason. */
export async function checkGithubToken(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ login: string; repoCount: number; repos: string[] }> {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "foundry-by-gitwork", Authorization: `Bearer ${token}` };
  const me = await fetchImpl("https://api.github.com/user", { headers, cache: "no-store" });
  if (me.status === 401) throw new GithubTokenError("GitHub didn't accept that token. Check it was copied in full and hasn't expired.");
  if (!me.ok) throw new GithubTokenError(`GitHub answered ${me.status}. Try again in a minute.`);
  const login = ((await me.json()) as { login?: string }).login ?? "unknown";
  const reposRes = await fetchImpl("https://api.github.com/user/repos?per_page=100&sort=updated", { headers, cache: "no-store" });
  const repos = reposRes.ok ? ((await reposRes.json()) as { full_name?: string }[]).map((r) => r.full_name ?? "").filter(Boolean) : [];
  return { login, repoCount: repos.length, repos: repos.slice(0, 20) };
}

/** Save & check: refuses a token GitHub won't accept, stores one it does. Never for Gitwork. */
export async function saveGithubToken(input: { workspaceId: string; actorId: string; token: string }, fetchImpl: typeof fetch = fetch) {
  if (await isGitworkWorkspace(input.workspaceId)) {
    throw new GithubTokenError("Gitwork reads GitHub with the server's own token.");
  }
  const token = input.token.trim();
  if (!/^(github_pat_|ghp_|gho_|ghu_|ghs_)[A-Za-z0-9_]{20,}$/.test(token)) {
    throw new GithubTokenError("That doesn't look like a GitHub token. A fine-grained token starts github_pat_.");
  }
  const checked = await checkGithubToken(token, fetchImpl);
  await saveConnection({
    workspaceId: input.workspaceId,
    provider: "GITHUB",
    credentials: storeSecret(token),
    externalId: checked.login,
    externalName: `${checked.repoCount} repositor${checked.repoCount === 1 ? "y" : "ies"}`,
    connectedById: input.actorId,
  });
  await recordAuditEntry({
    workspaceId: input.workspaceId,
    actorId: input.actorId,
    action: "integration.github.connected",
    target: checked.login,
    metadata: { repoCount: checked.repoCount },
  });
  return checked;
}

export async function disconnectGithub(workspaceId: string, actorId: string): Promise<void> {
  await markDisconnected(workspaceId, "GITHUB");
  await recordAuditEntry({ workspaceId, actorId, action: "integration.github.disconnected" });
}
