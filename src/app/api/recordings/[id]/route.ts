import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { asRecorder, changeRecording, deleteRecording, loadRecording } from "@/server/recordings";
import { osRecordingPatchSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET — one of the caller's own recordings, in full (§449). Anyone else's is a 404. */
export async function GET(req: Request, { params }: Params) {
  try {
    const user = await requireAuthedUser(req);
    return apiOk({ recording: await loadRecording(user, (await params).id) });
  } catch (e) {
    return fromError(e);
  }
}

/** PATCH — rename it, file it under a client the caller can open, or take it back with `clientId: null`. */
export async function PATCH(req: Request, { params }: Params) {
  try {
    const user = await requireAuthedUser(req);
    const change = osRecordingPatchSchema.parse(await req.json());
    return apiOk(await changeRecording(asRecorder(user), (await params).id, change));
  } catch (e) {
    return fromError(e);
  }
}

/** DELETE — the recording for good: audio, transcript and notes. */
export async function DELETE(req: Request, { params }: Params) {
  try {
    const user = await requireAuthedUser(req);
    return apiOk(await deleteRecording(user, (await params).id));
  } catch (e) {
    return fromError(e);
  }
}
