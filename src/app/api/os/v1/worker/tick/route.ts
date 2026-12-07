import { apiOk } from "@/lib/api-response";
import { withOsWorker } from "@/server/os/http";
import { retryOsAnalyses } from "@/server/os/worker";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** POST /api/os/v1/worker/tick — idle worker: retry failed analyses (backed off). */
export async function POST(request: Request) {
  return withOsWorker(request, async () => apiOk(await retryOsAnalyses()));
}
