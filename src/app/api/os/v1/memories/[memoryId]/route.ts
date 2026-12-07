import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { deleteMemory } from "@/server/os/assistant";

export const dynamic = "force-dynamic";

/** DELETE /api/os/v1/memories/{id} — forget one. */
export async function DELETE(request: Request, { params }: { params: Promise<{ memoryId: string }> }) {
  const { memoryId } = await params;
  return withOsActor(request, async (actor) => apiOk(await deleteMemory(actor, memoryId)));
}
