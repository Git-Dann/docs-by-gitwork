import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { chat } from "@/server/os/assistant";
import { osChatSchema } from "@/server/validators";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** POST /api/os/v1/assistant — one assistant turn. Writes come back as a pendingAction to approve. */
export async function POST(request: Request) {
  return withOsActor(request, async (actor) => apiOk(await chat(actor, osChatSchema.parse(await request.json()).messages)));
}
