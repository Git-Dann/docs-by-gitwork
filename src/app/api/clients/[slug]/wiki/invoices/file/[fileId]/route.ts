/**
 * GET /api/clients/{slug}/wiki/invoices/file/{fileId}[?inline=1] — one invoice, for the team's
 * wiki (§389). The invoices gate (Admins and HR), and only a file under the invoices folder (`readInvoiceFile`).
 */
import { NextRequest } from "next/server";
import { apiError, fromError } from "@/lib/api-response";
import { isDriveId } from "@/lib/client-drive";
import { assertInvoicesRate, invoiceFileResponse, resolveInternalInvoices } from "@/server/wiki-invoices";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string; fileId: string }> }) {
  try {
    const { slug, fileId } = await params;
    if (!isDriveId(fileId)) return apiError("Not a Drive file id", 400);
    const { wiki } = await resolveInternalInvoices(req, slug);
    if (!wiki.enabled) return apiError("Not found", 404);
    await assertInvoicesRate(req, "file");
    return await invoiceFileResponse(req, { audience: "team", wiki }, fileId);
  } catch (err) {
    return fromError(err);
  }
}
