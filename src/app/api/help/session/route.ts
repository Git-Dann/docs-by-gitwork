/**
 * The support view's own controls (CLAUDE.md §420). The only writes a support view may make
 * (src/lib/support-access.ts SUPPORT_VIEW_WRITE_PREFIXES).
 *
 *   GET            → is a support view open, of which business, until when. A view that has
 *                    ended (expired, revoked, the business suspended) is closed here: the cookie
 *                    is cleared and `support.access.ended` logged in the business's log.
 *   POST { path }  → log a page the support view opened, once per page per five minutes
 *   DELETE         → leave the support view
 *
 * Every caller is the signed-in person themselves: the cookie is checked against them and the
 * grant on every call.
 */

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { recordSupportPageView, recordSupportViewEnded, resolveSupportView } from "@/server/support-access/session";
import { SUPPORT_COOKIE } from "@/lib/support-access";
import type { SupportSessionState } from "@/lib/business-types";

export const dynamic = "force-dynamic";

const viewSchema = z.object({ path: z.string().max(500) }).strict();

function cleared(body: SupportSessionState & { ended?: string }) {
  const res = NextResponse.json(body);
  res.cookies.set(SUPPORT_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return res;
}

export async function GET(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    const token = (await cookies()).get(SUPPORT_COOKIE)?.value ?? null;
    if (!token) return apiOk({ active: false } satisfies SupportSessionState);
    const view = await resolveSupportView(user.id, token);
    if (view?.status === "live") {
      return apiOk({ active: true, workspaceName: view.workspace.name, expiresAt: view.grant.expiresAt.toISOString() } satisfies SupportSessionState);
    }
    const reason = view?.status === "ended" ? view.reason : "invalid";
    await recordSupportViewEnded(user.id, token, reason);
    return cleared({ active: false, ended: reason });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    const { path } = viewSchema.parse(await request.json());
    const token = (await cookies()).get(SUPPORT_COOKIE)?.value ?? null;
    return apiOk({ logged: await recordSupportPageView(user.id, token, path) });
  } catch (error) {
    return fromError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    const token = (await cookies()).get(SUPPORT_COOKIE)?.value ?? null;
    if (token) await recordSupportViewEnded(user.id, token, "left");
    return cleared({ active: false });
  } catch (error) {
    return fromError(error);
  }
}
