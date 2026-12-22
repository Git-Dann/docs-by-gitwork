import { apiOk, fromError } from "@/lib/api-response";
import { assertInternal, requireAuthedUser } from "@/server/auth/effective-user";
import { listWorkspaceMembers } from "@/server/backstage";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    // §430: the team's leave, absences and calendars are internal; an external role (guest, client) is refused.
    assertInternal(user);
    const members = await listWorkspaceMembers(user);
    return apiOk(members);
  } catch (e) {
    return fromError(e);
  }
}
