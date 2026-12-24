/**
 * Switch off one of a client's integrations (CLAUDE.md §193). Its cards stay, still linked, so
 * connecting again picks up where it left off. With ?remove=1 the connection goes altogether
 * (§445); its cards stay on the board, no longer linked. PATCH { sendChanges } switches two-way
 * sync on or off (§447), { statusNames } says where the tool's statuses go (§448),
 * { columns } which of its columns each field comes from (§481).
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { integrationFailure } from "@/server/integrations/failure";
import { requireIntegrationAdmin } from "@/server/integrations/access";
import { integrationSettingsSchema } from "@/server/validators";
import { disconnectConnection, removeConnection, setColumns, setPeople, setSendChanges, setStatusNames } from "@/server/integrations/connections";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ slug: string; id: string }> }) {
  try {
    const { slug, id } = await params;
    const { user, clientId } = await requireIntegrationAdmin(req, slug);
    const body = integrationSettingsSchema.parse(await req.json().catch(() => ({})));
    const where = { workspaceId: user.workspaceId, clientId, connectionId: id, actorId: user.id };
    if ("columns" in body) return apiOk({ connection: await setColumns({ ...where, columns: body.columns }) });
    if ("people" in body) return apiOk({ connection: await setPeople({ ...where, people: body.people }) });
    return apiOk({ connection: "statusNames" in body ? await setStatusNames({ ...where, statusNames: body.statusNames }) : await setSendChanges({ ...where, sendChanges: body.sendChanges }) });
  } catch (err) {
    return integrationFailure(err);
  }
}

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
