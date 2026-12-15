/**
 * Run GitHub work as a business (§353). The server's GITHUB_TOKEN is Gitwork's GitHub account:
 * until Dec 2026 a Pulse repo scan, a code-health clone, a Hiring analysis or a fix-agent PR used
 * it for whichever business asked, so a business with Pulse switched on could read any private
 * repository Gitwork's account can see, and open pull requests as Gitwork.
 *
 * `withWorkspaceGithub` runs `fn` with the token `githubAccessFor` chooses: the server's for
 * Gitwork, the business's own connected token for anyone else, or none (public repositories
 * only). Every read in src/lib/github.ts inside `fn` uses it, through `githubToken()`.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { registerGithubTokenScope } from "@/lib/github";
import { githubAccessFor } from "@/server/github-connection";

const scope = new AsyncLocalStorage<{ token: string | null }>();
registerGithubTokenScope(() => scope.getStore());

/** Run `fn` with exactly this token (null: no token at all). Exported for tests. */
export function runWithGithubToken<T>(token: string | null, fn: () => T): T {
  return scope.run({ token }, fn);
}

/** Run `fn` reading GitHub as this workspace. */
export async function withWorkspaceGithub<T>(workspaceId: string | null | undefined, fn: () => Promise<T>): Promise<T> {
  const access = await githubAccessFor(workspaceId);
  const token = access ? (access.token ?? process.env.GITHUB_TOKEN?.trim() ?? null) : null;
  return runWithGithubToken(token || null, fn);
}
