/**
 * GET /api/wiki/{token}/invoices/file/{fileId}[?inline=1] — one invoice for the client (§389).
 * The same gate as the list (`resolveTokenInvoicesAccess`), and only a file under the invoices
 * folder. PDFs open inline for the preview; anything else downloads.
 */
import { NextRequest } from "next/server";
import { apiError, fromError } from "@/lib/api-response";
import { isDriveId } from "@/lib/client-drive";
import {
  assertInvoicesRate,
  invoiceFileResponse,
  invoicesAccessError,
  resolveTokenInvoicesAccess,
} from "@/server/wiki-invoices";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string; fileId: string }> }) {
  try {
    const { token, fileId } = await params;
    if (!isDriveId(fileId)) return apiError("Not a Drive file id", 400);
    const resolved = await resolveTokenInvoicesAccess(req, token);
    if (!resolved.ok) {
      const { message, status } = invoicesAccessError(resolved.reason);
      return apiError(message, status);
    }
    await assertInvoicesRate(req, "file");
    return await invoiceFileResponse(req, resolved.access, fileId);
  } catch (err) {
    return fromError(err);
  }
}
