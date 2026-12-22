// Provenance — who may READ the register (§430). Issuing and revoking are the separate,
// high-risk `provenance.issue` (canIssueCountermark).

import type { EffectiveUser } from "@/server/auth/effective-user";
import { hasModuleAccess } from "@/server/auth/module-gate";
import { isAtLeast } from "@/types/auth";

/**
 * The same rule the /app/provenance page is gated on by the middleware: Admins and Super
 * Admins always, everyone else only with the `provenance` permission. §430: the read routes
 * used to need only a signed-in user, so any member could list every mark the page hid.
 */
export function canViewProvenance(user: EffectiveUser): boolean {
  if (isAtLeast(user.role, "ADMIN")) return true;
  return hasModuleAccess("/app/provenance", user.permissions, user.role);
}
