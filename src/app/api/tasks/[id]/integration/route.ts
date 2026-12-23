/**
 * A card and the client's own tool (CLAUDE.md §447). GET says what it's linked to; POST
 * { connectionId } makes it there (Admin+), which is the only way a Foundry card reaches a
 * client's tool: nothing is sent just for being on the board.
 */
import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertAtLeastAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { addCardToTool, cardIntegration } from "@/server/integrations/cards";
import { integrationFailure } from "@/server/integrations/failure";
import { integrationCardSchema } from "@/server/validators";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuthedUser(req);
    return apiOk(await cardIntegration(user, (await params).id));
  } catch (err) {
    return fromError(err);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuthedUser(req);
    assertAtLeastAdmin(user);
    const { connectionId } = integrationCardSchema.parse(await req.json().catch(() => ({})));
    return apiOk(await addCardToTool(user, (await params).id, connectionId));
  } catch (err) {
    return integrationFailure(err);
  }
}
