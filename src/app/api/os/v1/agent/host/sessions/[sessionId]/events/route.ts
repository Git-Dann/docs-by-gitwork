import { apiOk } from "@/lib/api-response";
import { withAgentHost } from "@/server/os/http";
import { hostEvent } from "@/server/os/agent";

export const dynamic = "force-dynamic";

/** POST /api/os/v1/agent/host/sessions/{id}/events — APPROVAL_REQUEST, PROGRESS, COMPLETED or FAILED. */
export async function POST(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  return withAgentHost(request, async (host) => {
    const { status, body } = await hostEvent(host, sessionId, await request.json());
    return apiOk(body, { status });
  });
}
