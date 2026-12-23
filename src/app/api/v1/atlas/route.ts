import { application, body } from "@/server/dispatch/atlas";
import { json } from "@/server/dispatch/local-pilot";
import { requireAuthedUser, assertInternal } from "@/server/auth/effective-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function POST(req: Request) {
  let probe = false;
  try {
    const input = await body(req);
    probe = input.action === "probe";
    const user = await requireAuthedUser(req);
    assertInternal(user);
    return await application(req, input, user);
  } catch {
    // Optional navigation discovery never returns records or a reason for denial.
    return probe ? json({ state: "unavailable" }) : json({ error: "Work read unavailable" }, 403);
  }
}
