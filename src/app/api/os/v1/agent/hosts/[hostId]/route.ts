import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { revokeHost } from "@/server/os/agent";

export const dynamic = "force-dynamic";

/** DELETE /api/os/v1/agent/hosts/{id} — revoke a machine's token. */
export async function DELETE(request: Request, { params }: { params: Promise<{ hostId: string }> }) {
  const { hostId } = await params;
  return withOsActor(request, async (actor) => apiOk(await revokeHost(actor, hostId)));
}
