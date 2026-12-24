import { NextRequest } from "next/server";
import { assertCan, canManageCode, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { setCurrentClients } from "@/server/codeclear-placements";
import { currentPlacementWhere } from "@/lib/staff";
import { currentClientUpdateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

/**
 * PATCH /api/codeclear/candidates/{id}/current-client
 *
 * One client only: { clientId: string | null }. Null takes them off every client. The same rules
 * as `current-clients`, so someone already on that client keeps the placement they have.
 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canManageCode, "manage a developer's clients");
    const workspaceId = await workspaceIdForRequest(request);
    const { id: candidateId } = await context.params;

    const candidate = await prisma.candidate.findFirst({
      where: { id: candidateId, workspaceId },
      select: { id: true },
    });

    if (!candidate) {
      return apiError("Candidate not found.", 404);
    }

    const body = currentClientUpdateSchema.parse(await request.json());
    const clientId = body.clientId ?? null;
    if (!(await setCurrentClients({ workspaceId, candidateId: candidate.id, clientIds: clientId ? [clientId] : [] }))) {
      return apiError("Client not found in this workspace.", 404);
    }
    const placement = clientId
      ? await prisma.placement.findFirst({
          where: { candidateId: candidate.id, clientId, ...currentPlacementWhere() },
          orderBy: { startDate: "desc" },
        })
      : null;

    return apiOk({ placement, clientId });
  } catch (error) {
    return fromError(error);
  }
}
