/**
 * The team adds a release from a client's Plan on the internal wiki: a developer or above who can
 * open this client (src/server/wiki-board-access.ts). The same code as the client's own
 * (`createReleaseForBoard`), so the two Plans can't disagree. CLAUDE.md §214.
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { createReleaseForBoard } from "@/server/wiki-board-release-dates";
import { resolveInternalBoardWriter } from "@/server/wiki-board-access";
import { boardReleaseCreateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const writer = await resolveInternalBoardWriter(req, slug, "write");
    const body = boardReleaseCreateSchema.parse(await req.json());
    return apiOk({ release: await createReleaseForBoard(writer, body) });
  } catch (err) {
    return fromError(err);
  }
}
