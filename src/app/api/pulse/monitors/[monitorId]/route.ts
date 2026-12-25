import { NextRequest } from "next/server";
import { z } from "zod";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { deleteMonitor, updateMonitor } from "@/server/pulse-agents/monitor";
import { MAX_DIGEST_RECIPIENTS } from "@/server/pulse-agents/monitor-digest";
import { assertCan, assertInternal, canGenerateAi, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  frequency: z.enum(["DAILY", "WEEKLY", "OFF"]).optional(),
  isActive: z.boolean().optional(),
  alertThreshold: z.number().int().min(1).max(50).optional(),
  digestEmails: z.array(z.string().trim().email()).max(MAX_DIGEST_RECIPIENTS).optional(),
});

function appUrl(request: NextRequest): string {
  const host = request.headers.get("host") ?? "";
  const proto = request.headers.get("x-forwarded-proto") ?? "https";
  return `${proto}://${host}`;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ monitorId: string }> },
) {
  try {
    // Gated like creating one: this route now also sets who Gitwork emails every week.
    const user = await getEffectiveUserOrNull(request);
    assertInternal(user);
    assertCan(user, canManagePulse, "update Pulse monitors");
    const { monitorId } = await params;
    const body = patchSchema.parse(await request.json());
    // Turning one on, or changing how often it runs, needs what setting one up does. Turning it off never does.
    if (body.isActive === true || (body.frequency && body.frequency !== "OFF")) assertCan(user, canGenerateAi, "set up scans that run on a schedule");
    const monitor = await updateMonitor(await workspaceIdForRequest(request), monitorId, body, appUrl(request));
    if (!monitor) return apiError("Monitor not found.", 404);
    return apiOk({ monitor });
  } catch (error) {
    return fromError(error);
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ monitorId: string }> },
) {
  try {
    const user = await getEffectiveUserOrNull(_request);
    assertInternal(user);
    assertCan(user, canManagePulse, "delete Pulse monitors");
    const { monitorId } = await params;
    await deleteMonitor(await workspaceIdForRequest(_request), monitorId);
    return apiOk({ deleted: true });
  } catch (error) {
    return fromError(error);
  }
}
