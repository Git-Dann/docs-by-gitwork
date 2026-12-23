import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { submitPhoneTranscript } from "@/server/os/worker";
import { osTranscriptSchema } from "@/server/validators";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** POST /api/os/v1/uploads/{uploadId}/transcript — a transcript the phone made itself. 409 once there is one. */
export async function POST(request: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  const { uploadId } = await params;
  return withOsActor(request, async (actor) => apiOk(await submitPhoneTranscript(actor, uploadId, osTranscriptSchema.parse(await request.json()))));
}
