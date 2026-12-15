import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { setWorkspaceSuspension } from "@/server/platform/suspension";
import { SUSPENSION_REASON_MAX } from "@/lib/workspace-gate";

/**
 * PUT /api/platform/workspaces/[id]/suspension { suspend, reason?, confirmDemo? } — suspend a
 * business, or lift its suspension. Refused for Gitwork; Demo Co needs confirmDemo. Platform
 * admins only; audited (CLAUDE.md §368).
 */
export const dynamic = "force-dynamic";

const schema = z
  .object({
    suspend: z.boolean(),
    reason: z.string().max(SUSPENSION_REASON_MAX * 2).optional(),
    confirmDemo: z.boolean().optional(),
  })
  .strict();

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const body = schema.parse(await request.json());
    return apiOk({ workspace: await setWorkspaceSuspension(actor.id, id, body) });
  } catch (error) {
    return fromError(error);
  }
}
