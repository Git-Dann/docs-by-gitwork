import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { createOrResumeUpload } from "@/server/os/ingest";
import { asRecorder } from "@/server/recordings";
import { osCreateUploadSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** POST — start sending a recording made in the Foundry app, or carry on by idempotencyKey (§491). */
export async function POST(req: Request) {
  try {
    const actor = asRecorder(await requireAuthedUser(req));
    const { created, session } = await createOrResumeUpload(actor, osCreateUploadSchema.parse(await req.json()));
    return apiOk({ uploadId: session.uploadId, receivedSegments: session.receivedSegments }, { status: created ? 201 : 200 });
  } catch (e) {
    return fromError(e);
  }
}
