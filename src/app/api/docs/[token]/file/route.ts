/**
 * GET /api/docs/[token]/file
 *
 * Public, token-gated: the .docx of a SHARED Press document, for the read-only viewer on its share
 * page (§338). `?download=1` serves it as an attachment, for the page's Download button. Only a
 * Press document that is shared and not archived answers; anything else is 404, the same as a
 * token that does not exist, so the route says nothing about what else a token might name.
 */

import { NextRequest, NextResponse } from "next/server";
import { apiError, fromError } from "@/lib/api-response";
import { buildDocumentFilename } from "@/lib/document-filename";
import { prisma } from "@/lib/prisma";

interface RouteContext {
  params: Promise<{ token: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { token } = await context.params;
    if (!token || token.length < 16) return apiError("Not found", 404);

    const doc = await prisma.document.findFirst({
      where: { shareToken: token, isShared: true, archivedAt: null, documentType: "PRESS" },
      select: { title: true, documentNumber: true, clientName: true, pressDoc: true },
    });
    if (!doc?.pressDoc) return apiError("Not found", 404);

    const download = request.nextUrl.searchParams.get("download") === "1";
    const filename = `${buildDocumentFilename(doc)}.docx`;
    return new NextResponse(new Uint8Array(doc.pressDoc), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(filename)}`,
        // The token is the credential: never cache it anywhere shared.
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (error) {
    return fromError(error);
  }
}
