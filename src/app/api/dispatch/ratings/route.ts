import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { RATING_COMMENT_MAX } from "@/lib/dispatch/tuning";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { assertAssistantAvailable } from "@/server/dispatch/assistant/access-gate";
import { getOwnConversation } from "@/server/dispatch/assistant/store";
import { ownRatings, rateAnswer } from "@/server/dispatch/tuning";

export const dynamic = "force-dynamic";

const rateSchema = z
  .object({
    conversationId: z.string().min(1).max(40),
    turn: z.number().int().min(0).max(1000),
    rating: z.enum(["up", "down"]),
    comment: z.string().max(RATING_COMMENT_MAX).nullable().optional(),
    answerStart: z.string().max(2000).nullable().optional(),
  })
  .strict();

/**
 * POST /api/dispatch/ratings { conversationId, turn, rating, comment? } — rate one answer in
 * your OWN chat (§304). Copies that question and answer onto the rating for Super Admins.
 */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    await assertAssistantAvailable(user);
    const input = rateSchema.parse(await req.json());
    return apiOk(await rateAnswer(user, input));
  } catch (err) {
    return fromError(err);
  }
}

/** GET /api/dispatch/ratings?conversationId= — what you've already rated in your own chat. */
export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    await assertAssistantAvailable(user);
    const id = new URL(req.url).searchParams.get("conversationId") ?? "";
    const conv = await getOwnConversation(user, id);
    return apiOk({ ratings: await ownRatings(user, conv.id) });
  } catch (err) {
    return fromError(err);
  }
}
