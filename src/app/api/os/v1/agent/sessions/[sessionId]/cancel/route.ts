import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { cancelSession } from "@/server/os/agent";

export const dynamic = "force-dynamic";

/** POST /api/os/v1/agent/sessions/{id}/cancel */
export async function POST(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  return withOsActor(request, async (actor) => apiOk(await cancelSession(actor, sessionId)));
}
