import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { resolvePending } from "@/server/os/assistant";
import { osApproveSchema } from "@/server/validators";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** POST /api/os/v1/assistant/actions/{id} — approve or decline a pending change; the assistant carries on. */
export async function POST(request: Request, { params }: { params: Promise<{ actionId: string }> }) {
  const { actionId } = await params;
  return withOsActor(request, async (actor) => apiOk(await resolvePending(actor, actionId, osApproveSchema.parse(await request.json()).approve)));
}
