// Shared plumbing for the /api/os/v1 route handlers: bearer auth, and turning OsIngestError
// into the contract's { error } body with its status.

import { apiError, fromError } from "@/lib/api-response";
import { validateOsBearer, type OsActor } from "@/server/os/auth";
import { OsIngestError } from "@/server/os/ingest";

export async function withOsActor(request: Request, run: (actor: OsActor) => Promise<Response>): Promise<Response> {
  try {
    const actor = await validateOsBearer(request);
    if (!actor) {
      const res = apiError("Sign in to Foundry again on the phone.", 401);
      res.headers.set("WWW-Authenticate", 'Bearer realm="Foundry OS", error="invalid_token"');
      return res;
    }
    return await run(actor);
  } catch (error) {
    if (error instanceof OsIngestError) return apiError(error.message, error.status);
    return fromError(error);
  }
}
