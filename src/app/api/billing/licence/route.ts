import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { ForbiddenError } from "@/server/auth/effective-user";
import { isSuperAdmin } from "@/types/auth";
import { assertWithinRateLimit } from "@/server/rate-limit";
import { requireWebBillingUser } from "@/server/billing/route-guard";
import { redeemForWorkspace } from "@/server/billing/licences";
import { billingConfigured, updateSubscription } from "@/server/billing/stripe";

/**
 * POST /api/billing/licence { code, confirmCancel? } — redeem a licence code on the caller's
 * business (CLAUDE.md §422). Owners only; never Gitwork or a complimentary workspace; never from
 * the iOS app. A business paying by card must confirm its subscription ending at the period end
 * (409 with `needsConfirm` until it does). Ten tries an hour per business and per person, so a
 * code can't be guessed.
 */
export const dynamic = "force-dynamic";

const schema = z.object({ code: z.string().min(1).max(64), confirmCancel: z.boolean().optional() }).strict();

export async function POST(req: Request) {
  try {
    const user = await requireWebBillingUser(req);
    if (!isSuperAdmin(user.role)) throw new ForbiddenError("Only the business's owners can manage billing.");
    const message = "Too many licence codes tried. Try again in an hour.";
    await assertWithinRateLimit({ bucket: `licence-redeem:ws:${user.workspaceId}`, max: 10, windowMs: 60 * 60 * 1000, message });
    await assertWithinRateLimit({ bucket: `licence-redeem:user:${user.id}`, max: 10, windowMs: 60 * 60 * 1000, message });
    const body = schema.parse(await req.json());
    const result = await redeemForWorkspace(
      { workspaceId: user.workspaceId, userId: user.id, code: body.code, confirmCancel: body.confirmCancel },
      { stripeOn: billingConfigured(), cancelAtPeriodEnd: (sub, key) => updateSubscription(sub, { cancelAtPeriodEnd: true }, key) },
    );
    return apiOk(result);
  } catch (error) {
    if (error instanceof Error && (error as { needsConfirm?: boolean }).needsConfirm) {
      return Response.json({ error: error.message, needsConfirm: true }, { status: 409 });
    }
    return fromError(error);
  }
}
