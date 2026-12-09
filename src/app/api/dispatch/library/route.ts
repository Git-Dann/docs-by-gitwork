import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { LIBRARY_MAX_BYTES } from "@/lib/dispatch/library";
import { recordAuditEntry } from "@/server/audit-log";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { deleteLibraryFiles, listLibrary, uploadToLibrary } from "@/server/dispatch/library";

export const dynamic = "force-dynamic";
// Reading a long scan through Claude can take a couple of minutes.
export const maxDuration = 300;

/** GET /api/dispatch/library — every file in Dispatch's library (§245). Super Admin. */
export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    return apiOk(await listLibrary(user.workspaceId));
  } catch (err) {
    return fromError(err);
  }
}

/**
 * POST /api/dispatch/library — upload one file (multipart: file, audience, onMatch) and read it.
 * Answers { file } once it's read, { conflict } when a file of that name is already there and
 * onMatch is "ask", or 400 with the reason it can't be read.
 */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return apiError("Choose a file to upload.", 400);
    if (file.size > LIBRARY_MAX_BYTES) return apiError("That file is over 20 MB. Split it, or save a smaller copy, and upload that.", 400);
    const audience = form?.get("audience") === "everyone" ? "everyone" : "admins";
    const m = form?.get("onMatch");
    const onMatch = m === "version" || m === "both" ? m : "ask";
    const out = await uploadToLibrary({
      workspaceId: user.workspaceId,
      userId: user.id,
      fileName: file.name,
      bytes: Buffer.from(await file.arrayBuffer()),
      audience,
      onMatch,
    });
    if (out.kind === "refused") return apiError(out.message, 400);
    if (out.kind === "conflict") return apiOk({ conflict: out.existing });
    await recordAuditEntry({
      workspaceId: user.workspaceId,
      actorId: user.id,
      action: "dispatch.library_upload",
      target: out.file.id,
      after: { title: out.file.title, fileName: out.file.fileName, version: out.file.version, audience: out.file.audience, status: out.file.status },
    });
    return apiOk({ file: out.file });
  } catch (err) {
    return fromError(err);
  }
}

const deleteSchema = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(200) }).strict();

/** DELETE /api/dispatch/library { ids } — delete files and everything read from them. */
export async function DELETE(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const { ids } = deleteSchema.parse(await req.json());
    const deleted = await deleteLibraryFiles(user.workspaceId, ids);
    await recordAuditEntry({ workspaceId: user.workspaceId, actorId: user.id, action: "dispatch.library_delete", target: ids.join(",").slice(0, 400), after: { deleted } });
    return apiOk({ deleted });
  } catch (err) {
    return fromError(err);
  }
}
