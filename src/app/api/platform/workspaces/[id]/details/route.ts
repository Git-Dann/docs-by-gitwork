/**
 * PATCH /api/platform/workspaces/[id]/details { name?, slug?, billingSeats?, customHostname?,
 * expectedUpdatedAt? } — change a business's details from its page in Platform (CLAUDE.md §420).
 * Never Gitwork's own workspace. A stale draft is refused (409). Platform admins only; audited as
 * `platform.workspace.updated`.
 */

import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { updateBusinessDetails } from "@/server/platform/business";

export const dynamic = "force-dynamic";

const schema = z
  .object({
    name: z.string().max(200).optional(),
    slug: z.string().max(80).optional(),
    billingSeats: z.number().int().nullable().optional(),
    customHostname: z.string().max(253).nullable().optional(),
    expectedUpdatedAt: z.string().max(40).optional(),
  })
  .strict();

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const body = schema.parse(await request.json());
    return apiOk({ workspace: await updateBusinessDetails(actor.id, id, body) });
  } catch (error) {
    return fromError(error);
  }
}
