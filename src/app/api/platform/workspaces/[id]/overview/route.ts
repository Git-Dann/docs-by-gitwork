/**
 * GET /api/platform/workspaces/[id]/overview — everything a business's page in Platform opens on:
 * owner, plan, seats, counts, AI spend this month, last active, open help requests, support
 * access and deletion state (CLAUDE.md §420). Platform admins only.
 */

import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { getBusinessOverview } from "@/server/platform/business";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePlatformAdmin(request);
    const { id } = await params;
    const overview = await getBusinessOverview(id);
    if (!overview) return apiError("Business not found", 404);
    return apiOk({ overview });
  } catch (error) {
    return fromError(error);
  }
}
