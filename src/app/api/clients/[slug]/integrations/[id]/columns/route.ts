/** The client's own columns in Notion, Airtable, monday.com or a feed, read from it now, for matching to our fields (CLAUDE.md §481). Saved with PATCH on the connection. */
import { NextRequest } from "next/server";
import { apiOk } from "@/lib/api-response";
import { requireIntegrationAdmin } from "@/server/integrations/access";
import { listColumns } from "@/server/integrations/connections";
import { integrationFailure } from "@/server/integrations/failure";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  try {
    const { slug, id } = await params;
    const { user, clientId } = await requireIntegrationAdmin(req, slug);
    return apiOk(await listColumns({ workspaceId: user.workspaceId, clientId, connectionId: id }));
  } catch (err) {
    return integrationFailure(err);
  }
}
