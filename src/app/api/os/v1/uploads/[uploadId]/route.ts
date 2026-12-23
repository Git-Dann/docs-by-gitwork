import { apiOk } from "@/lib/api-response";
import { deleteOsRecording, renameOsMeeting } from "@/server/os/filing";
import { withOsActor } from "@/server/os/http";
import { nameOsSpeakers } from "@/server/os/speakers";
import { osUploadPatchSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ uploadId: string }> };

/** PATCH /api/os/v1/uploads/{uploadId} — rename the recording it became, or name its speakers (§453). */
export async function PATCH(request: Request, { params }: Params) {
  const { uploadId } = await params;
  return withOsActor(request, async (actor) => {
    const { title, speakers } = osUploadPatchSchema.parse(await request.json());
    return apiOk({
      ...(title === undefined ? {} : await renameOsMeeting(actor, { uploadId }, title)),
      ...(speakers === undefined ? {} : await nameOsSpeakers(actor, { uploadId }, speakers)),
    });
  });
}

/** DELETE — the recording for good, finished uploading or not. Safe to ask twice. */
export async function DELETE(request: Request, { params }: Params) {
  const { uploadId } = await params;
  return withOsActor(request, async (actor) => apiOk(await deleteOsRecording(actor, { uploadId })));
}
