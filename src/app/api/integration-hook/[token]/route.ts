/**
 * A client's tool telling us something changed (CLAUDE.md §470). Answered at once, since most of
 * them give up on an address that takes more than a few seconds, and looked at afterwards.
 * GET (and so HEAD) says whether the address is in use, which Trello asks before using it.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { hookInUse, HOOK_MAX_BYTES, receiveHook } from "@/server/integrations/hooks";
import { syncWaiting } from "@/server/integrations/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Params = { params: Promise<{ token: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { token } = await params;
  return new NextResponse(null, { status: (await hookInUse(token)) ? 200 : 410 });
}

export async function POST(req: NextRequest, { params }: Params) {
  const { token } = await params;
  if (Number(req.headers.get("content-length") ?? 0) > HOOK_MAX_BYTES) return new NextResponse(null, { status: 413 });
  const body = await req.text();
  if (Buffer.byteLength(body) > HOOK_MAX_BYTES) return new NextResponse(null, { status: 413 });
  const { status, body: answer, headers, look } = await receiveHook(token, req.headers, body);
  if (look.length) {
    after(async () => {
      for (const id of look) {
        try {
          await syncWaiting(id);
        } catch (err) {
          console.error("[integrations] sync after a notification failed", { id, error: (err as Error).message });
        }
      }
    });
  }
  return answer ? NextResponse.json(answer, { status, headers }) : new NextResponse(null, { status, headers });
}
