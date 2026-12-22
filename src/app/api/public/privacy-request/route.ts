import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { gpcRequested } from "@/lib/legal";
import { composeDetails, publicPrivacyRequestSchema } from "@/lib/privacy-requests";
import { assertWithinRateLimit, clientIpFrom } from "@/server/rate-limit";
import { assertValidTurnstileToken } from "@/server/pulse-lite/turnstile";
import { auditPrivacy, createPrivacyRequest } from "@/server/privacy/requests";

/**
 * POST /api/public/privacy-request — anyone asks to see, correct or delete their personal data, or
 * to opt out (CLAUDE.md §425). Public: Turnstile (when configured), a honeypot and a per-IP limit
 * guard it. Answers the same for every valid request, whether or not the email has an account,
 * so it can't be used to find out who uses Foundry. The request lands in the platform console's
 * Privacy queue (/app/platform/privacy), due in one month.
 */
export const dynamic = "force-dynamic";

const RECEIVED = { ok: true, message: "Thanks, we have your request. We answer within one month." };

export async function POST(req: NextRequest) {
  try {
    const ip = clientIpFrom(req.headers);
    await assertWithinRateLimit({
      bucket: `privacy-request:ip:${ip ?? "unknown"}`,
      max: 5,
      windowMs: 60 * 60 * 1000,
      message: "Too many requests from here. Try again in an hour, or email us.",
    });
    const body = publicPrivacyRequestSchema.parse(await req.json());
    if (body.website) return apiOk(RECEIVED);
    await assertValidTurnstileToken(body.turnstileToken, ip, process.env.TURNSTILE_SECRET_KEY ?? null);

    const account = await prisma.user.findUnique({ where: { email: body.email }, select: { id: true } });
    const made = await createPrivacyRequest({
      email: body.email,
      kind: body.kind,
      source: "FORM",
      userId: account?.id ?? null,
      details: composeDetails({ name: body.name, relationship: body.relationship, details: body.details, gpc: gpcRequested(req.headers) }),
    });
    await auditPrivacy({ workspaceId: null, actorId: null, action: "privacy.request.created", requestId: made.id, after: { kind: body.kind, source: "FORM" } });
    return apiOk(RECEIVED);
  } catch (error) {
    return fromError(error);
  }
}
