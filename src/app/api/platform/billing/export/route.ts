import { fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { CSV_ROW_LIMIT, ledgerCsv, ledgerFiltersFromUrl } from "@/server/billing/payments";

/**
 * GET /api/platform/billing/export?tab=…&(the ledger's filters) — the same rows as a CSV file, up
 * to CSV_ROW_LIMIT of them (CLAUDE.md §421). Platform admins only.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    const { tab, filters } = ledgerFiltersFromUrl(new URL(request.url));
    const csv = await ledgerCsv(tab, filters);
    const day = new Date().toISOString().slice(0, 10);
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="foundry-${tab}-${day}.csv"`,
        "Cache-Control": "no-store",
        "X-Row-Limit": String(CSV_ROW_LIMIT),
      },
    });
  } catch (error) {
    return fromError(error);
  }
}
