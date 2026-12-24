import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { submitPhoneTranscript } from "@/server/os/worker";
import { asRecorder } from "@/server/recordings";
import { osTranscriptSchema } from "@/server/validators";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** POST — the transcript the phone made itself, then its summary (§491). 409 once there is one. */
export async function POST(req: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  try {
    const actor = asRecorder(await requireAuthedUser(req));
    return apiOk(await submitPhoneTranscript(actor, (await params).uploadId, osTranscriptSchema.parse(await req.json())));
  } catch (e) {
    return fromError(e);
  }
}
