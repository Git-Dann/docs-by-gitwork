import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { ledgerFiltersFromUrl, listLedger } from "@/server/billing/payments";

/**
 * GET /api/platform/billing/ledger?tab=invoices|payments|refunds|events&status=&workspaceId=&from=&to=&q=&page=
 * — one page of Foundry's payments ledger, newest first (CLAUDE.md §421). Platform admins only.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    const { tab, filters, page } = ledgerFiltersFromUrl(new URL(request.url));
    return apiOk(await listLedger(tab, filters, page));
  } catch (error) {
    return fromError(error);
  }
}
