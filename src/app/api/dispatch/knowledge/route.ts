import { apiOk, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { knowledgeStatus } from "@/server/dispatch/assistant/knowledge";

export const dynamic = "force-dynamic";

/** GET /api/dispatch/knowledge — Dispatch's knowledge sources and their state (§244). Super Admin. */
export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    return apiOk(await knowledgeStatus(user.workspaceId));
  } catch (err) {
    return fromError(err);
  }
}
