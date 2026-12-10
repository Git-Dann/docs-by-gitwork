/** GET /api/notifications/unread-count → { unread, byTab }. `unread` is For you only: the
 *  bell's badge (§285). `byTab` is each tab's unread, for the panel's tabs. */

import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { unreadByTab } from "@/server/notifications";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    const byTab = await unreadByTab(user);
    return apiOk({ unread: byTab["for-you"], byTab });
  } catch (e) {
    return fromError(e);
  }
}
