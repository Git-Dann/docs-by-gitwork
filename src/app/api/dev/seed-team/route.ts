/**
 * POST /api/dev/seed-team — one-shot, admin-only.
 *
 * Creates Foundry accounts (User + WorkspaceMember) for the confirmed Gitwork
 * roster and backfills `Candidate.email` in the Code module by name. Idempotent;
 * never clobbers an existing member's role/permissions. See src/server/team-roster.ts.
 */

import { requirePlatformAdmin } from "@/server/platform/admin";
import { apiOk, fromError } from "@/lib/api-response";
import { seedGitworkTeam } from "@/server/team-roster";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    // Platform admins only, never a workspace's Super Admin (§270).
    await requirePlatformAdmin(req);
    const report = await seedGitworkTeam();
    return apiOk(report);
  } catch (e) {
    return fromError(e);
  }
}
