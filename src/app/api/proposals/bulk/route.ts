/**
 * POST /api/proposals/bulk
 *
 * Bulk action endpoint for the proposal list. Body: { ids: string[], action: "archive" | "unarchive" | "revoke-share" | "delete" }.
 *
 * Returns a per-id result so the UI can surface partial failures without losing the rest.
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { restoredStatus } from "@/lib/document-restore";
import { prisma } from "@/lib/prisma";
import { assertCan, canManageDocs, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { DocumentDeleteRefused, deleteDocument } from "@/server/documents/delete";
import { docsWorkspaceId, requireDocumentManager } from "@/server/documents-scope";

const bulkSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(100),
  action: z.enum(["archive", "unarchive", "revoke-share", "delete"]),
});

export async function POST(request: NextRequest) {
  try {
    // Gate: these are destructive/sharing mutations (delete, archive, revoke public link).
    // Without this any authenticated member — including a scoped developer with no docs.manage —
    // could mass-delete every document. Mirrors the single-doc delete/PATCH gate.
    const actor = await getEffectiveUserOrNull(request);
    assertCan(actor, canManageDocs, "manage documents");
    const body = bulkSchema.parse(await request.json());
    const workspaceId = await docsWorkspaceId(actor);

    const results: Array<{ id: string; ok: boolean; error?: string }> = [];

    for (const id of body.ids) {
      try {
        // Every id is checked on its own: in the caller's workspace and visible to them (else
        // "not found"), and theirs or they're an admin (§279). This route used to take ids bare,
        // so one request could archive or delete any document in the database.
        if (body.action === "delete") {
          // The single delete rule, so a signed contract can't be bulk-deleted either (§212).
          await deleteDocument(actor, id, workspaceId);
          results.push({ id, ok: true });
          continue;
        }
        await requireDocumentManager(id, actor, body.action === "revoke-share" ? "turn off its link" : "archive it");
        if (body.action === "archive") {
          await prisma.document.update({
            where: { id },
            data: { archivedAt: new Date(), status: "ARCHIVED" },
          });
        } else if (body.action === "unarchive") {
          const doc = await prisma.document.findUniqueOrThrow({
            where: { id },
            select: { status: true, acceptedAt: true, declinedAt: true },
          });
          if (doc.status === "ARCHIVED") {
            await prisma.document.update({ where: { id }, data: { archivedAt: null, status: restoredStatus(doc) } });
          }
        } else if (body.action === "revoke-share") {
          await prisma.document.update({
            where: { id },
            data: { isShared: false },
          });
        }
        results.push({ id, ok: true });
      } catch (err) {
        const message =
          err instanceof DocumentDeleteRefused && err.message !== "Document not found."
            ? `${err.message} ${err.remedy}`
            : (err as Error).message;
        results.push({ id, ok: false, error: message });
      }
    }

    return apiOk({
      results,
      summary: {
        ok: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok).length,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return apiError(error.issues.map((i) => i.message).join(", "), 400);
    }
    return fromError(error);
  }
}
