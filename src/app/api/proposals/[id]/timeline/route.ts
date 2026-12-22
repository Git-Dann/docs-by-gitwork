/**
 * POST /api/proposals/[id]/timeline — replace a document's timeline phases (and optionally the
 * timeline block's view mode).
 *
 * Nothing in the app calls this today (`saveTimeline` in lib/api.ts has no UI caller), but it is
 * part of the REST surface an API key can reach, so it is kept and routed through
 * `updateDocument` rather than deleted (CLAUDE.md §11: a removed route is invisible to the gate).
 * That gives it everything the editor's save has and this route used to skip: the visibility and
 * doc-type gates, the SENT / fully-signed edit locks, and phases reconciled by id rather than
 * deleted and recreated, which broke every payment-schedule row's `timelinePhaseId` link.
 */

import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { updateDocument } from "@/server/documents";
import { loadDocumentForViewer } from "@/server/documents-load";
import { proposalTimelineSchema } from "@/server/validators";
import { getEffectiveUserOrNull } from "@/server/auth/effective-user";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const actor = await getEffectiveUserOrNull(request);
    const { id } = await context.params;
    const payload = proposalTimelineSchema.parse(await request.json());

    // Gates, locks and the phase reconcile all happen here; it throws 404 / 423 as the PATCH does.
    await updateDocument(actor, id, { timelinePhases: payload.timelinePhases });

    // The view mode lives on the timeline block's data. Merged into that one section only, never
    // by resending every section (that would delete a block an autosave added in the meantime).
    if (payload.viewMode) {
      const timelineSection = await prisma.documentSection.findFirst({
        where: { documentId: id, key: "timeline" },
        orderBy: { sortOrder: "asc" },
      });
      if (timelineSection) {
        const currentData = (timelineSection.data as Record<string, unknown>) ?? {};
        await prisma.documentSection.update({
          where: { id: timelineSection.id },
          data: { data: { ...currentData, viewMode: payload.viewMode } },
        });
      }
    }

    const proposal = await loadDocumentForViewer(actor, id);
    if (!proposal) return apiError("Proposal not found", 404);
    return apiOk({ proposal });
  } catch (error) {
    return fromError(error);
  }
}
