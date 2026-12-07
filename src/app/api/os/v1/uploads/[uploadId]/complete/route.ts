import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { completeUpload } from "@/server/os/ingest";

export const dynamic = "force-dynamic";

/** POST /api/os/v1/uploads/{uploadId}/complete — every segment held → the meeting. Idempotent. */
export async function POST(request: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  const { uploadId } = await params;
  return withOsActor(request, async (actor) => apiOk(await completeUpload(actor, uploadId), { status: 202 }));
}
