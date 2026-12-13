import { apiOk, fromError } from "@/lib/api-response";
import { recordAuditEntry } from "@/server/audit-log";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { discardDraft, tuningState } from "@/server/dispatch/tuning-config";

export const dynamic = "force-dynamic";

/** POST — throw the draft away, back to what's live (§311). The UI offers Undo by PUTting the old draft back. */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    await discardDraft(user.workspaceId);
    await recordAuditEntry({ workspaceId: user.workspaceId, actorId: user.id, action: "dispatch.tuning_discard", target: "draft" });
    return apiOk(await tuningState(user.workspaceId));
  } catch (err) {
    return fromError(err);
  }
}
