/**
 * A client's integrations (CLAUDE.md §193, §445). GET lists them and what can be added. POST makes
 * (or refreshes) the client's connect link for a tool or an automation's address (§448), or sets
 * up the AI collector. Admin+ with
 * access to the client.
 */
import { NextRequest } from "next/server";
import { integrationCreateSchema } from "@/server/validators";
import { apiOk, fromError } from "@/lib/api-response";
import { requireIntegrationAdmin } from "@/server/integrations/access";
import { createCollector, createConnectLink, createPushAddress, listIntegrations } from "@/server/integrations/connections";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const { user, clientId } = await requireIntegrationAdmin(req, slug);
    return apiOk(await listIntegrations(user.workspaceId, clientId));
  } catch (err) {
    return fromError(err);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const { user, clientId } = await requireIntegrationAdmin(req, slug);
    const body = integrationCreateSchema.parse(await req.json().catch(() => ({})));
    const who = { workspaceId: user.workspaceId, clientId, actorId: user.id };
    if (body.provider === "AI") return apiOk({ connection: await createCollector({ ...who, ...body }), connectUrl: null }, { status: 201 });
    if (body.provider === "PUSH") return apiOk(await createPushAddress({ ...who, name: body.name, connectionId: body.connectionId }), { status: 201 });
    return apiOk(await createConnectLink({ ...who, provider: body.provider, connectionId: body.connectionId }), { status: 201 });
  } catch (err) {
    return fromError(err);
  }
}
