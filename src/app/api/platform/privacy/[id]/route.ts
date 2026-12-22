/**
 * PATCH /api/platform/privacy/[id] { status?, resolution? } — move a privacy request along, or
 * write what was done (CLAUDE.md §425). Platform admins only; audit-logged.
 */

import { apiOk, fromError } from "@/lib/api-response";
import { privacyRequestUpdateSchema } from "@/lib/privacy-requests";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { updatePrivacyRequest } from "@/server/privacy/requests";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requirePlatformAdmin(request);
    const { id } = await params;
    const body = privacyRequestUpdateSchema.parse(await request.json());
    await updatePrivacyRequest(id, admin.id, body);
    return apiOk({ ok: true });
  } catch (error) {
    return fromError(error);
  }
}
