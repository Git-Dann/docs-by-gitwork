import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { assertAssistantAvailable } from "@/server/dispatch/assistant/access-gate";
import { decideAction } from "@/server/dispatch/assistant/actions";
import { actionEditsSchema } from "@/lib/dispatch/action-edits";

export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    decision: z.enum(["confirm", "cancel"]),
    /** What the person changed before confirming (the iOS review sheet). Confirm only. */
    edits: actionEditsSchema.optional(),
  })
  .strict();

/**
 * POST /api/dispatch/actions/{id} — confirm or cancel something Dispatch proposed. Only its asker
 * can. On confirm, `edits` may change a new task's title, due date and whether it's the asker's,
 * or an update's title, due date and status (src/lib/dispatch/action-edits.ts).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    await assertAssistantAvailable(user);
    const { id } = await params;
    const { decision, edits } = bodySchema.parse(await req.json());
    return apiOk(await decideAction(user, id, decision, edits));
  } catch (err) {
    return fromError(err);
  }
}
