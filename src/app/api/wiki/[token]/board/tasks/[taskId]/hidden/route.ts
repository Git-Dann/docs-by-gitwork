/**
 * A client hides a card from their Plan, or puts it back — HARDENED posture
 * (src/server/wiki-board-access.ts). Their own cards, and the team's dev tasks while the team
 * shows them; anything else is a 404. Nothing is deleted. CLAUDE.md §214.
 */
import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { setBoardCardHidden } from "@/server/wiki-board";
import { assertBoardWriteRate, boardAccessError, resolveBoardWriter } from "@/server/wiki-board-access";
import { boardCardHiddenSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string; taskId: string }> };

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const { token, taskId } = await params;
    const access = await resolveBoardWriter(req, token);
    if (!access.ok) {
      const { message, status } = boardAccessError(access.reason);
      return apiError(message, status);
    }
    await assertBoardWriteRate(req);
    const { hidden } = boardCardHiddenSchema.parse(await req.json());
    return apiOk({ card: await setBoardCardHidden(access.writer, taskId, hidden) });
  } catch (err) {
    return fromError(err);
  }
}
