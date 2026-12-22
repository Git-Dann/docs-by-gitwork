/**
 * POST /api/workspace/deletion { confirmSlug } — a business's own Super Admin asks for it to be
 * deleted (CLAUDE.md §420). It is suspended at once, its subscription cancelled, and its owner
 * emailed a link to download everything; it is deleted after 30 days unless Foundry support
 * restores it first. Never Gitwork's own workspace, never Demo Co, never from a support view.
 */

import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { ForbiddenError, assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { requestWorkspaceDeletion } from "@/server/platform/deletion";

export const dynamic = "force-dynamic";

const schema = z.object({ confirmSlug: z.string().trim().min(1).max(80) }).strict();

export async function POST(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    assertSuperAdmin(user);
    if (user.supportGrantId || user.previewedBy) throw new ForbiddenError("Only the business's own Super Admin can do this.");
    const { confirmSlug } = schema.parse(await request.json());
    return apiOk(await requestWorkspaceDeletion(user, user.workspaceId, confirmSlug, "business"));
  } catch (error) {
    return fromError(error);
  }
}
