import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { listOwnPrivacyRequests, requestAccountDeletion } from "@/server/privacy/requests";

/**
 * GET  /api/account/privacy/requests — the signed-in person's own privacy requests.
 * POST /api/account/privacy/requests { kind: "DELETE", details? } — "Delete my account" (§425).
 *
 * The request goes to Gitwork's platform admins, who carry it out within a month
 * (src/server/privacy/erasure.ts). Nothing is deleted here. Refused while viewing as someone.
 */
export const dynamic = "force-dynamic";

const schema = z.object({ kind: z.literal("DELETE"), details: z.string().trim().max(2000).optional() }).strict();

export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    if (user.previewedBy) return apiOk({ requests: [] });
    const rows = await listOwnPrivacyRequests(user.id);
    return apiOk({
      requests: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        status: r.status,
        dueAt: r.dueAt.toISOString(),
        createdAt: r.createdAt.toISOString(),
        closedAt: r.closedAt?.toISOString() ?? null,
      })),
    });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    if (user.previewedBy) return apiError("Only the person themselves can ask for their account to be deleted.", 403);
    const body = schema.parse(await req.json());
    const made = await requestAccountDeletion(user, body.details ?? null);
    return apiOk({ id: made.id, dueAt: made.dueAt.toISOString(), alreadyOpen: made.alreadyOpen }, { status: made.alreadyOpen ? 200 : 201 });
  } catch (error) {
    return fromError(error);
  }
}
