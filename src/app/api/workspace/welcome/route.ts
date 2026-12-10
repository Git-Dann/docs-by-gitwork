import { NextRequest } from "next/server";
import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import {
  addSampleClient,
  inviteFromWelcome,
  removeSampleClient,
  settleWelcome,
  welcomeState,
} from "@/server/welcome";
import { ROLE_IDS } from "@/types/auth";

/**
 * GET/POST /api/workspace/welcome — the welcome page of a new business (CLAUDE.md §274).
 * Its Super Admins only, and only while the business has `onboardingRequired`: anyone else,
 * Gitwork included, gets a 404 from requireWelcomeOwner inside each call.
 */
export const dynamic = "force-dynamic";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("sample") }).strict(),
  z.object({ action: z.literal("remove-sample") }).strict(),
  z.object({ action: z.literal("complete") }).strict(),
  z.object({ action: z.literal("dismiss") }).strict(),
  z.object({ action: z.literal("reopen") }).strict(),
  z
    .object({
      action: z.literal("invite"),
      email: z.string().trim().min(3).max(320),
      role: z.enum(ROLE_IDS).nullable().optional(),
    })
    .strict(),
]);

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuthedUser(request);
    assertSuperAdmin(user);
    return apiOk(await welcomeState(user));
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuthedUser(request);
    assertSuperAdmin(user);
    const body = actionSchema.parse(await request.json());
    switch (body.action) {
      case "sample":
        return apiOk({ client: await addSampleClient(user) }, { status: 201 });
      case "remove-sample":
        await removeSampleClient(user);
        return apiOk({ ok: true });
      case "invite":
        return apiOk(await inviteFromWelcome(user, { email: body.email, role: body.role ?? null }), { status: 201 });
      default:
        await settleWelcome(user, body.action);
        return apiOk({ ok: true });
    }
  } catch (error) {
    return fromError(error);
  }
}
