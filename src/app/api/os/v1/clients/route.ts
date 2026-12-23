import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { filingClients } from "@/server/os/filing";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/clients — the clients this person can file a recording under. */
export async function GET(request: Request) {
  return withOsActor(request, async (actor) => apiOk({ clients: await filingClients(actor.user) }));
}
