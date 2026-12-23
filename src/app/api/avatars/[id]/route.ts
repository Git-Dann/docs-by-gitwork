/**
 * GET /api/avatars/[id] — stream a user's uploaded avatar image.
 *
 * The raw image (a base64 `data:` URL) is stored privately in `User.avatarImage`
 * and NEVER returned in API list/DTO payloads — only here, decoded to bytes.
 * `User.avatarUrl` carries the short served path (this route) so that every list
 * that embeds an avatar carries a ~30-char string, not a multi-MB blob.
 *
 * Auth: anyone `requireAuthedUser` accepts — a web session (same-origin <img>), the Foundry
 * iOS app's bearer token, or a workspace API key. It was web sessions only, so the iOS app
 * got a 401 for every photo and showed initials instead (23 Dec 2026). If the user has no
 * uploaded image but has an external avatarUrl (e.g. a Google photo), we redirect to it.
 */

import { fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { avatarResponse } from "@/server/avatar-response";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAuthedUser(req);
  } catch (error) {
    return fromError(error);
  }
  const { id } = await params;
  return avatarResponse(id, req);
}
