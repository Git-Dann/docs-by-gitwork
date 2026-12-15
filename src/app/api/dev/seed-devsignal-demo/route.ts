import { NextRequest } from "next/server";
import { requirePlatformAdminOrServerKey } from "@/server/platform/admin";
import { apiOk, fromError } from "@/lib/api-response";
import { demoSeedTarget, ensureDemoWorkspace } from "@/server/platform/demo-workspace";
import { clearDevSignalDemo, seedDevSignalDemo } from "@/server/devsignal/seed-demo";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Seed the DevSignal showcase set. Super Admin only. */
export async function POST(request: NextRequest) {
  try {
    // Platform admins (or the server's own env API key) only, never a workspace's Super Admin (§270).
    const actor = await requirePlatformAdminOrServerKey(request);
    // Into Demo Co (§361), never Gitwork's workspace.
    const workspace = await ensureDemoWorkspace(actor?.id ?? null);
    return apiOk({ ...(await seedDevSignalDemo(workspace.id)), ...demoSeedTarget(workspace.id, actor) });
  } catch (error) {
    return fromError(error);
  }
}

/** Remove the seeded showcase set. */
export async function DELETE(request: NextRequest) {
  try {
    // Platform admins (or the server's own env API key) only, never a workspace's Super Admin (§270).
    const actor = await requirePlatformAdminOrServerKey(request);
    // Into Demo Co (§361), never Gitwork's workspace.
    const workspace = await ensureDemoWorkspace(actor?.id ?? null);
    return apiOk({ ...(await clearDevSignalDemo(workspace.id)), ...demoSeedTarget(workspace.id, actor) });
  } catch (error) {
    return fromError(error);
  }
}
