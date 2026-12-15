import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import {
  DemoWorkspaceError,
  ensureDemoWorkspace,
  getDemoWorkspaceStatus,
  resetDemoWorkspace,
} from "@/server/platform/demo-workspace";

export const dynamic = "force-dynamic";
// Seeding runs a few hundred inserts; a reset deletes the old workspace first.
export const maxDuration = 120;

/** GET — whether Demo Co exists, and whether the caller is in it (§366). Platform admins only. */
export async function GET(request: Request) {
  try {
    const user = await requirePlatformAdmin(request);
    return apiOk(await getDemoWorkspaceStatus(user.id));
  } catch (error) {
    return fromError(error);
  }
}

const bodySchema = z.object({ reset: z.boolean().optional() }).strict();

/**
 * POST — make Demo Co if there isn't one and add the caller to it, or with `{ reset: true }`
 * throw it away and make it again. Platform admins only, never a workspace's Super Admin.
 */
export async function POST(request: Request) {
  try {
    const user = await requirePlatformAdmin(request);
    const { reset } = bodySchema.parse(await request.json().catch(() => ({})));
    if (reset) await resetDemoWorkspace(user.id);
    else await ensureDemoWorkspace(user.id);
    return apiOk(await getDemoWorkspaceStatus(user.id));
  } catch (error) {
    if (error instanceof DemoWorkspaceError) return apiError(error.message, error.status);
    return fromError(error);
  }
}
