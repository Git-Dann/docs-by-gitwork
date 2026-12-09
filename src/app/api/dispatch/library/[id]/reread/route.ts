import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { rereadLibraryFile } from "@/server/dispatch/library";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** POST /api/dispatch/library/[id]/reread — read the uploaded file again (after adding a key, say). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const { id } = await params;
    const file = await rereadLibraryFile(user.workspaceId, id);
    if (!file) return apiError("That file isn't in the library.", 404);
    return apiOk({ file });
  } catch (err) {
    return fromError(err);
  }
}
