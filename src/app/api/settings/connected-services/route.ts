/**
 * GET /api/settings/connected-services — what this business has connected (Slack, the caller's
 * own Google, GitHub), for Settings → Integrations (CLAUDE.md §273). A business also gets `extras`
 * for the Connections cards (§424): channel count, when something broke, email, AI and Jira. Scoped to the caller's
 * workspace and their own Google account; names what is connected, never a credential.
 */
import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { connectedServicesFor } from "@/server/connections/status";
import { connectionsExtrasFor } from "@/server/connections/overview";
import { isAtLeast } from "@/types/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    const services = await connectedServicesFor(user.workspaceId, user.id);
    // The Connections page's extra facts (§424), for a business only: Gitwork's answer is unchanged.
    const extras = services.isGitwork ? undefined : await connectionsExtrasFor(user.workspaceId);
    return apiOk({ ...services, canManage: isAtLeast(user.role, "ADMIN"), ...(extras ? { extras } : {}) });
  } catch (error) {
    return fromError(error);
  }
}
