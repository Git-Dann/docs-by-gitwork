/**
 * The Team section (§356): switch it on or off (the sidebar Add New / delete), and save who
 * reports to whom on its chart. The cards themselves draw the product team and placements the
 * wiki already carries, so these two are the section's only state.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { assertCan, canManageClients, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { setWikiTeamChart, setWikiTeamEnabled } from "@/server/wiki-support";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { assertClientWriter } from "@/server/client-write-access";

const KEY = z.string().regex(/^[uc]:[A-Za-z0-9_-]{1,64}$/);
/** A person, or "+person" for their second lead (§361). */
const CHART_KEY = z.string().regex(/^\+?[uc]:[A-Za-z0-9_-]{1,64}$/);
const bodySchema = z
  .object({
    enabled: z.boolean().optional(),
    /** child key → parent key, "" = top; "+child" → their second lead. Replaces the whole chart. */
    chart: z.record(CHART_KEY, z.union([KEY, z.literal("")])).optional(),
  })
  .refine((b) => b.enabled !== undefined || b.chart !== undefined, { message: "Nothing to change" })
  .refine((b) => !b.chart || Object.keys(b.chart).length <= 400, { message: "Too many people" });

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(req), canManageClients, "manage the team section");
    const { slug } = await params;
    await assertClientWriter(req, slug);
    const workspaceId = await workspaceIdForRequest(req);
    const client = await prisma.workspaceClient.findUnique({
      where: { workspaceId_slug: { workspaceId, slug } },
      select: { id: true },
    });
    if (!client) return apiError("Client not found", 404);
    const body = bodySchema.parse(await req.json());
    if (body.enabled !== undefined) await setWikiTeamEnabled(client.id, body.enabled);
    if (body.chart !== undefined) await setWikiTeamChart(client.id, body.chart);
    return apiOk(body);
  } catch (err) {
    return fromError(err);
  }
}
