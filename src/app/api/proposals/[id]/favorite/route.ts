import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import {
  allowedDocTypesForUser,
  assertCan,
  canManageDocs,
  getEffectiveUserOrNull,
} from "@/server/auth/effective-user";
import { documentForViewerWhere } from "@/server/documents-scope";
import { setDocumentFavorite } from "@/server/documents/access";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Star or unstar a document for the caller (the Docs dashboard star + Favorites collection).
 * Per person since §275: it was one flag for the whole team. Dedicated route — kept off the main
 * PATCH so it sidesteps the SENT/terminal edit-locks (you can star a sent doc).
 * Body: `{ isFavorite: boolean }`.
 */
export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const actor = await getEffectiveUserOrNull(request);
    assertCan(actor, canManageDocs, "manage documents");
    const { id } = await context.params;

    const body = (await request.json().catch(() => ({}))) as { isFavorite?: unknown };
    const isFavorite = body.isFavorite === true;

    // A star belongs to a person; the workspace API key has nobody to give it to.
    if (!actor) return apiError("A favourite belongs to a signed-in person.", 400);

    const existing = await prisma.document.findFirst({
      where: await documentForViewerWhere(id, actor),
      select: { id: true, documentType: true },
    });
    if (!existing) {
      return apiError("Document not found", 404);
    }
    // Type gate: a developer must never touch an admin doc type (mirrors GET/PATCH 404).
    if (actor && !allowedDocTypesForUser(actor).includes(existing.documentType)) {
      return apiError("Document not found", 404);
    }

    await setDocumentFavorite(id, actor.id, isFavorite);

    return apiOk({ proposal: { id, isFavorite } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      return apiError("Document not found", 404);
    }
    return fromError(error);
  }
}
