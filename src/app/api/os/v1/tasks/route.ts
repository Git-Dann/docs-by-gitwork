import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { osTasks } from "@/server/os/tasks";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/tasks — the caller's own open tasks, soonest first, undated last. */
export async function GET(request: Request) {
  return withOsActor(request, async (actor) => apiOk(await osTasks(actor)));
}
