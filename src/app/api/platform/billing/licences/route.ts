import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { createLicenceBatch, licenceBatchSchema, listLicences } from "@/server/billing/licences";

/**
 * GET  /api/platform/billing/licences — every licence code (by its first four characters), its
 *      plan and its uses (CLAUDE.md §422).
 * POST /api/platform/billing/licences { planId, seats?, months?, maxRedemptions?, expiresAt?,
 *      note?, count? } — make 1 to 100 codes. The answer holds the codes and a CSV of them: the
 *      only time they are ever shown. Platform admins only; audited `platform.licence.created`.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    return apiOk({ licences: await listLicences() });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requirePlatformAdmin(request);
    const body = licenceBatchSchema.parse(await request.json());
    const made = await createLicenceBatch(actor.id, body);
    return apiOk({ codes: made.codes, csv: made.csv }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fromError(error);
  }
}
