import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { askRecording } from "@/server/recordings-ask";
import { recordingAskSchema } from "@/server/validators";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** POST — ask Dispatch about one of the caller's own recordings (§491). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    return apiOk({ answer: await askRecording(user, (await params).id, recordingAskSchema.parse(await req.json()).messages) });
  } catch (e) {
    return fromError(e);
  }
}
