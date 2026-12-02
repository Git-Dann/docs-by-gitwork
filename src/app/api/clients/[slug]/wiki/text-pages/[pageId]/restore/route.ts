/** The team puts a deleted Page back (§180). Needs Manage clients, like restoring a Board card. */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { restoreTextPage } from "@/server/wiki-text-pages";
import { resolveInternalTextPagesWriter } from "@/server/wiki-text-pages-access";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string; pageId: string }> };

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const { slug, pageId } = await params;
    const { wikiId } = await resolveInternalTextPagesWriter(req, slug, "manage");
    return apiOk({ page: await restoreTextPage(wikiId, pageId) });
  } catch (err) {
    return fromError(err);
  }
}
