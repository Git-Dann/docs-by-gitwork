import { apiOk } from "@/lib/api-response";
import { deleteOsRecording } from "@/server/os/filing";
import { withOsActor } from "@/server/os/http";
import { getOsMeeting } from "@/server/os/meetings";
import { changeRecording } from "@/server/recordings";
import { osRecordingPatchSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ meetingId: string }> };

/** GET /api/os/v1/meetings/{id} — one recording in full. */
export async function GET(request: Request, { params }: Params) {
  const { meetingId } = await params;
  return withOsActor(request, async (actor) => apiOk(await getOsMeeting(actor, meetingId)));
}

/** PATCH — rename it, file it under a client, or both (§449). */
export async function PATCH(request: Request, { params }: Params) {
  const { meetingId } = await params;
  return withOsActor(request, async (actor) => apiOk(await changeRecording(actor, meetingId, osRecordingPatchSchema.parse(await request.json()))));
}

/** DELETE — the recording for good. Safe to ask twice. */
export async function DELETE(request: Request, { params }: Params) {
  const { meetingId } = await params;
  return withOsActor(request, async (actor) => apiOk(await deleteOsRecording(actor, { meetingId })));
}
