import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { getJob } from "@/server/os/ingest";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/jobs/{jobId} — queued | processing | completed | failed. */
export async function GET(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  return withOsActor(request, async (actor) => apiOk(await getJob(actor, jobId)));
}
