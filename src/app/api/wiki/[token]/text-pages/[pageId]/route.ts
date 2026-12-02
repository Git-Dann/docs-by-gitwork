/**
 * The client edits or deletes one of their wiki's Pages (§180). Same posture as adding one
 * (../route.ts). A team-only page is a 404 to the client; a save made from an older version of the
 * page is a 409 rather than an overwrite. Deleting is soft: the team can put it back.
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { deleteTextPage, updateTextPage } from "@/server/wiki-text-pages";
import { resolveTextPagesWriter } from "@/server/wiki-text-pages-access";
import { assertBoardWriteRate } from "@/server/wiki-board-access";
import { textPagePatchSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string; pageId: string }> };

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const { token, pageId } = await params;
    const { wikiId, writer } = await resolveTextPagesWriter(req, token);
    await assertBoardWriteRate(req);
    const body = textPagePatchSchema.parse(await req.json());
    return apiOk({ page: await updateTextPage(wikiId, pageId, writer, body) });
  } catch (err) {
    return fromError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  try {
    const { token, pageId } = await params;
    const { wikiId, writer } = await resolveTextPagesWriter(req, token);
    await assertBoardWriteRate(req);
    await deleteTextPage(wikiId, pageId, writer);
    return apiOk({ deleted: pageId });
  } catch (err) {
    return fromError(err);
  }
}
