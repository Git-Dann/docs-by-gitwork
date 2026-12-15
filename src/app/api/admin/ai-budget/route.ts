/**
 * GET /api/admin/ai-budget → the AI budget for the sidebar's AI spend card (§159): spent (from
 * Anthropic's billing when an Admin key is connected, else Foundry's estimate) against the budget
 * set in Dispatch → Settings, and whether its hard stop has paused the business's AI (§376).
 * Super Admins only.
 */

import { apiOk, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { budgetStatus } from "@/server/dispatch/assistant/budget";
import { resolveDispatchConfig } from "@/server/dispatch/config";
import { stopApplies } from "@/server/ai-budget-gate";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    // The role is read from the database (requireAuthedUser), never the token.
    const user = await requireAuthedUser(request);
    assertSuperAdmin(user);
    const [status, ws] = await Promise.all([
      budgetStatus(user.workspaceId),
      prisma.workspace.findUnique({ where: { id: user.workspaceId }, select: { dispatchConfig: true } }),
    ]);
    const hardStop = resolveDispatchConfig(ws?.dispatchConfig).budgetHardStop;
    return apiOk({ ...status, hardStopInForce: stopApplies(hardStop, status.spentUsd, status.budgetUsd) });
  } catch (e) {
    return fromError(e);
  }
}
