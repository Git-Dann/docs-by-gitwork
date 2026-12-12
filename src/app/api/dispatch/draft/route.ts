import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { draftTaskField } from "@/server/dispatch/assistant/draft";
import { DRAFT_FIELDS, DRAFT_HINT_MAX_CHARS } from "@/lib/dispatch/draft";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const id = z.string().min(1).max(40);
const bodySchema = z
  .object({
    field: z.enum(DRAFT_FIELDS as unknown as ["description", "acceptanceCriteria"]),
    taskId: id.optional(),
    draft: z
      .object({
        clientId: id,
        title: z.string().trim().min(3, "Give the task a title first.").max(300),
        parentId: id.nullish(),
        productCardId: id.nullish(),
        otherField: z.string().max(4_000).nullish(),
      })
      .strict()
      .optional(),
    hint: z.string().max(DRAFT_HINT_MAX_CHARS).nullish(),
  })
  .strict()
  .refine((b) => Boolean(b.taskId) !== Boolean(b.draft), { message: "Send either a task or the task being written (one of them)." });

/**
 * POST /api/dispatch/draft — "Draft with Dispatch" for a task's description or acceptance
 * criteria. Returns `{ kind: "draft", text, sources }`, `{ kind: "not_enough", reason }` when
 * there's nothing real to write from, or `{ kind: "unavailable", reason }`. Never saves: the
 * person reviews the draft first. Same gate as the Dispatch panel (assistant switched on, Portal,
 * the client among theirs).
 */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    const body = bodySchema.parse(await req.json());
    return apiOk(await draftTaskField(user, body));
  } catch (err) {
    return fromError(err);
  }
}
