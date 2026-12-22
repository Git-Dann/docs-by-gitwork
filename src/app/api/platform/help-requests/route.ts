/**
 * Platform → Support: every business's help requests (CLAUDE.md §420).
 *
 *   GET   ?status=OPEN|WAITING|DONE&workspaceId=…   → the list
 *   GET   ?id=…                                    → one request and its conversation
 *   POST  { requestId, body, status? }             → reply (emails the person who asked;
 *                                                    Waiting on them unless a status is given)
 *   PATCH { requestId, status }                    → change its status
 *
 * Platform admins only; audited in the business's own log.
 */

import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { getHelpThreadForPlatform, HELP_STATUSES, listAllHelpRequests, replyAsPlatform, setHelpStatus } from "@/server/help/requests";

export const dynamic = "force-dynamic";

const status = z.enum(HELP_STATUSES);
const replySchema = z.object({ requestId: z.string().min(1).max(64), body: z.string().max(20_000), status: status.optional() }).strict();
const statusSchema = z.object({ requestId: z.string().min(1).max(64), status }).strict();

export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    const q = new URL(request.url).searchParams;
    const id = q.get("id");
    if (id) return apiOk({ request: await getHelpThreadForPlatform(id) });
    const parsed = status.safeParse(q.get("status"));
    return apiOk({
      requests: await listAllHelpRequests({ status: parsed.success ? parsed.data : null, workspaceId: q.get("workspaceId") || null }),
    });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requirePlatformAdmin(request);
    const input = replySchema.parse(await request.json());
    return apiOk({ request: await replyAsPlatform(actor.id, input.requestId, input.body, input.status) });
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await requirePlatformAdmin(request);
    const input = statusSchema.parse(await request.json());
    return apiOk({ request: await setHelpStatus(actor.id, input.requestId, input.status) });
  } catch (error) {
    return fromError(error);
  }
}
