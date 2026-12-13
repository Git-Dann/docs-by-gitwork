import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { saveDraft, tuningState } from "@/server/dispatch/tuning-config";

export const dynamic = "force-dynamic";

/** GET — the draft, what's live, how they differ, the publish history and the tests' state (§305). */
export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    return apiOk(await tuningState(user.workspaceId));
  } catch (err) {
    return fromError(err);
  }
}

/** PUT { config } — replace the draft. Nothing changes for live Dispatch until it's published. */
export async function PUT(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const body = z.object({ config: z.unknown() }).strict().parse(await req.json());
    await saveDraft(user.workspaceId, body.config);
    return apiOk(await tuningState(user.workspaceId));
  } catch (err) {
    return fromError(err);
  }
}
