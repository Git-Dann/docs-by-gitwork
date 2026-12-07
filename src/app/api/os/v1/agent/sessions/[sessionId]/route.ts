import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { getSession } from "@/server/os/agent";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/agent/sessions/{id} — state, events, pending approval, result. */
export async function GET(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  return withOsActor(request, async (actor) => apiOk(await getSession(actor, sessionId)));
}
