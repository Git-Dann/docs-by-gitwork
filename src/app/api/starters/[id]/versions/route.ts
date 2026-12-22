import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCan, getEffectiveUserOrNull, canUseStarters } from "@/server/auth/effective-user";
import { listStarterVersions } from "@/server/starter-versions";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canUseStarters, "view starter history");
    const { id } = await params;
    return apiOk({ versions: await listStarterVersions(await workspaceIdForRequest(request), id) });
  } catch (error) {
    return fromError(error);
  }
}
