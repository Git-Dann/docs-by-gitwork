/**
 * The client adds a Page to their wiki (§180) — the Board's posture (src/server/wiki-text-pages-access.ts):
 * the link must open the whole wiki or Pages, the section must be on, and a signed-in wiki user (or
 * this client's own team) writes. Rate-limited before the body is read; `.strict()`, so the client
 * can't set `teamOnly`.
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { createTextPage } from "@/server/wiki-text-pages";
import { resolveTextPagesWriter } from "@/server/wiki-text-pages-access";
import { assertBoardWriteRate } from "@/server/wiki-board-access";
import { textPageCreateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string }> };

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const { token } = await params;
    const { wikiId, writer } = await resolveTextPagesWriter(req, token);
    await assertBoardWriteRate(req);
    const body = textPageCreateSchema.parse(await req.json());
    return apiOk({ page: await createTextPage(wikiId, writer, body) }, { status: 201 });
  } catch (err) {
    return fromError(err);
  }
}
