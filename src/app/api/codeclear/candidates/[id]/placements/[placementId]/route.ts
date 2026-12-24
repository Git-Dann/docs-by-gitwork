import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertCan, canManageCode, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { prisma } from "@/lib/prisma";
import { placementLinkProblem } from "@/server/codeclear-placements";
import { endsBeforeStart, placementUpdateSchema } from "@/server/validators";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string; placementId: string }>;
};

/**
 * PATCH /api/codeclear/candidates/{id}/placements/{placementId}
 *
 * Edit one placement. Superset of fields — iOS "schedule off" sends just
 * { endDate }, the web schedule form can send the full set (project,
 * dates, allocation %, notes, switch client). Workspace-scoped via the
 * parent candidate.
 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canManageCode, "manage placements");
    const workspace = { id: await workspaceIdForRequest(request) };
    const { id: candidateId, placementId } = await context.params;

    const placement = await prisma.placement.findFirst({
      where: {
        id: placementId,
        candidateId,
        candidate: { workspaceId: workspace.id },
      },
      select: { id: true, clientId: true, clientPlatformId: true, startDate: true, endDate: true },
    });
    if (!placement) return apiError("Placement not found.", 404);

    const body = placementUpdateSchema.parse(await request.json());

    // Checked against what is stored too: "schedule off" sends only an end date.
    const startDate = body.startDate ?? placement.startDate;
    const endDate = body.endDate !== undefined ? body.endDate : placement.endDate;
    if ((body.startDate || body.endDate) && endsBeforeStart(startDate, endDate)) {
      return apiError("The end date is before the start.", 400);
    }

    // The repo scope belongs to the client it was set for, so moving the block to another client
    // drops it unless new values came with the move.
    const movedClient = body.clientId !== undefined && body.clientId !== placement.clientId;
    if (movedClient) {
      body.clientPlatformId ??= null;
      body.repoPaths ??= [];
      body.repoBranch ??= null;
    }
    const problem = await placementLinkProblem({
      workspaceId: workspace.id,
      clientId: body.clientId !== undefined ? body.clientId : placement.clientId,
      clientPlatformId: body.clientPlatformId,
    });
    if (problem) return apiError(problem, 404);

    // If the client is being switched, validate it exists in this workspace
    // and grab its name so clientName stays in sync (when not also sent).
    let clientName: string | undefined;
    if (body.clientId !== undefined && body.clientId !== null) {
      const client = await prisma.workspaceClient.findFirst({
        where: { id: body.clientId, workspaceId: workspace.id },
        select: { name: true },
      });
      if (!client) return apiError("Client not found in this workspace.", 404);
      clientName = client.name;
    }

    const updated = await prisma.placement.update({
      where: { id: placement.id },
      data: {
        ...(body.clientId !== undefined ? { clientId: body.clientId } : {}),
        ...(clientName !== undefined ? { clientName } : {}),
        ...(body.clientName !== undefined ? { clientName: body.clientName } : {}),
        ...(body.projectName !== undefined ? { projectName: body.projectName } : {}),
        ...(body.startDate !== undefined ? { startDate: body.startDate } : {}),
        ...(body.endDate !== undefined ? { endDate: body.endDate } : {}),
        ...(body.allocationPercent !== undefined
          ? { allocationPercent: body.allocationPercent }
          : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
        ...(body.clientPlatformId !== undefined
          ? { clientPlatformId: body.clientPlatformId }
          : {}),
        ...(body.repoPaths !== undefined ? { repoPaths: body.repoPaths } : {}),
        ...(body.repoBranch !== undefined ? { repoBranch: body.repoBranch ?? null } : {}),
      },
    });

    return apiOk({
      placement: {
        id: updated.id,
        candidateId: updated.candidateId,
        clientId: updated.clientId,
        clientName: updated.clientName,
        projectName: updated.projectName,
        startDate: updated.startDate.toISOString(),
        endDate: updated.endDate ? updated.endDate.toISOString() : null,
        allocationPercent: updated.allocationPercent,
        notes: updated.notes,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    return fromError(error);
  }
}

/**
 * DELETE /api/codeclear/candidates/{id}/placements/{placementId}
 *
 * Removes a placement entirely (erroneous block, cancelled engagement).
 * Workspace-scoped.
 */
export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canManageCode, "manage placements");
    const workspace = { id: await workspaceIdForRequest(request) };
    const { id: candidateId, placementId } = await context.params;

    const placement = await prisma.placement.findFirst({
      where: {
        id: placementId,
        candidateId,
        candidate: { workspaceId: workspace.id },
      },
      select: { id: true },
    });
    if (!placement) return apiError("Placement not found.", 404);

    await prisma.placement.delete({ where: { id: placement.id } });
    return apiOk({ deleted: true });
  } catch (error) {
    return fromError(error);
  }
}
