import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { setOsActionItemDone } from "@/server/os/meetings";
import { osActionItemPatchSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** PATCH /api/os/v1/action-items/{id} — tick an action item off (or back on). */
export async function PATCH(request: Request, { params }: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await params;
  return withOsActor(request, async (actor) => apiOk(await setOsActionItemDone(actor, itemId, osActionItemPatchSchema.parse(await request.json()).done)));
}
