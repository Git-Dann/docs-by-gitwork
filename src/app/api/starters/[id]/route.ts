import { NextRequest } from "next/server";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { getStarter, updateStarter, deleteStarter } from "@/server/starters";
import { starterUpdateSchema } from "@/server/validators";
import { assertCan, getEffectiveUserOrNull, canUseStarters, canEditStarters } from "@/server/auth/effective-user";

export const dynamic = "force-dynamic";

// Starters is an admin-only tool (gated by the `starters` feature perm) — view == manage, so all
// verbs assert the same gate.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canUseStarters, "view starters");
    const { id } = await params;
    const starter = await getStarter(await workspaceIdForRequest(request), id);
    if (!starter) return apiError("Starter not found", 404);
    return apiOk({ starter });
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canEditStarters, "update starters");
    const { id } = await params;
    const body = await request.json();
    const data = starterUpdateSchema.parse(body);
    const starter = await updateStarter(
      await workspaceIdForRequest(request),
      id,
      {
        ...data,
        description: data.description === undefined ? undefined : data.description ?? null,
        content: data.content === undefined ? undefined : data.content ?? null,
      },
      user?.id ?? null,
    );
    if (!starter) return apiError("Starter not found", 404);
    return apiOk({ starter });
  } catch (error) {
    return fromError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canEditStarters, "delete starters");
    const { id } = await params;
    const ok = await deleteStarter(await workspaceIdForRequest(request), id);
    if (!ok) return apiError("Starter not found", 404);
    return apiOk({ ok: true });
  } catch (error) {
    return fromError(error);
  }
}
