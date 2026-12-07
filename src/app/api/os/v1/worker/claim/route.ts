import { apiOk } from "@/lib/api-response";
import { withOsWorker } from "@/server/os/http";
import { claimNext } from "@/server/os/worker";

export const dynamic = "force-dynamic";

/** POST /api/os/v1/worker/claim — the next upload to transcribe, or { claim: null }. */
export async function POST(request: Request) {
  return withOsWorker(request, async () => apiOk({ claim: await claimNext() }));
}
