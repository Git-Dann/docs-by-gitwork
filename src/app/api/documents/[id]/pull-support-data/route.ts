import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { pullSupportDataIntoDocument } from "@/server/support-report-doc";
import { requireViewableDocument } from "@/server/documents-load";
import { requireSupportClient } from "@/server/support-scope";
import { assertCan, canManageDocs, getEffectiveUserOrNull } from "@/server/auth/effective-user";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// POST /api/documents/[id]/pull-support-data
// Body: { clientId (support client), periodStart, periodEnd, periodLabel, connectionIds? }
// Fills the open REPORT document's data sections from the client's live support data,
// leaving the narrative sections untouched.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    // This rewrites the document's sections, so it needs the same right as editing it, and the
    // document must be one the caller may open (workspace, visibility and type, §430).
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManageDocs, "edit documents");
    await requireViewableDocument(id, user);
    const body = (await request.json().catch(() => ({}))) as {
      clientId?: string;
      periodStart?: string;
      periodEnd?: string;
      periodLabel?: string;
      connectionIds?: unknown;
    };

    if (!body.clientId || !body.periodStart || !body.periodEnd || !body.periodLabel) {
      return apiError("clientId, periodStart, periodEnd and periodLabel are required", 400);
    }

    // The Care client must be this business's, and the caller must hold Care's manage grant:
    // the same check as generating the report from Care (reports/generate-doc). Without it any
    // Docs editor could pull another business's support figures by naming its client id (§430).
    await requireSupportClient(request, body.clientId, "manage");

    const connectionIds = Array.isArray(body.connectionIds)
      ? body.connectionIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : undefined;

    const result = await pullSupportDataIntoDocument({
      documentId: id,
      clientId: body.clientId,
      periodStart: body.periodStart,
      periodEnd: body.periodEnd,
      periodLabel: body.periodLabel,
      connectionIds,
    });

    return apiOk(result);
  } catch (error) {
    return fromError(error);
  }
}
