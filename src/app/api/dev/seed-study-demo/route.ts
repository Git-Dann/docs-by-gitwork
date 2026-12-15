import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdminOrServerKey } from "@/server/platform/admin";
import { demoSeedTarget, ensureDemoWorkspace } from "@/server/platform/demo-workspace";
import { seedStudyDemo } from "@/server/demo-seeds/study";

export const dynamic = "force-dynamic";

/** POST — seed the Study demo into Demo Co (§366), never into Gitwork's workspace. */
export async function POST(request: Request) {
  try {
    // Platform admins (or the server's own env API key) only, never a workspace's Super Admin (§270).
    const actor = await requirePlatformAdminOrServerKey(request);
    const demo = await ensureDemoWorkspace(actor?.id ?? null);
    return apiOk({ ...(await seedStudyDemo(demo.id)), ...demoSeedTarget(demo.id, actor) });
  } catch (error) {
    return fromError(error);
  }
}
