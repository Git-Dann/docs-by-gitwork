import { NextRequest } from "next/server";
import { apiError, fromError } from "@/lib/api-response";
import { verifyWikiAccessCookie, wikiAccessCookieName } from "@/server/wiki-access";
import { wikiStaffViewer } from "@/server/wiki-board-access";
import { getDocumentFileByToken, wikiDocumentFileHeaders } from "@/server/wiki-documents";

export const maxDuration = 60;

// Download of an uploaded wiki document through a share link. The link must still be shared
// (getDocumentFileByToken), and, like the rest of the wiki, it opens only for a signed-in
// client user of this wiki or this client's own team: the link alone is not enough.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ token: string; id: string }> },
) {
  try {
    const { token, id } = await params;
    const file = await getDocumentFileByToken(token, id);
    if (!file) return apiError("File not found", 404);
    const unlocked =
      (await verifyWikiAccessCookie(file.wikiId, req.cookies.get(wikiAccessCookieName(file.wikiId))?.value)) ||
      (await wikiStaffViewer(file.wikiId)) !== null;
    if (!unlocked) return apiError("Please sign in to your portal to open this file.", 401);
    return new Response(new Uint8Array(file.data), {
      headers: wikiDocumentFileHeaders(file.mime, file.fileName),
    });
  } catch (err) {
    return fromError(err);
  }
}
