import { requirePlatformAdmin } from "@/server/platform/admin";
import { auth } from "@/auth";
import { SESSION_VERSION } from "@/auth.config";
import { pairing } from "@/server/dispatch/atlas-pair";
import { body } from "@/server/dispatch/atlas";
import { json } from "@/server/dispatch/local-pilot";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function POST(req: Request) {
  try {
    if (req.headers.has("authorization") || req.headers.has("x-view-as-user")) throw Error();
    const user = await requirePlatformAdmin(req);
    const session = await auth();
    if (
      !session?.user ||
      session.user.sessionVersion !== SESSION_VERSION ||
      session.user.id !== user.id ||
      session.user.workspaceId !== user.workspaceId
    )
      throw Error();
    return await pairing(req, user, await body(req));
  } catch {
    return json({ error: "Work connection unavailable" }, 403);
  }
}
