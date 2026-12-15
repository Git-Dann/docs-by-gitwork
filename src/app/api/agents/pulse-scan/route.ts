import { NextRequest } from "next/server";
import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { runAgentScan } from "@/server/pulse-agent";
import { assertCan, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { requestWorkspaceId } from "@/server/workspaces/scope";
import { assertWorkspaceUsable } from "@/server/workspaces/gate";
import { loadCheckPolicy } from "@/server/check-config";
import { withWorkspaceGithub } from "@/server/github-scope";

// Authenticated agent endpoint — NOT in PUBLIC_API_PATHS, so middleware gates it (the env
// API_KEY, a workspace API key, a session or the iOS app's token). Lets AI coding tools and
// CI (scripts/pulse-gate.mjs) request a Pulse scan and get a compact verdict. SSRF-guarded +
// AI-free inside runAgentScan. Synchronous lite scan (~15–30s); bounded by maxDuration.
//
// §368: it runs as the CALLER'S business, the way the browser's scan does. The caller is resolved
// like every other route (a workspace key acts as its creator, inside its own workspace; the env
// API_KEY, with no person behind it, is Gitwork). Then: Pulse is checked as a module (in
// src/lib/workspace-modules.ts, so middleware and requireAuthedUser refuse a business without it),
// a person needs pulse.manage, and the workspace gate refuses a suspended or read-only business
// (a scan costs compute, so it counts as a write). The scan reads that business's own GitHub
// token (§353) and check settings, and persists nothing.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const bodySchema = z.object({
  url: z.string().url(),
  targetMarkets: z.array(z.string().trim().min(1).max(16)).max(30).optional(),
  // Unrecognised ids fall back to the default policy rather than erroring — but
  // the verdict always names the policy it actually used, so a typo shows up as
  // the wrong bar in the output instead of a silently different one.
  gatePolicyId: z.string().trim().min(1).max(64).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const caller = await getEffectiveUserOrNull(request);
    assertCan(caller, canManagePulse, "run Pulse scans");
    const workspaceId = await requestWorkspaceId(caller);
    await assertWorkspaceUsable(workspaceId, { use: "write" });
    const body = bodySchema.parse(await request.json());
    const checkPolicy = await loadCheckPolicy(workspaceId);
    const verdict = await withWorkspaceGithub(workspaceId, () =>
      runAgentScan({
        url: body.url,
        targetMarkets: body.targetMarkets,
        gatePolicyId: body.gatePolicyId,
        checkPolicy,
      }),
    );
    return apiOk({ verdict });
  } catch (error) {
    return fromError(error);
  }
}
