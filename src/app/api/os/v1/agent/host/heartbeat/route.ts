import { apiOk } from "@/lib/api-response";
import { withAgentHost } from "@/server/os/http";
import { heartbeat } from "@/server/os/agent";

export const dynamic = "force-dynamic";

/** POST /api/os/v1/agent/host/heartbeat — the host declares its name and actions. */
export async function POST(request: Request) {
  return withAgentHost(request, async (host) => apiOk(await heartbeat(host, await request.json())));
}
