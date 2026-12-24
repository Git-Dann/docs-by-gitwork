/** Every client's work that needs a look, for the Client work page (CLAUDE.md §482). */
import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { assertClientWork, loadClientWork } from "@/server/client-work";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertClientWork(user);
    return apiOk(await loadClientWork(user));
  } catch (err) {
    return fromError(err);
  }
}
