import { apiOk } from "@/lib/api-response";
import { withOsWorker } from "@/server/os/http";
import { claimTokenOf, failUpload } from "@/server/os/worker";
import { osWorkerFailSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** POST /api/os/v1/worker/uploads/{id}/fail — back to the queue, or FAILED after the last attempt. */
export async function POST(request: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  const { uploadId } = await params;
  return withOsWorker(request, async () => apiOk(await failUpload(uploadId, osWorkerFailSchema.parse(await request.json()).error, claimTokenOf(request))));
}
