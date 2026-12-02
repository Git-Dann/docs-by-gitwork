/**
 * Pages on a client's wiki (§180), from the internal wiki.
 *   GET    the team's view: every live page, and the deleted ones that can be put back.
 *   POST   add a page (a developer or above who can open this client).
 *   PATCH  switch the section on or off (Manage clients) — the sidebar's Add New and delete.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { createTextPage, listDeletedTextPages, loadWikiTextPages, setWikiTextPagesEnabled } from "@/server/wiki-text-pages";
import { resolveInternalTextPagesWriter } from "@/server/wiki-text-pages-access";
import { teamTextPageCreateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const { slug } = await params;
    const { wikiId, clientId } = await resolveInternalTextPagesWriter(req, slug);
    return apiOk({ ...(await loadWikiTextPages(clientId)), deleted: await listDeletedTextPages(wikiId) });
  } catch (err) {
    return fromError(err);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const { slug } = await params;
    const { wikiId, writer } = await resolveInternalTextPagesWriter(req, slug);
    const body = teamTextPageCreateSchema.parse(await req.json());
    return apiOk({ page: await createTextPage(wikiId, writer, body) }, { status: 201 });
  } catch (err) {
    return fromError(err);
  }
}

const toggleSchema = z.object({ enabled: z.boolean() }).strict();

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const { slug } = await params;
    const { clientId } = await resolveInternalTextPagesWriter(req, slug, "manage");
    const { enabled } = toggleSchema.parse(await req.json());
    await setWikiTextPagesEnabled(clientId, enabled);
    return apiOk({ enabled });
  } catch (err) {
    return fromError(err);
  }
}
