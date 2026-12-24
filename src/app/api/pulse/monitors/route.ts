import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { listMonitors, createMonitor } from "@/server/pulse-agents/monitor";
import { assertCan, assertInternal, canGenerateAi, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { assertClientAccess } from "@/server/client-assignments";
import { withoutTracking } from "@/lib/pulse-clean-url";
import { z } from "zod";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

const createMonitorSchema = z.object({
  projectName:     z.string().min(1).max(200),
  inputType:       z.enum(["URL", "GITHUB_REPO", "FREE_TEXT"]),
  inputUrl:        z.string().url().transform(withoutTracking).optional(),
  inputGithubRepo: z.string().optional(),
  clientId:        z.string().cuid().optional(),
  alertThreshold:  z.number().int().min(1).max(50).optional(),
  frequency:       z.enum(["DAILY", "WEEKLY", "OFF"]).optional(),
});

function appUrl(request: NextRequest): string {
  const host = request.headers.get("host") ?? "";
  const proto = request.headers.get("x-forwarded-proto") ?? "https";
  return `${proto}://${host}`;
}

export async function GET(request: NextRequest) {
  try {
    // Each monitor carries its webhook secret and the client addresses its weekly email
    // goes to, so the list is for people who can manage Pulse, as creating one is.
    // Never for a guest, who holds that permission for their own scans (§468).
    const user = await getEffectiveUserOrNull(request);
    assertInternal(user);
    assertCan(user, canManagePulse, "view Pulse monitors");
    const monitors = await listMonitors(await workspaceIdForRequest(request), appUrl(request));
    return apiOk({ monitors });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getEffectiveUserOrNull(request);
    // A monitor starts a paid scan every night, so setting one up needs what running one does.
    assertInternal(user);
    assertCan(user, canManagePulse, "create Pulse monitors");
    assertCan(user, canGenerateAi, "set up scans that run on a schedule");
    const body = createMonitorSchema.parse(await request.json());
    // The client comes in the body, so it is checked, as it is for a scan.
    if (body.clientId) await assertClientAccess(user, body.clientId);
    const monitor = await createMonitor(await workspaceIdForRequest(request), body, appUrl(request));
    return apiOk({ monitor }, { status: 201 });
  } catch (error) {
    return fromError(error);
  }
}
