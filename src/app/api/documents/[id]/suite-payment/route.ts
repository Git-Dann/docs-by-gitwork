/**
 * PATCH /api/documents/[id]/suite-payment  { paid }  (§342)
 *
 * Marks a business-suite invoice paid, or not paid. Admins and Super Admins only, like the suite,
 * and only on a document the caller can open.
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { canUseBusinessSuite, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { documentForViewerWhere } from "@/server/documents-scope";
import { setInvoicePaid } from "@/server/documents/press-suite/create";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ paid: z.boolean() }).strict();

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getEffectiveUserOrNull(request);
    if (!actor || !canUseBusinessSuite(actor)) return apiError("Only Admins and Super Admins can mark invoices paid.", 403);
    const { id } = await context.params;
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return apiError("Send { paid: true | false }.", 400);
    const visible = await prisma.document.findFirst({ where: await documentForViewerWhere(id, actor), select: { workspaceId: true } });
    if (!visible) return apiError("Document not found", 404);
    const payment = await setInvoicePaid(visible.workspaceId, id, parsed.data.paid);
    if (!payment) return apiError("Only a business-suite invoice can be marked paid.", 409);
    return apiOk({ payment });
  } catch (err) {
    return fromError(err);
  }
}
