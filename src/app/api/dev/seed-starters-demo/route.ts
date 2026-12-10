import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdminOrServerKey } from "@/server/platform/admin";
import { ensureBaseRecords } from "@/server/bootstrap";
import { seedBuiltInStarters } from "@/server/starters-catalog";
import { seedStarterAdditions } from "@/server/starters-additions-seed";
import { seedDesignSystemStarters } from "@/server/design-starters-seed";

export const dynamic = "force-dynamic";

// Manual re-seed of the built-in Starters catalog. The catalog is already seeded automatically
// on boot via ensureBaseRecords() → seedBuiltInStarters(); this route just lets a Super Admin
// force a refresh (idempotent upsert by slug + prune of stale built-ins).
export async function POST(request: Request) {
  try {
    // Platform admins (or the server's own env API key) only, never a workspace's Super Admin (§270).
    await requirePlatformAdminOrServerKey(request);
    const { workspace } = await ensureBaseRecords();
    const count = await seedBuiltInStarters(workspace.id);
    const additionsCount = await seedStarterAdditions(workspace.id);
    const designCount = await seedDesignSystemStarters(workspace.id);
    return apiOk({ count: count + additionsCount + designCount });
  } catch (error) {
    return fromError(error);
  }
}
