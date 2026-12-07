import { apiError, apiOk } from "@/lib/api-response";
import { withAgentHost } from "@/server/os/http";
import { nextSession } from "@/server/os/agent";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/agent/host/next/{hostId} — claim the oldest queued session (200) or 204. */
export async function GET(request: Request, { params }: { params: Promise<{ hostId: string }> }) {
  const { hostId } = await params;
  return withAgentHost(request, async (host) => {
    if (hostId !== host.hostId) return apiError("That is not this host.", 403);
    const s = await nextSession(host);
    return s ? apiOk(s) : new Response(null, { status: 204 });
  });
}
