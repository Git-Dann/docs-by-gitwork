import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { listRatings } from "@/server/dispatch/tuning";

export const dynamic = "force-dynamic";

const filterSchema = z.enum(["review", "no_answer", "low_confidence", "down", "up", "resolved"]).catch("review");

/** GET /api/dispatch/tuning?filter= — the Answer audit's figures and list (§304). Super Admins. */
export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const filter = filterSchema.parse(new URL(req.url).searchParams.get("filter") ?? "review");
    return apiOk(await listRatings(user.workspaceId, filter));
  } catch (err) {
    return fromError(err);
  }
}
