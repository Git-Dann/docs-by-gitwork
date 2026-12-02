/**
 * A client's integrations (CLAUDE.md §193). GET lists them; POST { provider: "JIRA" } makes (or
 * refreshes) the client's connect link. Admin+ with access to the client.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requireIntegrationAdmin } from "@/server/integrations/access";
import { IntegrationError, createJiraConnectLink, listClientConnections } from "@/server/integrations/connections";
import { jiraOAuthConfigured } from "@/server/integrations/jira/oauth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const { user, clientId } = await requireIntegrationAdmin(req, slug);
    return apiOk({ connections: await listClientConnections(user.workspaceId, clientId), jiraConfigured: jiraOAuthConfigured() });
  } catch (err) {
    return fromError(err);
  }
}

const createSchema = z.object({ provider: z.literal("JIRA") });

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const { user, clientId } = await requireIntegrationAdmin(req, slug);
    createSchema.parse(await req.json().catch(() => ({})));
    return apiOk(await createJiraConnectLink({ workspaceId: user.workspaceId, clientId, actorId: user.id }), { status: 201 });
  } catch (err) {
    if (err instanceof IntegrationError) return apiError(err.message, err.status);
    return fromError(err);
  }
}
