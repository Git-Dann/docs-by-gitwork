/**
 * /api/integrations/github — a business's own GitHub token (CLAUDE.md §273, docs/setup/github.md).
 *
 * POST { token } — "Save & check": GitHub must accept the token (GET /user) before it is stored,
 *   encrypted, for this workspace only. Answers with the login and how many repos it can see.
 * DELETE — "Disconnect": the stored token is dropped.
 * Admin+. Gitwork reads GitHub with the server's token and is refused here.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertAtLeastAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { GithubTokenError, disconnectGithub, saveGithubToken } from "@/server/github-connection";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ token: z.string().trim().min(1).max(400) });

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthedUser(req);
    assertAtLeastAdmin(user);
    const { token } = bodySchema.parse(await req.json());
    try {
      const checked = await saveGithubToken({ workspaceId: user.workspaceId, actorId: user.id, token });
      return apiOk(checked);
    } catch (err) {
      if (err instanceof GithubTokenError) return apiError(err.message, 400);
      throw err;
    }
  } catch (error) {
    return fromError(error);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await requireAuthedUser(req);
    assertAtLeastAdmin(user);
    await disconnectGithub(user.workspaceId, user.id);
    return apiOk({ disconnected: true });
  } catch (error) {
    return fromError(error);
  }
}
