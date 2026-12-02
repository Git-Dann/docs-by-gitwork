/** The team edits or deletes one Page on a client's wiki (§180), from the internal wiki. */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { deleteTextPage, updateTextPage } from "@/server/wiki-text-pages";
import { resolveInternalTextPagesWriter } from "@/server/wiki-text-pages-access";
import { teamTextPagePatchSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string; pageId: string }> };

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const { slug, pageId } = await params;
    const { wikiId, writer } = await resolveInternalTextPagesWriter(req, slug);
    const body = teamTextPagePatchSchema.parse(await req.json());
    return apiOk({ page: await updateTextPage(wikiId, pageId, writer, body) });
  } catch (err) {
    return fromError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  try {
    const { slug, pageId } = await params;
    const { wikiId, writer } = await resolveInternalTextPagesWriter(req, slug);
    await deleteTextPage(wikiId, pageId, writer);
    return apiOk({ deleted: pageId });
  } catch (err) {
    return fromError(err);
  }
}
