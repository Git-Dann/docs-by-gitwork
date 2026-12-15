// Shared plumbing for the /api/os/v1 route handlers: bearer auth, and turning OsIngestError
// into the contract's { error } body with its status.

import { apiError, fromError } from "@/lib/api-response";
import { validateOsBearer, type OsActor } from "@/server/os/auth";
import { OsIngestError } from "@/server/os/ingest";
import { isWorker } from "@/server/os/worker";
import { validateHostBearer, type AgentHostActor } from "@/server/os/agent";
import { assertRequestUsable, loadWorkspaceGateState } from "@/server/workspaces/gate";

export async function withOsActor(request: Request, run: (actor: OsActor) => Promise<Response>): Promise<Response> {
  try {
    const actor = await validateOsBearer(request);
    if (!actor) {
      const res = apiError("Sign in to Foundry again on the phone.", 401);
      res.headers.set("WWW-Authenticate", 'Bearer realm="Foundry OS", error="invalid_token"');
      return res;
    }
    // The workspace gate (§368), as for the iOS app: suspended refuses everything, read-only
    // refuses writes (an upload included). Its message names no billing link (App Store 3.1.1).
    assertRequestUsable(request, await loadWorkspaceGateState(actor.workspaceId), true);
    return await run(actor);
  } catch (error) {
    if (error instanceof OsIngestError) return apiError(error.message, error.status);
    return fromError(error);
  }
}

/** The transcription worker's routes: the shared OS_WORKER_SECRET, never a person's token. */
export async function withOsWorker(request: Request, run: () => Promise<Response>): Promise<Response> {
  try {
    if (!isWorker(request)) return apiError("Unauthorised.", 401);
    return await run();
  } catch (error) {
    if (error instanceof OsIngestError) return apiError(error.message, error.status);
    return fromError(error);
  }
}

/** Agent-host routes: a per-host token issued from the phone (src/server/os/agent.ts). */
export async function withAgentHost(request: Request, run: (host: AgentHostActor) => Promise<Response>): Promise<Response> {
  try {
    const host = await validateHostBearer(request);
    if (!host) return apiError("Unknown or revoked host token.", 401);
    return await run(host);
  } catch (error) {
    if (error instanceof OsIngestError) return apiError(error.message, error.status);
    return fromError(error);
  }
}
