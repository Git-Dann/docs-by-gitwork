import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { createSession } from "@/server/os/agent";
import { osAgentSessionSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** POST /api/os/v1/agent/sessions — ask a host to run one of its actions. Idempotent on the key. */
export async function POST(request: Request) {
  return withOsActor(request, async (actor) => {
    const { created, session } = await createSession(actor, osAgentSessionSchema.parse(await request.json()));
    return apiOk(session, { status: created ? 201 : 200 });
  });
}
