/**
 * An automation's address (CLAUDE.md §448). POST one item or a list, as JSON or a form, and it
 * lands on the client's board. The key in the address is its sign-in (src/server/integrations/push.ts).
 * GET says it works, for the "test" button most of these tools have; it gives nothing away.
 */
import { NextRequest } from "next/server";
import { apiError, apiOk } from "@/lib/api-response";
import { integrationFailure } from "@/server/integrations/failure";
import { connectionForPush, PUSH_MAX_BYTES, receivePush } from "@/server/integrations/push";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Params = { params: Promise<{ token: string }> };
const TOO_BIG = "That's too much at once. Send up to 1 MB.";

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { token } = await params;
    await connectionForPush(token);
    return apiOk({ ok: true, send: "POST one item or a list of them: id, title, description, status, priority, due, release, url." });
  } catch (err) {
    return integrationFailure(err);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { token } = await params;
    const c = await connectionForPush(token);
    if (Number(req.headers.get("content-length") ?? 0) > PUSH_MAX_BYTES) return apiError(TOO_BIG, 413);
    const body = await req.text();
    if (Buffer.byteLength(body) > PUSH_MAX_BYTES) return apiError(TOO_BIG, 413);
    const form = (req.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded");
    return apiOk(await receivePush(c.id, body, form));
  } catch (err) {
    const res = integrationFailure(err);
    if (res.status === 503 || res.status === 429) res.headers.set("Retry-After", "60");
    return res;
  }
}
