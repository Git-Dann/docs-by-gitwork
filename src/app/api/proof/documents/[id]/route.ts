import { NextRequest } from "next/server";
import { assertCan, canManageDocs, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { proofDocumentInclude, serializeProofDocument } from "@/server/proof";
import { proofUpdateSchema } from "@/server/validators";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canManageDocs, "edit a proof document");
    const body = proofUpdateSchema.parse(await request.json());
    const workspace = { id: await workspaceIdForRequest(request) };
    const { id } = await context.params;

    const existing = await prisma.proofDocument.findFirst({
      where: {
        id,
        workspaceId: workspace.id,
      },
    });

    if (!existing) {
      return apiError("Proof document not found.", 404);
    }
    // §430: a proposal from another business can't be linked.
    if (body.proposalId && !(await prisma.document.findFirst({ where: { id: body.proposalId, workspaceId: workspace.id }, select: { id: true } }))) {
      return apiError("Proposal not found.", 404);
    }

    const document = await prisma.proofDocument.update({
      where: {
        id: existing.id,
      },
      data: {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.markdown !== undefined ? { markdown: body.markdown } : {}),
        ...(body.proposalId !== undefined ? { proposalId: body.proposalId } : {}),
        ...(body.touch ? { lastOpenedAt: new Date() } : {}),
        ...(body.archived !== undefined
          ? { archivedAt: body.archived ? new Date() : null }
          : {}),
      },
      include: proofDocumentInclude,
    });

    return apiOk({ document: serializeProofDocument(document) });
  } catch (error) {
    return fromError(error);
  }
}
