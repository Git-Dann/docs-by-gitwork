/**
 * GET /api/wiki/{token}/invoices — the client's invoices, on their wiki (§390).
 *
 * The whole-wiki link, then a signed-in client user ticked "Sees invoices", or a signed-in
 * member who sees invoices (Admins and HR). The link alone gets a 401 that says to sign in; anyone signed in who
 * may not see invoices gets a 404 (`resolveTokenInvoicesAccess`). Whose Google account reads the
 * folder, and why a read failed, is ours: every failure the client can't fix says "not
 * available right now".
 */
import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import {
  assertInvoicesRate,
  invoicesAccessError,
  readInvoices,
  resolveTokenInvoicesAccess,
} from "@/server/wiki-invoices";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    // Before anything is looked up, so the limit also slows guessing at tokens.
    await assertInvoicesRate(req, "list");
    const resolved = await resolveTokenInvoicesAccess(req, token);
    if (!resolved.ok) {
      const { message, status } = invoicesAccessError(resolved.reason);
      return apiError(message, status);
    }
    return apiOk(await readInvoices(resolved.access));
  } catch (err) {
    return fromError(err);
  }
}
