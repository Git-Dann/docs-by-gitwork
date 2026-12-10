import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { deleteClientRecord, getDerivedClientDetail, updateClientRecord } from "@/server/clients";
import { clientUpdateSchema } from "@/server/validators";
import { assertCan, canManageClients, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { assertClientAccessBySlug } from "@/server/client-assignments";
import { requestWorkspaceId, workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { slug } = await context.params;
    const viewer = await getEffectiveUserOrNull(request);
    // The viewer cuts the client's documents list to the ones they may see (§277).
    const client = await getDerivedClientDetail(await workspaceIdForRequest(request), slug, viewer);

    if (!client) {
      return apiError("Client not found", 404);
    }

    // Restricted members (no seeAllClients) may only read clients they're assigned to —
    // without this the detail endpoint leaks any client by slug, bypassing the scoped list.
    await assertClientAccessBySlug(viewer, slug);

    return apiOk(client);
  } catch (error) {
    return fromError(error);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManageClients, "delete clients");
    const { slug } = await context.params;
    await assertClientAccessBySlug(user, slug);
    const deleted = await deleteClientRecord(await requestWorkspaceId(user), slug);

    if (!deleted) {
      return apiError("Client not found", 404);
    }

    return apiOk({ deleted: true });
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManageClients, "edit clients");
    const { slug } = await context.params;
    await assertClientAccessBySlug(user, slug);
    const body = clientUpdateSchema.parse(await request.json());
    const client = await updateClientRecord(await requestWorkspaceId(user), slug, body);

    if (!client) {
      return apiError("Client not found", 404);
    }

    return apiOk({ client });
  } catch (error) {
    return fromError(error);
  }
}
