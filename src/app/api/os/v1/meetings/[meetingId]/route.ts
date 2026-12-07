import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { getOsMeeting } from "@/server/os/meetings";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/meetings/{id} — one recording in full. */
export async function GET(request: Request, { params }: { params: Promise<{ meetingId: string }> }) {
  const { meetingId } = await params;
  return withOsActor(request, async (actor) => apiOk(await getOsMeeting(actor, meetingId)));
}
