import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { recordAuditEntry } from "@/server/audit-log";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { getLibraryRow, libraryPreview, updateLibraryFile } from "@/server/dispatch/library";

export const dynamic = "force-dynamic";

/** GET /api/dispatch/library/[id] — the file's row and the start of what Dispatch reads from it. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const { id } = await params;
    const [file, preview] = await Promise.all([getLibraryRow(user.workspaceId, id), libraryPreview(user.workspaceId, id)]);
    if (!file || !preview) return apiError("That file isn't in the library.", 404);
    return apiOk({ file, preview });
  } catch (err) {
    return fromError(err);
  }
}

const patchSchema = z
  .object({ title: z.string().trim().min(1).max(200).optional(), audience: z.enum(["admins", "everyone"]).optional() })
  .strict();

/** PATCH /api/dispatch/library/[id] { title?, audience? } */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const { id } = await params;
    const patch = patchSchema.parse(await req.json());
    const before = await getLibraryRow(user.workspaceId, id);
    const file = await updateLibraryFile(user.workspaceId, id, patch);
    if (!file || !before) return apiError("That file isn't in the library.", 404);
    await recordAuditEntry({
      workspaceId: user.workspaceId,
      actorId: user.id,
      action: "dispatch.library_change",
      target: id,
      before: { title: before.title, audience: before.audience },
      after: { title: file.title, audience: file.audience },
    });
    return apiOk({ file });
  } catch (err) {
    return fromError(err);
  }
}
