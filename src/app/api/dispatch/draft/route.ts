import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { draftReadiness, draftTaskField } from "@/server/dispatch/assistant/draft";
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

/**
 * GET /api/dispatch/draft?taskId= (or ?clientId=&productCardId=&parentId= for a task still being
 * written) — `{ ready, from }`: whether Dispatch has anything besides the title to draft from.
 * No AI, so the button can ask before it shows. Never an error: no access means `ready: false`.
 */
export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    const q = new URL(req.url).searchParams;
    const pick = (k: string) => q.get(k)?.trim().slice(0, 40) || null;
    const taskId = pick("taskId");
    const clientId = pick("clientId");
    if (!taskId && !clientId) return apiOk({ ready: false, from: [] });
    return apiOk(
      await draftReadiness(user, taskId ? { taskId } : { draft: { clientId: clientId!, title: "", productCardId: pick("productCardId"), parentId: pick("parentId") } }),
    );
  } catch (err) {
    return fromError(err);
  }
}
