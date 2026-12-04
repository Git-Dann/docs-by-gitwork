/**
 * A client adds a release from their Plan's Timeline — HARDENED posture
 * (src/server/wiki-board-access.ts), as key dates are: the Board on, a link for the Board, a
 * signed-in client user or this client's team, a per-IP rate limit, then a per-wiki quota inside
 * the board's lock. `.strict()` body: version, name, dates. CLAUDE.md §214.
 */
import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { createReleaseForBoard } from "@/server/wiki-board-release-dates";
import { assertBoardWriteRate, boardAccessError, resolveBoardWriter } from "@/server/wiki-board-access";
import { boardReleaseCreateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const access = await resolveBoardWriter(req, token);
    if (!access.ok) {
      const { message, status } = boardAccessError(access.reason);
      return apiError(message, status);
    }
    await assertBoardWriteRate(req);
    const body = boardReleaseCreateSchema.parse(await req.json());
    return apiOk({ release: await createReleaseForBoard(access.writer, body) });
  } catch (err) {
    return fromError(err);
  }
}
