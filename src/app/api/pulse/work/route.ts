import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { canSeeAllClients, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { assignedClientIds } from "@/server/tasks";
import { getPulseWork } from "@/server/pulse";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

/** GET /api/pulse/work: the serious open issues of every project, in order. Scoped like the project list. */
export async function GET(request: NextRequest) {
  try {
    const user = await getEffectiveUserOrNull(request);
    const clientIds = user && !canSeeAllClients(user) ? await assignedClientIds(user) : null;
    const items = await getPulseWork(await workspaceIdForRequest(request), { clientIds, triggeredByUserId: clientIds ? (user?.id ?? null) : null, viewerId: user?.id ?? null });
    return apiOk({ items });
  } catch (error) {
    return fromError(error);
  }
}
