/**
 * The team hides a card from a client's Plan, or puts it back, from the internal wiki: a
 * developer or above who can open this client. Everyone looking at the Plan sees it hidden,
 * the client included. Nothing is deleted. CLAUDE.md §214.
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { setBoardCardHidden } from "@/server/wiki-board";
import { resolveInternalBoardWriter } from "@/server/wiki-board-access";
import { boardCardHiddenSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string; taskId: string }> };

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const { slug, taskId } = await params;
    const writer = await resolveInternalBoardWriter(req, slug, "write");
    const { hidden } = boardCardHiddenSchema.parse(await req.json());
    return apiOk({ card: await setBoardCardHidden(writer, taskId, hidden) });
  } catch (err) {
    return fromError(err);
  }
}
