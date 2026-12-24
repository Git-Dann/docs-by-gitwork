import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import {
  getHandbookArticle,
  updateHandbookArticle,
  deleteHandbookArticle,
  recordHandbookView,
} from "@/server/handbook";
import { handbookUpdateSchema } from "@/server/validators";
import { assertCan, canManageHandbook, canReadHandbook, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canReadHandbook, "view the handbook");
    const { id } = await params; // an id or a slug
    const workspaceId = await workspaceIdForRequest(request);
    // A reader asking for a draft gets the same answer as for one that doesn't exist.
    const article = await getHandbookArticle(workspaceId, id, {
      publishedOnly: Boolean(user && !canManageHandbook(user)),
    });
    if (!article) return apiError("Article not found", 404);
    // Fire-and-forget view counter — never blocks the read.
    void recordHandbookView(workspaceId, article.id);
    return apiOk({ article });
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManageHandbook, "edit handbook articles");
    const { id } = await params;
    const body = await request.json();
    const data = handbookUpdateSchema.parse(body);
    const article = await updateHandbookArticle(await workspaceIdForRequest(request), id, {
      ...data,
      // Whoever last changed the text is its author; the server module decides if it changed.
      authorId: user?.id ?? undefined,
    });
    if (!article) return apiError("Article not found", 404);
    return apiOk({ article });
  } catch (error) {
    return fromError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canManageHandbook, "delete handbook articles");
    const { id } = await params;
    const ok = await deleteHandbookArticle(await workspaceIdForRequest(request), id);
    if (!ok) return apiError("Article not found", 404);
    return apiOk({ deleted: true });
  } catch (error) {
    return fromError(error);
  }
}
