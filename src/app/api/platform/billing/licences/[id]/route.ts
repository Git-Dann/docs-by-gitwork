import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { archiveLicence } from "@/server/billing/licences";

/**
 * PATCH /api/platform/billing/licences/[id] { archived: true } — nobody can redeem the code from
 * now on (CLAUDE.md §422). Businesses already licensed by it keep their licence. Platform admins
 * only; audited `platform.licence.archived`.
 */
export const dynamic = "force-dynamic";

const schema = z.object({ archived: z.literal(true) }).strict();

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    schema.parse(await request.json());
    await archiveLicence(actor.id, id);
    return apiOk({ archived: true, id });
  } catch (error) {
    return fromError(error);
  }
}
