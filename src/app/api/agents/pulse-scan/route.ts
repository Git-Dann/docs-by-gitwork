import { NextRequest } from "next/server";
import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { runAgentScan } from "@/server/pulse-agent";
import { assertCan, canManagePulse, canSeeAllClients, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { canViewPulseScan } from "@/server/pulse";
import { projectViewer } from "@/server/pulse-project-access";
import { assignedClientIds } from "@/server/tasks";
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
export const maxDuration = 300;

const bodySchema = z.object({
  /** The site. Optional when `githubRepo` is given: then only the code is read. */
  url: z.string().url().optional(),
  /** owner/repo of the code. With `url` both are scanned, and one verdict covers them. */
  githubRepo: z.string().trim().min(3).max(200).optional(),
  targetMarkets: z.array(z.string().trim().min(1).max(16)).max(30).optional(),
  // Unrecognised ids fall back to the default policy rather than erroring — but
  // the verdict always names the policy it actually used, so a typo shows up as
  // the wrong bar in the output instead of a silently different one.
  gatePolicyId: z.string().trim().min(1).max(64).optional(),
  /** Also say what changed since the last stored scan of this site or owner/repo (§476). */
  compareTo: z.string().trim().min(3).max(2_000).optional(),
}).refine((b) => b.url || b.githubRepo, { message: "Say what to scan: url, githubRepo, or both." });

/**
 * A comparing scan opens the page in a browser and can take a couple of minutes, longer than a
 * proxy keeps a silent connection. JSON may start with spaces, so one is sent every few seconds
 * and the answer follows. The status has gone by then: a failure arrives as `{ error }`.
 */
function streamJson(work: Promise<unknown>): Response {
  const enc = new TextEncoder();
  let beat: ReturnType<typeof setInterval> | undefined;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (s: string) => { try { controller.enqueue(enc.encode(s)); } catch { /* the caller hung up */ } };
      send(" ");
      beat = setInterval(() => send(" "), 10_000);
      const answer = await work.catch(async (e) => (await fromError(e).json()) as unknown);
      clearInterval(beat);
      send(JSON.stringify(answer));
      try { controller.close(); } catch { /* already closed */ }
    },
    cancel() { clearInterval(beat); },
  });
  return new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}

export async function POST(request: NextRequest) {
  try {
    const caller = await getEffectiveUserOrNull(request);
    assertCan(caller, canManagePulse, "run Pulse scans");
    const workspaceId = await requestWorkspaceId(caller);
    await assertWorkspaceUsable(workspaceId, { use: "write" });
    const body = bodySchema.parse(await request.json());
    const checkPolicy = await loadCheckPolicy(workspaceId);
    const viewer = await projectViewer(caller);
    const run = withWorkspaceGithub(workspaceId, () =>
      runAgentScan({
        url: body.url,
        githubRepo: body.githubRepo,
        targetMarkets: body.targetMarkets,
        gatePolicyId: body.gatePolicyId,
        checkPolicy,
        compare: body.compareTo ? { workspaceId, target: body.compareTo, viewer, canSee: caller && !canSeeAllClients(caller) ? (id) => canViewPulseScan(caller, id, () => assignedClientIds(caller)) : undefined } : undefined,
      }),
    );
    if (body.compareTo) return streamJson(run.then((verdict) => ({ verdict })));
    return apiOk({ verdict: await run });
  } catch (error) {
    return fromError(error);
  }
}
