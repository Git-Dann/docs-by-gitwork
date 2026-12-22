import { apiOk } from "@/lib/api-response";
import { withOsWorker } from "@/server/os/http";
import { claimTokenOf, submitTranscript } from "@/server/os/worker";
import { osTranscriptSchema } from "@/server/validators";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** POST /api/os/v1/worker/uploads/{id}/transcript — timed text + speaker turns; Foundry merges and analyses. */
export async function POST(request: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  const { uploadId } = await params;
  return withOsWorker(request, async () => apiOk(await submitTranscript(uploadId, osTranscriptSchema.parse(await request.json()), claimTokenOf(request))));
}
