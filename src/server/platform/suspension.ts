/**
 * Suspend a business, or lift its suspension, from the Platform console (CLAUDE.md §368).
 *
 * A suspended business is refused everywhere the workspace gate applies
 * (src/server/workspaces/gate.ts): the browser, the iOS app, workspace API keys, the MCP, Slack,
 * Dispatch and the Pulse agent route. Its members see "This business is suspended" instead of the
 * app, and its scheduled jobs skip it. Nothing is deleted: lifting it puts everything back.
 *
 * Gitwork's workspace is refused outright, and Demo Co needs confirming (src/lib/workspace-gate.ts
 * `planSuspension`, which the demo console applies too). Every change is audited in the business's
 * own audit log, with the reason, so Platform → Activity shows who did it and why.
 *
 * Every caller must have passed requirePlatformAdmin; nothing here checks it again.
 */

import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { SuspensionInputError, planSuspension, type SuspensionInput } from "@/lib/workspace-gate";
import { getPlatformWorkspace } from "@/server/platform/workspaces";
import type { PlatformWorkspace } from "@/lib/platform-types";

export { SuspensionInputError } from "@/lib/workspace-gate";

export async function setWorkspaceSuspension(
  actorId: string,
  workspaceId: string,
  input: SuspensionInput,
  now: Date = new Date(),
): Promise<PlatformWorkspace> {
  const current = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, slug: true, isDemo: true, suspendedAt: true, suspendedReason: true, deletionRequestedAt: true },
  });
  if (!current) throw Object.assign(new Error("Business not found"), { status: 404 });
  // A business waiting to be deleted (§420) stays suspended until it is restored, which also
  // takes it off the purge list. Lifting the suspension alone would leave it working until the
  // purge deleted it.
  if (!input.suspend && current.deletionRequestedAt) {
    throw new SuspensionInputError("This business is waiting to be deleted. Restore it instead.");
  }

  const plan = planSuspension(current, input);
  if (plan.changed) {
    const suspendedAt = input.suspend ? now : null;
    await prisma.workspace.update({
      where: { id: workspaceId },
      data: { suspendedAt, suspendedReason: plan.suspendedReason },
    });
    await recordAuditEntry({
      workspaceId,
      actorId,
      action: input.suspend ? "platform.workspace.suspended" : "platform.workspace.unsuspended",
      target: `workspace.${current.slug}`,
      before: { suspendedAt: current.suspendedAt?.toISOString() ?? null, suspendedReason: current.suspendedReason },
      after: { suspendedAt: suspendedAt?.toISOString() ?? null, suspendedReason: plan.suspendedReason },
    });
  }
  return (await getPlatformWorkspace(workspaceId))!;
}
