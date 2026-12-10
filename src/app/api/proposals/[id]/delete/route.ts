import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { DocumentDeleteRefused, deleteDocument } from "@/server/documents/delete";
import { docsWorkspaceId } from "@/server/documents-scope";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const actor = await getEffectiveUserOrNull(request);
    const { id } = await context.params;
    const workspaceId = await docsWorkspaceId(actor);

    // The rule lives in `deleteDocument` so this route and the MCP tool cannot drift (§212).
    try {
      await deleteDocument(actor, id, workspaceId);
    } catch (refusal) {
      if (refusal instanceof DocumentDeleteRefused) {
        const notFound = refusal.message === "Document not found.";
        const notYours = refusal.message.startsWith("Only the owner");
        return apiError(
          notFound ? "Proposal not found" : `${refusal.message} ${refusal.remedy}`,
          notFound ? 404 : notYours ? 403 : 409,
        );
      }
      throw refusal;
    }

    return apiOk({ ok: true });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      return apiError("Proposal not found", 404);
    }

    return fromError(error);
  }
}
