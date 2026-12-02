/**
 * A client moves a release's dates on their Board Timeline — HARDENED posture
 * (src/server/wiki-board-access.ts), as key dates are. The release is scoped to this wiki's
 * client, so another client's release is a 404, and the body is the dates only
 * (`boardReleaseDatesSchema` is .strict()): the version, name and changelog number stay the
 * team's, on /api/releases/[id]. CLAUDE.md §178.
 */
import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { updateReleaseDatesForBoard } from "@/server/wiki-board-release-dates";
import { assertBoardWriteRate, boardAccessError, resolveBoardWriter } from "@/server/wiki-board-access";
import { boardReleaseDatesSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string; releaseId: string }> };

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const { token, releaseId } = await params;
    const access = await resolveBoardWriter(req, token);
    if (!access.ok) {
      const { message, status } = boardAccessError(access.reason);
      return apiError(message, status);
    }
    await assertBoardWriteRate(req);
    const body = boardReleaseDatesSchema.parse(await req.json());
    return apiOk({ release: await updateReleaseDatesForBoard(access.writer, releaseId, body) });
  } catch (err) {
    return fromError(err);
  }
}
