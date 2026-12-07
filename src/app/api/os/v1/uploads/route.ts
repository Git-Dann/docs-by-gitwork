import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { createOrResumeUpload } from "@/server/os/ingest";
import { osCreateUploadSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** POST /api/os/v1/uploads — create, or resume by idempotencyKey. docs/foundry-os.md */
export async function POST(request: Request) {
  return withOsActor(request, async (actor) => {
    const input = osCreateUploadSchema.parse(await request.json());
    const { created, session } = await createOrResumeUpload(actor, input);
    return apiOk(session, { status: created ? 201 : 200 });
  });
}
