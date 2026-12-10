/**
 * The caller for /api/billing/** (CLAUDE.md §272). The iOS app never gets billing: App Store
 * guideline 3.1.1 forbids prices and links to buy, so a mobile-token caller gets a plain refusal
 * with nothing in it to follow (docs/setup/app-store.md §4).
 */

import { ForbiddenError, requireAuthedUser, type EffectiveUser } from "@/server/auth/effective-user";
import { getRequestUser } from "@/server/auth/request-user";

export const APP_BILLING_REFUSAL = "This isn't available in the app.";

export async function requireWebBillingUser(req: Request): Promise<EffectiveUser> {
  if (getRequestUser(req)) throw new ForbiddenError(APP_BILLING_REFUSAL);
  return requireAuthedUser(req);
}
