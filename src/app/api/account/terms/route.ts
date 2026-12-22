import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { acceptCurrentTerms } from "@/server/legal/terms";

/**
 * POST /api/account/terms — the signed-in person accepts the current Terms (TERMS_VERSION in
 * src/lib/legal.ts, §425), from the banner shown when the version has changed. Never on someone
 * else's behalf: refused while viewing as them.
 */
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    if (user.previewedBy) return apiError("Only the person themselves can accept the Terms.", 403);
    return apiOk(await acceptCurrentTerms(user));
  } catch (error) {
    return fromError(error);
  }
}
