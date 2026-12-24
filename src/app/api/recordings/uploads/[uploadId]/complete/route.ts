import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { asRecorder, finishUpload } from "@/server/recordings";

export const dynamic = "force-dynamic";

/** POST — every piece is held, so it becomes a recording (§491). 409 lists what's missing. Idempotent. */
export async function POST(req: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  try {
    const actor = asRecorder(await requireAuthedUser(req));
    return apiOk(await finishUpload(actor, (await params).uploadId), { status: 202 });
  } catch (e) {
    return fromError(e);
  }
}
