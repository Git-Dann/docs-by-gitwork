import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { loadMyWork } from "@/server/my-work";

export const dynamic = "force-dynamic";

/** GET — the caller's own My work: open items, recently done ones, and their lists (§282). */
export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    return apiOk(await loadMyWork(user));
  } catch (e) {
    return fromError(e);
  }
}
