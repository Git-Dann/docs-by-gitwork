import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { briefing } from "@/server/os/assistant";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** GET /api/os/v1/briefing — today's briefing (read-only lookups). The phone asks once a morning, opt-in. */
export async function GET(request: Request) {
  return withOsActor(request, async (actor) => apiOk(await briefing(actor)));
}
