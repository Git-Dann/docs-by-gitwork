/**
 * POST /api/me/web-session { path: "/wiki/<client>?section=…" } → { url, expiresAt }
 *
 * For the iOS app: a link that opens that wiki page already signed in (CLAUDE.md §442,
 * src/server/auth/web-session-code.ts). The link works once, for a minute.
 *
 * Only the app's own token may ask. An API key must never become a browser session (it would
 * outrank what the key is for), and a browser already has one. `requireAuthedUser` has checked
 * that the person is still an active member and their business is in use.
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { wikiPathForAppSession } from "@/lib/app-web-session";
import { originFrom } from "@/lib/request-origin";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { getRequestUser } from "@/server/auth/request-user";
import { issueWebSessionCode } from "@/server/auth/web-session-code";
import { assertWithinRateLimit } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ path: z.string().max(1024) });

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuthedUser(request);
    // Set by the middleware from a verified app token, and stripped from anything a caller sends.
    if (getRequestUser(request)?.id !== user.id) return apiError("Only the Foundry app can use this.", 403);

    const nextPath = wikiPathForAppSession(bodySchema.parse(await request.json()).path);
    if (!nextPath) return apiError("That isn't a client's wiki.", 400);

    await assertWithinRateLimit({ bucket: `web-session:user:${user.id}`, max: 60, windowMs: 15 * 60 * 1000 });

    const { code, expiresAt } = await issueWebSessionCode({ userId: user.id, workspaceId: user.workspaceId, nextPath });
    const response = apiOk({
      url: `${originFrom(request)}/api/auth/web-session?code=${encodeURIComponent(code)}`,
      expiresAt: expiresAt.toISOString(),
    });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return fromError(error);
  }
}
