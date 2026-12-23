import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { osToday } from "@/server/os/today";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/today — the caller's meetings, tasks and action items, for the phone's home screen. */
export async function GET(request: Request) {
  return withOsActor(request, async (actor) => apiOk(await osToday(actor)));
}
