import { fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { osRecordingAudio } from "@/server/os/audio";
import { asRecorder } from "@/server/recordings";

export const dynamic = "force-dynamic";

/** GET — your own recording's sound as one WAV (§465). Takes a Range, so the page can skip about in it. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    return await osRecordingAudio(asRecorder(user), (await params).id, req.headers.get("range"));
  } catch (e) {
    return fromError(e);
  }
}
