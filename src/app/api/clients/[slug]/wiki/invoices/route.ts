/**
 * GET /api/clients/{slug}/wiki/invoices — the client's invoices, for the team's wiki (§389).
 *
 * The invoices gate (`teamSeesInvoices`): Admins and above, and `clients.viewFinancials` (HR); anyone else gets a 404
 * (`resolveInternalInvoices`). Read with the same Google sign-in the client's copy uses, so
 * the team sees exactly what the client sees.
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { INVOICES_STATE_MESSAGE } from "@/lib/wiki-invoices";
import { assertInvoicesRate, readInvoices, resolveInternalInvoices } from "@/server/wiki-invoices";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const { wiki } = await resolveInternalInvoices(req, slug);
    await assertInvoicesRate(req, "list");
    if (!wiki.enabled) {
      return apiOk({ state: "no_folder", invoices: [], partial: false, message: INVOICES_STATE_MESSAGE.no_folder.team });
    }
    return apiOk(await readInvoices({ audience: "team", wiki }));
  } catch (err) {
    return fromError(err);
  }
}
