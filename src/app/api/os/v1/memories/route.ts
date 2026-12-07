import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { addMemory, listMemories } from "@/server/os/assistant";
import { osMemorySchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/memories — what the assistant remembers for the caller. */
export async function GET(request: Request) {
  return withOsActor(request, async (actor) => apiOk({ memories: await listMemories(actor) }));
}

/** POST /api/os/v1/memories — add one by hand. */
export async function POST(request: Request) {
  return withOsActor(request, async (actor) => apiOk(await addMemory(actor, osMemorySchema.parse(await request.json()).text), { status: 201 }));
}
