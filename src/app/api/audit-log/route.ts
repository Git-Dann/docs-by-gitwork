/**
 * GET /api/audit-log → paginated list of workspace audit entries (admin only).
 *
 * Optional query params:
 *   action — filter by action (e.g. `settings.ai_provider.changed`)
 *   cursor — entry id to paginate from
 *   limit  — max 200, default 50
 */

import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { listAuditLog, listAuditActions } from "@/server/audit-log";
import { assertAtLeastAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    // The role is read from the database, not the session token (§434): a demoted Admin's
    // token still says ADMIN until it is re-minted, which is §88's defect.
    const user = await requireAuthedUser(request);
    assertAtLeastAdmin(user);

    const workspaceId = await workspaceIdForRequest(request);

    const url = request.nextUrl;
    const action = url.searchParams.get("action") ?? undefined;
    const cursor = url.searchParams.get("cursor") ?? undefined;
    const limitRaw = url.searchParams.get("limit");
    const limit = limitRaw ? Math.max(1, Math.min(200, Number.parseInt(limitRaw, 10))) : 50;

    // `actions` powers the filter dropdown — every action present in the log,
    // not a hardcoded subset. Only needed for the first page.
    const [result, actions] = await Promise.all([
      listAuditLog({ workspaceId, action, cursor, limit }),
      cursor ? Promise.resolve(undefined) : listAuditActions(workspaceId),
    ]);

    return apiOk({ ...result, ...(actions ? { actions } : {}) });
  } catch (error) {
    return fromError(error);
  }
}
