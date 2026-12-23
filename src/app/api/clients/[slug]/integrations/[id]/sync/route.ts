/** "Sync now" for one of a client's integrations (CLAUDE.md §193). Also tries again anything the
 *  tool wouldn't take last time (§447). */
import { NextRequest } from "next/server";
import { apiError, apiOk } from "@/lib/api-response";
import { integrationFailure } from "@/server/integrations/failure";
import { prisma } from "@/lib/prisma";
import { requireIntegrationAdmin } from "@/server/integrations/access";
import { runConnectionSync } from "@/server/integrations/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  try {
    const { slug, id } = await params;
    const { user, clientId } = await requireIntegrationAdmin(req, slug);
    const owned = await prisma.integrationConnection.findFirst({ where: { id, workspaceId: user.workspaceId, clientId }, select: { id: true } });
    if (!owned) return apiError("Connection not found.", 404);
    const outcome = await runConnectionSync(id, { retry: true });
    if (outcome.status === "busy") return apiError("A sync for this connection is already running.", 409);
    if (outcome.status === "skipped") return apiError(`Nothing to sync: ${outcome.reason}.`, 409);
    return apiOk(outcome);
  } catch (err) {
    return integrationFailure(err);
  }
}
