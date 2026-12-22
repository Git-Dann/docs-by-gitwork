import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { deleteClientRecord, getDerivedClientDetail, isLeadHiddenFrom, updateClientRecord } from "@/server/clients";
import { clientUpdateSchema } from "@/server/validators";
import {
  assertCan,
  canManageClients,
  canViewClientFinancials,
  getEffectiveUserOrNull,
} from "@/server/auth/effective-user";
import { blankClientFinancials, withoutClientFinancials } from "@/server/client-financial-fields";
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
    const workspaceId = await workspaceIdForRequest(request);
    // §430: leads are Super-Admin-only, as in the list, so a lead's slug opens nothing else.
    if (await isLeadHiddenFrom(viewer, workspaceId, slug)) {
      return apiError("Client not found", 404);
    }
    // The viewer cuts the client's documents list to the ones they may see (§279).
    const client = await getDerivedClientDetail(workspaceId, slug, viewer);

    if (!client) {
      return apiError("Client not found", 404);
    }

    // Restricted members (no seeAllClients) may only read clients they're assigned to —
    // without this the detail endpoint leaks any client by slug, bypassing the scoped list.
    await assertClientAccessBySlug(viewer, slug);

    // The retainer and lead value are money: Portal's list blanks them without
    // clients.viewFinancials, and so does this (null = trusted API-key caller).
    if (viewer && !canViewClientFinancials(viewer)) {
      return apiOk({ ...client, client: blankClientFinancials(client.client) });
    }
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
    const parsed = clientUpdateSchema.parse(await request.json());
    const seesMoney = !user || canViewClientFinancials(user);
    // The edit form sends every field back, blanked ones included: drop the money fields
    // from someone who can't see them, or saving the form would clear them.
    const body = seesMoney ? parsed : withoutClientFinancials(parsed);
    const client = await updateClientRecord(await requestWorkspaceId(user), slug, body);

    if (!client) {
      return apiError("Client not found", 404);
    }

    return apiOk({ client: seesMoney ? client : blankClientFinancials(client) });
  } catch (error) {
    return fromError(error);
  }
}
