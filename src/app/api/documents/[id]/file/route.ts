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
  allowedDocTypesForUser,
  assertCan,
  canManageDocs,
  getEffectiveUserOrNull,
} from "@/server/auth/effective-user";
import { requireDocumentInWorkspace } from "@/server/documents-scope";
import { isDocx, pressEditLock, pressVersion, versionFromIfMatch } from "@/server/documents/press-file";

/**
 * The header carrying the stored file's version (§430). Not `ETag`: a proxy that compresses the
 * response may weaken or drop an ETag, and the editor needs the exact value back in `If-Match`.
 */
const VERSION_HEADER = "X-Press-Version";

interface RouteContext {
  params: Promise<{ id: string }>;
}


export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const user = await getEffectiveUserOrNull(request);
    await requireDocumentInWorkspace(id, user);

    const document = await prisma.document.findUnique({
      where: { id },
      select: { id: true, title: true, documentType: true, pressDoc: true },
    });
    // Type gate (§430): the same one the editor's own read applies, so this can't be a side door.
    if (!document || (user && !allowedDocTypesForUser(user).includes(document.documentType))) {
      return apiError("Document not found", 404);
    }

    if (document.documentType === "PRESS") {
      const version = pressVersion(document.pressDoc);
      if (!document.pressDoc) {
        const empty = apiOk({ press: null, title: document.title, version });
        empty.headers.set(VERSION_HEADER, version);
        return empty;
      }
      // Returned as bytes rather than base64 — the editor wants an ArrayBuffer, and base64 would
      // cost a third more over the wire for a round trip that ends in the same place.
      return new NextResponse(new Uint8Array(document.pressDoc), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `inline; filename="${encodeURIComponent(document.title)}.docx"`,
          [VERSION_HEADER]: version,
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
      // Signed or out for signature: the file is what the signers saw, so it can't change under
      // them (§430, mirroring `updateDocument`'s 423s).
      const locked = await pressEditLock(id);
      if (locked) return apiError(locked, 423);

      // Refuse an oversized upload before buffering it, when the client says how big it is.
      const declared = Number(request.headers.get("content-length") ?? "");
      if (Number.isFinite(declared) && declared > MAX_PRESS_BYTES) {
        return apiError(`That document is ${(declared / 1024 / 1024).toFixed(1)}MB — too large to save.`, 413);
      }
      const bytes = Buffer.from(await request.arrayBuffer());
      if (bytes.byteLength === 0) return apiError("A document is required", 400);
      if (bytes.byteLength > MAX_PRESS_BYTES) {
        return apiError(
          `That document is ${(bytes.byteLength / 1024 / 1024).toFixed(1)}MB — too large to save.`,
          413,
        );
      }
      // A .docx is a zip with a Word body: anything else (a .doc, a PDF, an .xlsx, a renamed
      // archive) would save, then fail to open for everyone (§342, §430).
      if (!isDocx(bytes)) return apiError("That isn't a Word (.docx) document.", 415);

      // Optimistic concurrency (§430). The editor sends the version it loaded as `If-Match`; if
      // the stored file has moved on (another tab, another person, an MCP write), this refuses
      // rather than letting the last writer silently win. The row is locked for the compare and
      // the write, so two saves can't both pass the check. No header keeps the old behaviour for
      // callers that don't track versions.
      const expected = versionFromIfMatch(request.headers.get("if-match"));
      const result = await prisma.$transaction(
        async (tx) => {
          if (expected) {
            await tx.$queryRaw`SELECT "id" FROM "Document" WHERE "id" = ${id} FOR UPDATE`;
            const current = await tx.document.findUnique({ where: { id }, select: { pressDoc: true } });
            if (pressVersion(current?.pressDoc) !== expected) return null;
          }
          return tx.document.update({
            where: { id },
            data: { pressDoc: bytes },
            select: { id: true, updatedAt: true },
          });
        },
        { timeout: 30_000, maxWait: 30_000 },
      );
      if (!result) {
        return apiError("This document changed elsewhere. Reload it to see the latest version.", 409);
      }
      const version = pressVersion(bytes);
      const response = apiOk({ document: result, version });
      response.headers.set(VERSION_HEADER, version);
      return response;
    }

    return apiError("Not a Press document", 400);
  } catch (error) {
    return fromError(error);
  }
}
