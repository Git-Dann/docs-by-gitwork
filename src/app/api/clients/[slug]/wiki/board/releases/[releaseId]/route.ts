/**
 * The team edits a release from a client's Plan on the internal wiki: its dates, version, name,
 * and whether it's hidden. A developer or above who can open this client; the release is scoped
 * to this client in the WHERE, so another client's is a 404. Deleting one stays on
 * /api/releases/[id]. CLAUDE.md §214.
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { updateReleaseDatesForBoard } from "@/server/wiki-board-release-dates";
import { resolveInternalBoardWriter } from "@/server/wiki-board-access";
import { boardReleaseDatesSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string; releaseId: string }> };

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const { slug, releaseId } = await params;
    const writer = await resolveInternalBoardWriter(req, slug, "write");
    const body = boardReleaseDatesSchema.parse(await req.json());
    return apiOk({ release: await updateReleaseDatesForBoard(writer, releaseId, body) });
  } catch (err) {
    return fromError(err);
  }
}
