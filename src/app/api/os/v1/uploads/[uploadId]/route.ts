import { apiOk } from "@/lib/api-response";
import { deleteOsRecording, renameOsMeeting } from "@/server/os/filing";
import { withOsActor } from "@/server/os/http";
import { osRecordingTitleSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ uploadId: string }> };

/** PATCH /api/os/v1/uploads/{uploadId} — rename the recording it became. */
export async function PATCH(request: Request, { params }: Params) {
  const { uploadId } = await params;
  return withOsActor(request, async (actor) => apiOk(await renameOsMeeting(actor, { uploadId }, osRecordingTitleSchema.parse(await request.json()).title)));
}

/** DELETE — the recording for good, finished uploading or not. Safe to ask twice. */
export async function DELETE(request: Request, { params }: Params) {
  const { uploadId } = await params;
  return withOsActor(request, async (actor) => apiOk(await deleteOsRecording(actor, { uploadId })));
}
