/** Internal: toggle which optional Launchpad modules a client's kit asks for. */

import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { applyLaunchpadPrefill, setLaunchpadModules } from "@/server/launchpad";
import { launchpadModulesSchema } from "@/server/validators";
import { assertCan, canManageClients, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { assertClientWriter } from "@/server/client-write-access";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(req), canManageClients, "manage the Launchpad");
    const { slug } = await params;
    await assertClientWriter(req, slug);
    const workspaceId = await workspaceIdForRequest(req);
    const client = await prisma.workspaceClient.findUnique({
      where: { workspaceId_slug: { workspaceId, slug } },
      select: { id: true },
    });
    if (!client) return apiError("Client not found", 404);

    const { enabledModules } = launchpadModulesSchema.parse(await req.json());
    const updated = await setLaunchpadModules(client.id, enabledModules);
    if (!updated) return apiError("No Launchpad assigned for this client", 409);

    // A newly-enabled module brings fields we may already have answers for.
    const launchpad = (await applyLaunchpadPrefill(client.id)) ?? updated;
    return apiOk({ launchpad });
  } catch (err) {
    return fromError(err);
  }
}
