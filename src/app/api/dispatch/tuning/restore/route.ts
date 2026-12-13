import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { recordAuditEntry } from "@/server/audit-log";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { restoreVersion, tuningState } from "@/server/dispatch/tuning-config";

export const dynamic = "force-dynamic";

/** POST { version } — copy a published version into the draft. It's live again only once published. */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const { version } = z.object({ version: z.number().int().min(1) }).strict().parse(await req.json());
    const restored = await restoreVersion(user.workspaceId, version);
    if (!restored) return apiError("That version doesn't exist.", 404);
    await recordAuditEntry({ workspaceId: user.workspaceId, actorId: user.id, action: "dispatch.tuning_restore", target: `v${version}` });
    return apiOk(await tuningState(user.workspaceId));
  } catch (err) {
    return fromError(err);
  }
}
