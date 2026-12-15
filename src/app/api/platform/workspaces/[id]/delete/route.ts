/**
 * GET  /api/platform/workspaces/[id]/delete — what deleting this business would remove, and
 *      whether it may be deleted now (never Gitwork, never Demo Co, only after a recent export).
 * POST /api/platform/workspaces/[id]/delete { confirmSlug } — delete it. The most dangerous
 *      action in Foundry: the business's slug must be typed, the audit entry is written to
 *      Gitwork's own log first, and the rows go in one transaction (§369). Platform admins only.
 */

import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { deletePlatformWorkspace, deletePreflight } from "@/server/platform/workspace-data";

export const dynamic = "force-dynamic";
export const maxDuration = 900;

const deleteSchema = z.object({ confirmSlug: z.string().trim().min(1).max(80) }).strict();

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePlatformAdmin(request);
    const { id } = await params;
    return apiOk({ preflight: await deletePreflight(id) });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const { confirmSlug } = deleteSchema.parse(await request.json());
    return apiOk(await deletePlatformWorkspace(actor.id, id, confirmSlug));
  } catch (error) {
    return fromError(error);
  }
}
