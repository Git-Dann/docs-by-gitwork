// One saved Studio Canvas template (§292): PATCH { name } renames, DELETE removes.

import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { deleteStudioTemplate, renameStudioTemplate } from "@/server/studio-templates";

export const dynamic = "force-dynamic";

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(request);
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    return apiOk({ template: await renameStudioTemplate(user, id, body?.name) });
  } catch (e) {
    return fromError(e);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(request);
    const { id } = await params;
    await deleteStudioTemplate(user, id);
    return apiOk({ ok: true });
  } catch (e) {
    return fromError(e);
  }
}
