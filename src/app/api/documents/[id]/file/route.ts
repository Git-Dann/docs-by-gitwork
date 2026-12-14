/**
 * GET / PUT /api/documents/[id]/file
 *
 * The payload of a PRESS document — the contract that makes Press a real Foundry document rather
 * than a scratch editor. Mirrors `deck/route.ts`, which does the same job for DECK.
 *
 * It served GRID too until Grid was parked (§247). The `gridDoc` column and the `GRID` enum value
 * are deliberately still there, so the editor can come back without a migration — but with no
 * editor to read or write one, a route that still answered for GRID would be a contract with
 * nobody on the other end.
 *
 * Both halves are gated: reading needs the Docs module (via `requireDocumentInWorkspace`),
 * writing needs `canManageDocs` — the same bar as editing any other document's content.
 */

import { NextRequest, NextResponse } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { MAX_PRESS_BYTES } from "@/server/documents/press-body";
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


export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    await requireDocumentInWorkspace(id, await getEffectiveUserOrNull(request));

    const document = await prisma.document.findUnique({
      where: { id },
      select: { id: true, title: true, documentType: true, pressDoc: true },
    });
    if (!document) return apiError("Document not found", 404);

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

    return apiError("Not a Press document", 400);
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

    if (existing.documentType === "PRESS") {
      const bytes = Buffer.from(await request.arrayBuffer());
      if (bytes.byteLength === 0) return apiError("A document is required", 400);
      // A .docx is a zip: anything else (a .doc, a PDF, a renamed file) would save, then fail to
      // open for everyone (§342).
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return apiError("That isn't a Word (.docx) document.", 415);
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

    return apiError("Not a Press document", 400);
  } catch (error) {
    return fromError(error);
  }
}
