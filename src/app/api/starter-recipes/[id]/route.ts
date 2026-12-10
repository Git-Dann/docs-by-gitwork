import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { getRecipe, updateRecipe, deleteRecipe } from "@/server/starter-recipes";
import { starterRecipeUpdateSchema } from "@/server/validators";
import { assertCan, getEffectiveUserOrNull, canUseStarters, canEditStarters } from "@/server/auth/effective-user";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canUseStarters, "view starter recipes");
    const { id } = await params;
    const recipe = await getRecipe(await workspaceIdForRequest(request), id);
    if (!recipe) return apiError("Recipe not found", 404);
    return apiOk({ recipe });
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canEditStarters, "update starter recipes");
    const { id } = await params;
    const body = await request.json();
    const data = starterRecipeUpdateSchema.parse(body);
    const recipe = await updateRecipe(await workspaceIdForRequest(request), id, {
      ...data,
      description: data.description === undefined ? undefined : data.description ?? null,
    });
    if (!recipe) return apiError("Recipe not found", 404);
    return apiOk({ recipe });
  } catch (error) {
    return fromError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canEditStarters, "delete starter recipes");
    const { id } = await params;
    const ok = await deleteRecipe(await workspaceIdForRequest(request), id);
    if (!ok) return apiError("Recipe not found", 404);
    return apiOk({ ok: true });
  } catch (error) {
    return fromError(error);
  }
}
