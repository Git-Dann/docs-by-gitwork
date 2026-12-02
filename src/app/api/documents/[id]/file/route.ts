/**
 * GET / PUT /api/documents/[id]/file
 *
 * The payload of a PRESS (.docx) or GRID (spreadsheet) document — the contract that makes those
 * two real Foundry documents rather than scratch editors. Mirrors `deck/route.ts`, which does the
 * same job for DECK; the three are the document types whose content is a file rather than blocks.
 *
 * One route for both because they are one concept. They differ only in substrate, and that
 * difference is forced by the data: a .docx is binary (`pressDoc Bytes`), a workbook snapshot is
 * already JSON (`gridDoc Json`). So PRESS speaks `application/octet-stream` and GRID speaks JSON,
 * and the document's own type decides which — a caller cannot pick.
 *
 * Both halves are gated: reading needs the Docs module (via `requireDocumentInWorkspace`),
 * writing needs `canManageDocs` — the same bar as editing any other document's content.
 */

import { NextRequest, NextResponse } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import {
  assertCan,
  canManageDocs,
  getEffectiveUserOrNull,
} from "@/server/auth/effective-user";
import { requireDocumentInWorkspace } from "@/server/documents-scope";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * A .docx carries its images inside the file, so this is the whole document, not a text body.
 * 25MB is generous for a document and still far below what would make `bytea` a problem — see
 * the note on `Document.pressDoc` about moving to object storage if that stops being true.
 */
const MAX_PRESS_BYTES = 25 * 1024 * 1024;

/** A workbook snapshot is JSON; the same 8MB ceiling the deck route uses, for the same reason. */
const MAX_GRID_BYTES = 8 * 1024 * 1024;

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    await requireDocumentInWorkspace(id, await getEffectiveUserOrNull(request));

    const document = await prisma.document.findUnique({
      where: { id },
      select: { id: true, title: true, documentType: true, pressDoc: true, gridDoc: true },
    });
    if (!document) return apiError("Document not found", 404);

    if (document.documentType === "GRID") {
      // null is a legitimate answer, not an error: a brand-new Grid has no snapshot until its
      // first save, and the editor opens a blank workbook in that case.
      return apiOk({ grid: document.gridDoc ?? null, title: document.title });
    }

    if (document.documentType === "PRESS") {
      if (!document.pressDoc) return apiOk({ press: null, title: document.title });
      // Returned as bytes rather than base64 — the editor wants an ArrayBuffer, and base64 would
      // cost a third more over the wire for a round trip that ends in the same place.
      return new NextResponse(new Uint8Array(document.pressDoc), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `inline; filename="${encodeURIComponent(document.title)}.docx"`,
        },
      });
    }

    return apiError("Not a Press or Grid document", 400);
  } catch (error) {
    return fromError(error);
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManageDocs, "edit documents");
    const { id } = await context.params;
    await requireDocumentInWorkspace(id, user);

    const existing = await prisma.document.findUnique({
      where: { id },
      select: { id: true, documentType: true },
    });
    if (!existing) return apiError("Document not found", 404);

    if (existing.documentType === "GRID") {
      const body = (await request.json()) as { grid?: unknown };
      if (!body?.grid || typeof body.grid !== "object") {
        return apiError("A workbook snapshot is required", 400);
      }
      const size = JSON.stringify(body.grid).length;
      if (size > MAX_GRID_BYTES) {
        return apiError(
          `That spreadsheet is ${(size / 1024 / 1024).toFixed(1)}MB — too large to save.`,
          413,
        );
      }
      const saved = await prisma.document.update({
        where: { id },
        data: { gridDoc: body.grid as object },
        select: { id: true, updatedAt: true },
      });
      return apiOk({ document: saved });
    }

    if (existing.documentType === "PRESS") {
      const bytes = Buffer.from(await request.arrayBuffer());
      if (bytes.byteLength === 0) return apiError("A document is required", 400);
      if (bytes.byteLength > MAX_PRESS_BYTES) {
        return apiError(
          `That document is ${(bytes.byteLength / 1024 / 1024).toFixed(1)}MB — too large to save.`,
          413,
        );
      }
      const saved = await prisma.document.update({
        where: { id },
        data: { pressDoc: bytes },
        select: { id: true, updatedAt: true },
      });
      return apiOk({ document: saved });
    }

    return apiError("Not a Press or Grid document", 400);
  } catch (error) {
    return fromError(error);
  }
}
