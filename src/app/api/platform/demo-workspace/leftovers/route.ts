import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { DemoLeftoversChanged, previewDemoLeftovers, removeDemoLeftovers } from "@/server/platform/demo-cleanup";

export const dynamic = "force-dynamic";

/**
 * GET: the dry run (§367): the rows the old demo seed routes wrote into any business that isn't
 * Demo Co, by kind and by business, and the key that removing them needs. Removes nothing.
 * Platform admins only.
 */
export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    return apiOk(await previewDemoLeftovers());
  } catch (error) {
    return fromError(error);
  }
}

const bodySchema = z.object({ key: z.string().min(1).max(64) }).strict();

/**
 * POST `{ key }`: remove exactly what the preview with that key showed. If the rows found now
 * differ, nothing is removed and the answer is 409. Platform admins only, never a workspace's
 * Super Admin.
 */
export async function POST(request: Request) {
  try {
    const user = await requirePlatformAdmin(request);
    const { key } = bodySchema.parse(await request.json().catch(() => ({})));
    return apiOk({ removed: await removeDemoLeftovers(user.id, key) });
  } catch (error) {
    if (error instanceof DemoLeftoversChanged) return apiError(error.message, error.status);
    return fromError(error);
  }
}
