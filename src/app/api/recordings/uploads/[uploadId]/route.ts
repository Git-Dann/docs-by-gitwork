import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { deleteOsRecording } from "@/server/os/filing";
import { asRecorder } from "@/server/recordings";

export const dynamic = "force-dynamic";

/** DELETE — the recording for good, finished uploading or not (§491). Safe to ask twice. */
export async function DELETE(req: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  try {
    const actor = asRecorder(await requireAuthedUser(req));
    return apiOk(await deleteOsRecording(actor, { uploadId: (await params).uploadId }));
  } catch (e) {
    return fromError(e);
  }
}
