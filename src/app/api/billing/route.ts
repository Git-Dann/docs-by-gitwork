import { apiOk, fromError } from "@/lib/api-response";
import { requireWebBillingUser } from "@/server/billing/route-guard";
import { getBillingOverview } from "@/server/billing/workspace-billing";

/** GET /api/billing — the caller's business's plan, status and trial (§272). Owners only; 404 for a complimentary workspace. */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireWebBillingUser(req);
    return apiOk({ billing: await getBillingOverview(user) });
  } catch (error) {
    return fromError(error);
  }
}
