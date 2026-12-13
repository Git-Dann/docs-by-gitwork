import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { assertAssistantAvailable } from "@/server/dispatch/assistant/access-gate";
import { runTest } from "@/server/dispatch/tuning-config";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * POST { on: "draft" | "live" } — ask Dispatch this test question now, as you, and check the
 * answer. One question per call, so the page can show each result as it lands.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    await assertAssistantAvailable(user);
    const { id } = await params;
    const { on } = z.object({ on: z.enum(["draft", "live"]).default("draft") }).strict().parse(await req.json().catch(() => ({})));
    const test = await runTest(user, id, on);
    if (!test) return apiError("That test question doesn't exist.", 404);
    return apiOk({ test });
  } catch (err) {
    return fromError(err);
  }
}
