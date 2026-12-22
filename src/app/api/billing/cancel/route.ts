import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requireWebBillingUser } from "@/server/billing/route-guard";
import { setOwnerCancellation } from "@/server/billing/workspace-billing";

/**
 * POST /api/billing/cancel { cancel: true | false } — an owner ends their card subscription at the
 * end of the period they've paid for, or takes that back (CLAUDE.md §422). Online cancellation,
 * as California's auto-renewal law asks. Owners only; never Gitwork or a complimentary workspace;
 * never from the iOS app.
 */
export const dynamic = "force-dynamic";

const schema = z.object({ cancel: z.boolean() }).strict();

export async function POST(req: Request) {
  try {
    const user = await requireWebBillingUser(req);
    const { cancel } = schema.parse(await req.json());
    return apiOk(await setOwnerCancellation(user, cancel));
  } catch (error) {
    return fromError(error);
  }
}
