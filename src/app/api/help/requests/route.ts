/**
 * "Get help" from inside a business (CLAUDE.md §420).
 *
 *   GET             → the caller's requests (an Admin sees all of the business's)
 *   GET  ?id=…      → one request and its conversation
 *   POST { subject, body }       → ask
 *   POST { requestId, body }     → reply to one
 *
 * Never Gitwork's own workspace, never from a support view (refused in the module). Works in a
 * read-only business too (src/lib/billing-rules.ts READ_ONLY_ALLOWED_WRITE_PREFIXES).
 */

import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { createHelpRequest, getMyHelpThread, listMyHelpRequests, replyAsBusiness } from "@/server/help/requests";

export const dynamic = "force-dynamic";

const schema = z.union([
  z.object({ requestId: z.string().min(1).max(64), body: z.string().max(20_000) }).strict(),
  z.object({ subject: z.string().max(1_000), body: z.string().max(20_000) }).strict(),
]);

export async function GET(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    const id = new URL(request.url).searchParams.get("id");
    if (id) return apiOk({ request: await getMyHelpThread(user, id) });
    return apiOk({ requests: await listMyHelpRequests(user) });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    const input = schema.parse(await request.json());
    if ("requestId" in input) return apiOk({ request: await replyAsBusiness(user, input.requestId, input.body) });
    return apiOk({ request: await createHelpRequest(user, input) }, { status: 201 });
  } catch (error) {
    return fromError(error);
  }
}
