/** Disconnect one of a client's integrations (CLAUDE.md §193). Links to tasks are kept. */
import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requireIntegrationAdmin } from "@/server/integrations/access";
import { IntegrationError, disconnectConnection } from "@/server/integrations/connections";

export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  try {
    const { slug, id } = await params;
    const { user, clientId } = await requireIntegrationAdmin(req, slug);
    await disconnectConnection({ workspaceId: user.workspaceId, clientId, connectionId: id, actorId: user.id });
    return apiOk({ ok: true });
  } catch (err) {
    if (err instanceof IntegrationError) return apiError(err.message, err.status);
    return fromError(err);
  }
}
