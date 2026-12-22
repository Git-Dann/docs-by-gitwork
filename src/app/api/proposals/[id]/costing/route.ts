/**
 * POST /api/proposals/[id]/costing — replace a document's cost lines and merge the costing
 * block's own fields (currency, discount, payment schedule…).
 *
 * Nothing in the app calls this today (`saveCosting` in lib/api.ts has no UI caller), but it is
 * part of the REST surface an API key can reach, so it is kept and routed through
 * `updateDocument` rather than deleted (CLAUDE.md §11). That gives it the visibility and doc-type
 * gates and the SENT / fully-signed edit locks it used to skip, and cost lines reconciled by id
 * rather than deleted and recreated.
 */

import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { updateDocument } from "@/server/documents";
import { loadDocumentForViewer } from "@/server/documents-load";
import { proposalCostingSchema } from "@/server/validators";
import {
  assertCan,
  canManageDocs,
  canViewCosts,
  getEffectiveUserOrNull,
} from "@/server/auth/effective-user";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    // Editing costs requires both managing docs and being allowed to see costs.
    const actor = await getEffectiveUserOrNull(request);
    assertCan(actor, canManageDocs, "edit documents");
    assertCan(actor, canViewCosts, "edit costs");
    const { id } = await context.params;
    const payload = proposalCostingSchema.parse(await request.json());

    // Gates, locks and the cost-line reconcile all happen in `updateDocument`; it throws 404 / 423
    // as the PATCH does.
    await updateDocument(actor, id, { costLineItems: payload.costLineItems });

    // The costing block's own fields are merged into that one section only, never by resending
    // every section (that would delete a block an autosave added in the meantime).
    await prisma.$transaction(async (tx) => {
      const costingSection = await tx.documentSection.findFirst({
        where: {
          documentId: id,
          key: "costing",
        },
        orderBy: {
          sortOrder: "asc",
        },
      });

      if (costingSection) {
        const currentData = (costingSection.data as Record<string, unknown>) ?? {};
        await tx.documentSection.update({
          where: {
            id: costingSection.id,
          },
          data: {
            data: {
              ...currentData,
              ...(payload.currency ? { currency: payload.currency } : {}),
              ...(payload.discount !== undefined ? { discount: payload.discount } : {}),
              ...(payload.taxRate !== undefined ? { taxRate: payload.taxRate } : {}),
              ...(payload.monthlyCostSummary !== undefined
                ? { monthlyCostSummary: payload.monthlyCostSummary }
                : {}),
              ...(payload.durationSummary !== undefined ? { durationSummary: payload.durationSummary } : {}),
              ...(payload.totalCostLabel !== undefined ? { totalCostLabel: payload.totalCostLabel } : {}),
              ...(payload.supportingNarrative !== undefined
                ? { supportingNarrative: payload.supportingNarrative }
                : {}),
              ...(payload.paymentScheduleIntro !== undefined
                ? { paymentScheduleIntro: payload.paymentScheduleIntro }
                : {}),
              ...(payload.paymentTerms !== undefined ? { paymentTerms: payload.paymentTerms } : {}),
              ...(payload.vatNotice !== undefined ? { vatNotice: payload.vatNotice } : {}),
              ...(payload.ipTransferNotice !== undefined
                ? { ipTransferNotice: payload.ipTransferNotice }
                : {}),
              ...(payload.teamAllocations !== undefined ? { teamAllocations: payload.teamAllocations } : {}),
              ...(payload.paymentSchedule !== undefined ? { paymentSchedule: payload.paymentSchedule } : {}),
              ...(payload.additionalNotes !== undefined ? { additionalNotes: payload.additionalNotes } : {}),
              ...(payload.assignmentTimelineMode !== undefined
                ? { assignmentTimelineMode: payload.assignmentTimelineMode }
                : {}),
            },
          },
        });
      }
    });

    const proposal = await loadDocumentForViewer(actor, id);
    if (!proposal) return apiError("Proposal not found", 404);
    return apiOk({ proposal });
  } catch (error) {
    return fromError(error);
  }
}
