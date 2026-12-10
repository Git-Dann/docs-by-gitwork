/**
 * GET/PUT /api/documents/[id]/access — who inside the workspace may open this document (§277).
 *
 * Not the public client link: that is `/api/documents/[id]/share`. GET answers for anyone who can
 * see the document; PUT is for its owner and for Admins and Super Admins.
 */

import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertCan, canViewDocs, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { getDocumentAccess, setDocumentAccess } from "@/server/documents/access";
import { documentAccessSchema } from "@/server/validators";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const viewer = await getEffectiveUserOrNull(request);
    assertCan(viewer, canViewDocs, "view documents");
    const { id } = await context.params;
    const access = await getDocumentAccess(id, viewer);
    if (!access) return apiError("Document not found", 404);
    return apiOk({ access });
  } catch (error) {
    return fromError(error);
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const viewer = await getEffectiveUserOrNull(request);
    assertCan(viewer, canViewDocs, "view documents");
    const { id } = await context.params;
    const body = documentAccessSchema.parse(await request.json());
    const access = await setDocumentAccess(id, viewer, body);
    return apiOk({ access });
  } catch (error) {
    return fromError(error);
  }
}
