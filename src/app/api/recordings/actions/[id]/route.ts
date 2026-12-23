import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { setRecordingActionDone } from "@/server/recordings";
import { osActionItemPatchSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** PATCH — tick off an action item from the caller's own recording (§449). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    const { done } = osActionItemPatchSchema.parse(await req.json());
    return apiOk({ item: await setRecordingActionDone(user, (await params).id, done) });
  } catch (e) {
    return fromError(e);
  }
}
