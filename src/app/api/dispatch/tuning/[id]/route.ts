import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { RATING_COMMENT_MAX, ROOT_CAUSES } from "@/lib/dispatch/tuning";
import { recordAuditEntry } from "@/server/audit-log";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { getRating, reviewRating } from "@/server/dispatch/tuning";

export const dynamic = "force-dynamic";

/** GET /api/dispatch/tuning/[id] — one rated answer, with what it did and the sources it read. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const { id } = await params;
    const rating = await getRating(user.workspaceId, id);
    if (!rating) return apiError("That rating doesn't exist.", 404);
    return apiOk({ rating });
  } catch (err) {
    return fromError(err);
  }
}

const reviewSchema = z
  .object({
    cause: z.enum(ROOT_CAUSES as [string, ...string[]]).nullable().optional(),
    note: z.string().max(RATING_COMMENT_MAX).nullable().optional(),
    status: z.enum(["open", "resolved"]).optional(),
  })
  .strict();

/** PATCH /api/dispatch/tuning/[id] { cause?, note?, status? } */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const { id } = await params;
    const input = reviewSchema.parse(await req.json());
    const before = await getRating(user.workspaceId, id);
    const rating = await reviewRating(user, id, input as Parameters<typeof reviewRating>[2]);
    if (!rating || !before) return apiError("That rating doesn't exist.", 404);
    await recordAuditEntry({
      workspaceId: user.workspaceId,
      actorId: user.id,
      action: "dispatch.rating_review",
      target: id,
      before: { status: before.status, cause: before.cause },
      after: { status: rating.status, cause: rating.cause },
    });
    return apiOk({ rating });
  } catch (err) {
    return fromError(err);
  }
}
