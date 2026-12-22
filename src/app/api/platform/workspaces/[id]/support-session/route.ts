/**
 * POST /api/platform/workspaces/[id]/support-session — open a read-only support view of a
 * business that has given support access (CLAUDE.md §420). Sets the signed, httpOnly support
 * cookie; the browser then opens /app as that business. Refused with no live grant, for a
 * suspended business, and always for Gitwork's own workspace. Platform admins only; logged in
 * the business's own audit log as `support.access.started`.
 */

import { NextResponse } from "next/server";
import { fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { startSupportView } from "@/server/support-access/session";
import { SUPPORT_COOKIE } from "@/lib/support-access";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatformAdmin(request);
    if (actor.supportGrantId) return NextResponse.json({ error: "Leave the support view you're in first." }, { status: 409 });
    const { id } = await params;
    const view = await startSupportView(actor, id);
    const res = NextResponse.json({ expiresAt: view.expiresAt.toISOString(), redirect: "/app" });
    res.cookies.set(SUPPORT_COOKIE, view.token, view.cookie);
    return res;
  } catch (error) {
    return fromError(error);
  }
}
