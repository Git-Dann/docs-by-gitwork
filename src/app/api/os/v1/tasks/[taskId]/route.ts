import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { setOsTaskStatus } from "@/server/os/tasks";
import { osTaskPatchSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** PATCH /api/os/v1/tasks/{id} — move one of the caller's own tasks to another status. */
export async function PATCH(request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params;
  return withOsActor(request, async (actor) => apiOk(await setOsTaskStatus(actor, taskId, osTaskPatchSchema.parse(await request.json()).status)));
}
