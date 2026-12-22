import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { getPaymentsOverview } from "@/server/billing/payments";

/** GET /api/platform/billing/overview — Platform → Payments' headline figures (CLAUDE.md §421). Platform admins only. */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    return apiOk({ overview: await getPaymentsOverview() });
  } catch (error) {
    return fromError(error);
  }
}
