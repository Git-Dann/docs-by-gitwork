import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { recordAuditEntry } from "@/server/audit-log";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { publishDraft, tuningState } from "@/server/dispatch/tuning-config";

export const dynamic = "force-dynamic";

/** POST { note? } — make the draft live as the next version (§305). */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const { note } = z.object({ note: z.string().max(300).nullable().optional() }).strict().parse(await req.json().catch(() => ({})));
    const { version } = await publishDraft(user, note ?? null);
    await recordAuditEntry({ workspaceId: user.workspaceId, actorId: user.id, action: "dispatch.tuning_publish", target: `v${version}`, after: { version, note: note ?? null } });
    return apiOk(await tuningState(user.workspaceId));
  } catch (err) {
    return fromError(err);
  }
}
