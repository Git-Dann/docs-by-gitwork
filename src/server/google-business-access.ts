/**
 * Who may use "Connect Google" (CLAUDE.md §273): anyone signed in to a business other than
 * Gitwork. Gitwork's people connect with Gitwork's own Google client, and its tokens must never
 * mix with the business client's. Returns the refusal to show, or null.
 */
import { isGitworkWorkspace } from "@/server/workspaces/home";

export async function assertNotGitworkGoogle(user: { workspaceId: string }): Promise<string | null> {
  if (await isGitworkWorkspace(user.workspaceId)) {
    return "Gitwork connects Google by signing in with Google. Sign out and back in to reconnect.";
  }
  return null;
}
