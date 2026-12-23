/**
 * Switch off one of a client's integrations (CLAUDE.md §193). Its cards stay, still linked, so
 * connecting again picks up where it left off. With ?remove=1 the connection goes altogether
 * (§445); its cards stay on the board, no longer linked.
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { requireIntegrationAdmin } from "@/server/integrations/access";
import { disconnectConnection, removeConnection } from "@/server/integrations/connections";

export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  try {
    const { slug, id } = await params;
    const { user, clientId } = await requireIntegrationAdmin(req, slug);
    const input = { workspaceId: user.workspaceId, clientId, connectionId: id, actorId: user.id };
    if (new URL(req.url).searchParams.get("remove") === "1") await removeConnection(input);
    else await disconnectConnection(input);
    return apiOk({ ok: true });
  } catch (err) {
    return fromError(err);
  }
}
