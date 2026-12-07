import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { listOsMeetings } from "@/server/os/meetings";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/meetings — the caller's own recordings, newest first. */
export async function GET(request: Request) {
  return withOsActor(request, async (actor) => apiOk({ meetings: await listOsMeetings(actor) }));
}
