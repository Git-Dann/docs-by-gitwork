import { NextRequest } from "next/server";
import { assertCan, canManageCode, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { setCurrentClients } from "@/server/codeclear-placements";
import { currentClientsUpdateSchema } from "@/server/validators";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

/**
 * PATCH /api/codeclear/candidates/{id}/current-clients
 *
 * The clients a developer is on, as a list: { clientIds: string[] }. Clients left out are ended
 * now, new ones start now, and the rest are untouched. An empty list ends them all. The rules are
 * `planCurrentClients` (src/server/codeclear-placements.ts).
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
    if (!candidate) return apiError("Candidate not found.", 404);

    const body = currentClientsUpdateSchema.parse(await request.json());
    const desiredIds = [...new Set(body.clientIds)];
    if (!(await setCurrentClients({ workspaceId, candidateId: candidate.id, clientIds: desiredIds }))) {
      return apiError("One or more clients not found in this workspace.", 404);
    }

    return apiOk({ clientIds: desiredIds });
  } catch (error) {
    return fromError(error);
  }
}
