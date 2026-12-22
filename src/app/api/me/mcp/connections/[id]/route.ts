// Self-revoke for the signed-in user's MCP connections.
//   DELETE /api/me/mcp/connections/:id

import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser, assertAtLeastAdmin } from "@/server/auth/effective-user";
import { revokeOwnConnection } from "@/server/mcp/admin";

export const dynamic = "force-dynamic";

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    // Matches the page-level Admin+ gate. A user can only revoke their own
    // connection anyway (revokeOwnConnection enforces that), but we gate at
    // the route too so a Staff user can't reach the surface at all for now.
    assertAtLeastAdmin(user);
    // The connection is the real person's: never revoked by someone viewing as them (§430).
    if (user.previewedBy) return apiError("Only the person themselves can disconnect this.", 403);
    const { id } = await params;
    await revokeOwnConnection(user, id);
    return apiOk({ ok: true });
  } catch (e) {
    return fromError(e);
  }
}
