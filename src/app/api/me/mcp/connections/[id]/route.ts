// Self-revoke for the signed-in user's MCP connections.
//   DELETE /api/me/mcp/connections/:id

import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { revokeOwnConnection } from "@/server/mcp/admin";

export const dynamic = "force-dynamic";

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    // Anyone may disconnect their own Claude, whatever their role (§467): "Connect Claude" can be
    // granted to anybody, and revokeOwnConnection refuses a connection that isn't theirs.
    // The connection is the real person's: never revoked by someone viewing as them (§430).
    if (user.previewedBy) return apiError("Only the person themselves can disconnect this.", 403);
    const { id } = await params;
    await revokeOwnConnection(user, id);
    return apiOk({ ok: true });
  } catch (e) {
    return fromError(e);
  }
}
