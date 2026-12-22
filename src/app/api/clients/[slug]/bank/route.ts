import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { revealClientBank } from "@/server/clients";
import { assertCan, canManageClients, canViewClientFinancials, requireAuthedUser } from "@/server/auth/effective-user";
import { assertClientAccessBySlug } from "@/server/client-assignments";
import { recordAuditEntry } from "@/server/audit-log";
import { requestWorkspaceId } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

/**
 * Reveal decrypted bank details for a client. Gated by middleware (NextAuth
 * session or workspace API key). Returns 404 when no bank record exists.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    // A named person, never the env-key caller (null), which used to decrypt and then 500 on
    // `user!` in the audit line. And money access as well as client management (§430): Staff
    // hold clients.manage, but bank details are financial, like Money and Portal costs.
    const user = await requireAuthedUser(request);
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
