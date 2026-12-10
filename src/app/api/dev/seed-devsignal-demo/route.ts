import { NextRequest } from "next/server";
import { requirePlatformAdminOrServerKey } from "@/server/platform/admin";
import { apiOk, fromError } from "@/lib/api-response";
import { ensureBaseRecords } from "@/server/bootstrap";
import { clearDevSignalDemo, seedDevSignalDemo } from "@/server/devsignal/seed-demo";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Seed the DevSignal showcase set. Super Admin only. */
export async function POST(request: NextRequest) {
  try {
    // Platform admins (or the server's own env API key) only, never a workspace's Super Admin (§270).
    await requirePlatformAdminOrServerKey(request);
    const { workspace } = await ensureBaseRecords();
    return apiOk(await seedDevSignalDemo(workspace.id));
  } catch (error) {
    return fromError(error);
  }
}

/** Remove the seeded showcase set. */
export async function DELETE(request: NextRequest) {
  try {
    // Platform admins (or the server's own env API key) only, never a workspace's Super Admin (§270).
    await requirePlatformAdminOrServerKey(request);
    const { workspace } = await ensureBaseRecords();
    return apiOk(await clearDevSignalDemo(workspace.id));
  } catch (error) {
    return fromError(error);
  }
}
