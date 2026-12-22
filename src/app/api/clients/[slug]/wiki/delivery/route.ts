/**
 * Enable/disable the Delivery section (the sidebar Add New / delete). Nothing else:
 * the page derives everything from the timeline and blockers the wiki already carries,
 * so there is nothing here to write.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { assertCan, canManageClients, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { setWikiDeliveryEnabled } from "@/server/wiki-support";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { assertClientWriter } from "@/server/client-write-access";

const bodySchema = z.object({ enabled: z.boolean() });

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(req), canManageClients, "manage the delivery section");
    const { slug } = await params;
    await assertClientWriter(req, slug);
    const workspaceId = await workspaceIdForRequest(req);
    const client = await prisma.workspaceClient.findUnique({
      where: { workspaceId_slug: { workspaceId, slug } },
      select: { id: true },
    });
    if (!client) return apiError("Client not found", 404);
    const { enabled } = bodySchema.parse(await req.json());
    await setWikiDeliveryEnabled(client.id, enabled);
    return apiOk({ enabled });
  } catch (err) {
    return fromError(err);
  }
}
