import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { osCalendar } from "@/server/os/today";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/calendar — the caller's own calendar from yesterday to a fortnight ahead. */
export async function GET(request: Request) {
  return withOsActor(request, async (actor) => apiOk(await osCalendar(actor)));
}
