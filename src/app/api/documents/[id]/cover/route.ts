/**
 * POST /api/documents/[id]/cover
 *
 * Put a Gitwork cover on the front of a PRESS document that already exists, or replace the one
 * it has (§224). The template builds a cover at CREATE time (§222); this is the other door —
 * a document already in the library, or a client's own `.docx` opened in Press.
 *
 * The work is `insertCover`, which rewrites the PACKED file: the cover is a page-anchored
 * picture plus `titlePg`, and neither can be expressed in the document model. It bleeds to the
 * document's OWN page size, so a client's US Letter file does not end up with a white band.
 *
 * Gated like any other write to a document's content: the Docs module to see it
 * (`requireDocumentInWorkspace`), `canManageDocs` to change it.
 */

import { NextRequest } from "next/server";
import { apiError, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { assertCan, canManageDocs, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { requireDocumentInWorkspace } from "@/server/documents-scope";
import { CoverRefused, insertCover } from "@/server/documents/press-cover";
import { coverBrand } from "@/server/documents/press-theme";
import { pressEditLock, pressVersion } from "@/server/documents/press-file";
import { PRESS_COVERS, type PressCover } from "@/types/proposal";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManageDocs, "edit documents");
    const { id } = await context.params;
    await requireDocumentInWorkspace(id, user);

    const body = (await request.json().catch(() => ({}))) as { cover?: string };
    const cover = (body.cover ?? "dark") as PressCover;
    if (!PRESS_COVERS.includes(cover)) {
      return apiError(`Unknown cover "${body.cover}"`, 400);
    }

    const document = await prisma.document.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        documentType: true,
        pressDoc: true,
        clientName: true,
        documentNumber: true,
        workspaceId: true,
      },
    });
    if (!document) return apiError("Document not found", 404);
    if (document.documentType !== "PRESS") return apiError("Not a Press document", 400);
    // A cover rewrites page one, so it is refused while the file is signed or out for signature,
    // as any other write to it is (§430).
    const locked = await pressEditLock(id);
    if (locked) return apiError(locked, 423);
    // No bytes yet means the editor is showing a blank document that has never been saved. There
    // is nothing on disk to put a cover on, and silently creating one here would discard whatever
    // is on screen — so this asks for a save first rather than guessing.
    if (!document.pressDoc) {
      return apiError("Save this document before adding a cover.", 409);
    }

    const source = document.pressDoc;
    const covered = insertCover(
      source.buffer.slice(
        source.byteOffset,
        source.byteOffset + source.byteLength,
      ) as ArrayBuffer,
      {
        title: document.title,
        cover,
        clientName: document.clientName ?? undefined,
        documentNumber: document.documentNumber ?? undefined,
        // The document's own business on the cover (§271); Gitwork's house cover for Gitwork.
        // and its document theme (§423), which Gitwork never has.
        ...(await coverBrand(document.workspaceId)),
      },
    );

    await prisma.document.update({
      where: { id },
      data: { pressDoc: Buffer.from(covered) },
      select: { id: true },
    });

    // The bytes come straight back so the editor can reload without a second round trip — it has
    // to replace its whole buffer either way, because page one has changed.
    return new Response(new Uint8Array(covered), {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        // The new file's version, so the editor's next save is checked against it (§430).
        "X-Press-Version": pressVersion(new Uint8Array(covered)),
      },
    });
  } catch (error) {
    if (error instanceof CoverRefused) return apiError(error.message, 400);
    return fromError(error);
  }
}
