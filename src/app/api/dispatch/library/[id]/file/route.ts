import { apiError, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { libraryDownload } from "@/server/dispatch/library";

export const dynamic = "force-dynamic";

/**
 * GET /api/dispatch/library/[id]/file — download the file as it was uploaded. Always as an
 * attachment with nosniff, so an uploaded file is never rendered in Foundry's own origin.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const { id } = await params;
    const f = await libraryDownload(user.workspaceId, id);
    if (!f) return apiError("That file isn't in the library.", 404);
    const ascii = f.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    return new Response(new Uint8Array(f.file), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return fromError(err);
  }
}
