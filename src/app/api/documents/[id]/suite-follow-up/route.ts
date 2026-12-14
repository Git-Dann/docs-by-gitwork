/**
 * POST /api/documents/[id]/suite-follow-up  { kind }  (§340)
 *
 * Raises an invoice from a business-suite quote, or the next invoice after a suite invoice, with
 * the same client and priced lines. Admins and Super Admins only, like the suite itself, and only
 * from a document the caller can open.
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { SUITE_FOLLOW_UPS } from "@/lib/press-billing";
import {
  canUseBusinessSuite,
  getEffectiveUserOrNull,
} from "@/server/auth/effective-user";
import { documentForViewerWhere } from "@/server/documents-scope";
import { createSuiteFollowUp } from "@/server/documents/press-suite/create";
import { serializeProposal } from "@/server/proposals";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ kind: z.enum(SUITE_FOLLOW_UPS) }).strict();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getEffectiveUserOrNull(request);
    if (!actor || !canUseBusinessSuite(actor))
      return apiError(
        "Only Admins and Super Admins can use the business suite.",
        403,
      );
    const { id } = await context.params;
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success)
      return apiError(
        'Send { kind: "invoice-from-quote" | "next-invoice" }.',
        400,
      );

    const visible = await prisma.document.findFirst({
      where: await documentForViewerWhere(id, actor),
      select: { workspaceId: true },
    });
    if (!visible) return apiError("Document not found", 404);

    const document = await createSuiteFollowUp({
      workspaceId: visible.workspaceId,
      sourceId: id,
      kind: parsed.data.kind,
      ownerId: actor.id,
      author: { name: actor.name ?? actor.email, email: actor.email },
    });
    if (!document)
      return apiError("That document can't be invoiced this way.", 409);
    return apiOk({ proposal: serializeProposal(document) }, { status: 201 });
  } catch (err) {
    return fromError(err);
  }
}
