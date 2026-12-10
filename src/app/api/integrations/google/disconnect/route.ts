/**
 * POST /api/integrations/google/disconnect — "Disconnect Google" for the signed-in person at a
 * business (CLAUDE.md §273). Clears only their own business-client token; a Gitwork token is
 * cleared by /api/integrations/gmail/disconnect as before.
 */
import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { clearBusinessGoogle } from "@/server/google-business-oauth";
import { recordAuditEntry } from "@/server/audit-log";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    await clearBusinessGoogle(user.id);
    await recordAuditEntry({ workspaceId: user.workspaceId, actorId: user.id, action: "integration.google.disconnected", target: user.id });
    return apiOk({ disconnected: true });
  } catch (error) {
    return fromError(error);
  }
}
