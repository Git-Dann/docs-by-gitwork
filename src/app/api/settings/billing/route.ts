import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { BillingSettingsSchema, hasBankDetails } from "@/lib/press-billing";
import {
  assertAtLeastAdmin,
  assertSuperAdmin,
  requireAuthedUser,
} from "@/server/auth/effective-user";
import { isAtLeast } from "@/types/auth";
import { loadBilling, saveBilling } from "@/server/workspace-billing";

export const dynamic = "force-dynamic";

/**
 * GET: the bank details and payment terms (§340). A Super Admin gets everything; an Admin gets
 * only the terms and whether bank details are set, which is all the business-suite gallery needs.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAuthedUser(req);
    assertAtLeastAdmin(user);
    const billing = await loadBilling(user.workspaceId);
    if (isAtLeast(user.role, "SUPER_ADMIN"))
      return apiOk({ billing, hasBankDetails: hasBankDetails(billing) });
    return apiOk({
      terms: { paymentDays: billing.paymentDays, vatRate: billing.vatRate },
      hasBankDetails: hasBankDetails(billing),
    });
  } catch (err) {
    return fromError(err);
  }
}

/** PUT: replace them. Super Admins only. */
export async function PUT(req: NextRequest) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const parsed = BillingSettingsSchema.safeParse(
      await req.json().catch(() => null),
    );
    if (!parsed.success)
      return apiError(
        parsed.error.issues[0]?.message ?? "Check the bank details.",
        400,
      );
    const billing = await saveBilling(user.workspaceId, parsed.data);
    return apiOk({ billing, hasBankDetails: hasBankDetails(billing) });
  } catch (err) {
    return fromError(err);
  }
}
