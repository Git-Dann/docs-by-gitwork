import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { loadPlanner } from "@/server/social";

export const dynamic = "force-dynamic";

/** GET — a Social planner (§444): the caller's own, or for a Super Admin `?for=<userId>`. */
export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    return apiOk(await loadPlanner(user, new URL(req.url).searchParams.get("for")));
  } catch (e) {
    return fromError(e);
  }
}
