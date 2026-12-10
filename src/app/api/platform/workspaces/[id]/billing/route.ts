import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { updatePlatformWorkspaceBilling } from "@/server/platform/workspaces";

/**
 * PATCH /api/platform/workspaces/[id]/billing { planId?, complimentary?, trialEndsAt?, expectedUpdatedAt? }
 * — a business's plan, complimentary or on a trial, and the trial's end. Refused for Gitwork.
 * Platform admins only; audited (CLAUDE.md §272).
 */
export const dynamic = "force-dynamic";

const schema = z
  .object({
    planId: z.string().max(64).nullable().optional(),
    complimentary: z.boolean().optional(),
    trialEndsAt: z.string().max(64).nullable().optional(),
    expectedUpdatedAt: z.string().max(64).optional(),
  })
  .strict();

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const body = schema.parse(await request.json());
    return apiOk({ workspace: await updatePlatformWorkspaceBilling(actor.id, id, body) });
  } catch (error) {
    return fromError(error);
  }
}
