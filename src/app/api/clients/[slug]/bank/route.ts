import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { revealClientBank } from "@/server/clients";
import {
  assertCan,
  canManageClients,
  canViewClientFinancials,
  getEffectiveUserOrNull,
  UnauthorizedError,
} from "@/server/auth/effective-user";
import { assertClientAccessBySlug } from "@/server/client-assignments";
import { recordAuditEntry } from "@/server/audit-log";
import { requestWorkspaceId } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

/**
 * Reveal decrypted bank details for a client. Returns 404 when no bank record exists.
 *
 * Needs a signed-in person (the reveal is audit-logged against who looked), `clients.manage`,
 * access to this client, and `canViewClientFinancials`: the page only shows the Bank details
 * button to financial viewers, and the route asks the same (§430).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    const user = await getEffectiveUserOrNull(request);
    // An API key with no person behind it used to get as far as decrypting the account and then
    // fail on the audit entry with a 500; it is refused up front now.
    if (!user) throw new UnauthorizedError("Sign in to reveal bank details.");
    assertCan(user, canManageClients, "reveal bank details");
    assertCan(user, canViewClientFinancials, "reveal bank details");
    await assertClientAccessBySlug(user, slug);
    const bank = await revealClientBank(await requestWorkspaceId(user), slug);
    if (!bank) return apiError("No bank details on file", 404);
    // Audit the decryption of sensitive bank data (append-only, never blocks the read).
    void recordAuditEntry({
      workspaceId: user.workspaceId,
      actorId: user.id,
      action: "client.bank.revealed",
      target: slug,
    });
    return apiOk({ bank });
  } catch (error) {
    return fromError(error);
  }
}
