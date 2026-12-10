import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertWithinRateLimit, clientIpFrom } from "@/server/rate-limit";
import { signupEnabled } from "@/server/billing/config";
import { completeSignup } from "@/server/billing/signup";

/**
 * POST /api/signup/verify { token, password } — finish a sign-up (CLAUDE.md §272): makes the
 * business on a free trial with its owner as Super Admin. Public: the emailed one-use token and
 * the password chosen at sign-up are the auth. The page then signs the owner in.
 */
export const dynamic = "force-dynamic";

const schema = z.object({ token: z.string().min(1).max(200), password: z.string().min(1).max(200) }).strict();

export async function POST(req: NextRequest) {
  try {
    if (!signupEnabled()) return apiError("Not found", 404);
    const ip = clientIpFrom(req.headers) ?? "unknown";
    await assertWithinRateLimit({ bucket: `signup-verify:ip:${ip}`, max: 10, windowMs: 60 * 60 * 1000 });
    const { token, password } = schema.parse(await req.json());
    const result = await completeSignup(token, password);
    if (!result.ok) return apiError(result.error, result.status);
    return apiOk({ ok: true, email: result.email });
  } catch (error) {
    return fromError(error);
  }
}
