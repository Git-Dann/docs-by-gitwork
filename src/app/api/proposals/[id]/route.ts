import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { loadDocumentForViewer } from "@/server/documents-load";
import { updateDocument } from "@/server/documents";
import { proposalUpdateSchema } from "@/server/validators";
import { getEffectiveUserOrNull } from "@/server/auth/effective-user";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const user = await getEffectiveUserOrNull(request);

    // Shared with the server-rendered editor page, so "which documents may this user see" has
    // exactly one implementation. Null covers both not-found and not-allowed: a developer must
    // not be able to infer that an admin document exists from the status code.
    const proposal = await loadDocumentForViewer(user, id);
    if (!proposal) return apiError("Document not found", 404);

    return apiOk({ proposal });
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const actor = await getEffectiveUserOrNull(request);
    const { id } = await context.params;
    const payload = proposalUpdateSchema.parse(await request.json());
    const proposal = await updateDocument(actor, id, payload);
    return apiOk({ proposal });
  } catch (error) {
    return fromError(error);
  }
}
