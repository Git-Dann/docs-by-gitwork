import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { loadRecordings } from "@/server/recordings";

export const dynamic = "force-dynamic";

/** GET — the caller's own phone recordings, and the clients they can file one under (§449). */
export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    return apiOk(await loadRecordings(user));
  } catch (e) {
    return fromError(e);
  }
}
