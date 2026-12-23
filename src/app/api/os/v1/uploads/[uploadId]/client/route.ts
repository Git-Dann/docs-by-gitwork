import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { fileOsUpload } from "@/server/os/filing";
import { osFileUnderClientSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** PUT /api/os/v1/uploads/{uploadId}/client — file it under a client, or take it back with null. */
export async function PUT(request: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  const { uploadId } = await params;
  return withOsActor(request, async (actor) => apiOk(await fileOsUpload(actor, uploadId, osFileUnderClientSchema.parse(await request.json()).clientId)));
}
