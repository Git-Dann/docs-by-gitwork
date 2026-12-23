/**
 * The client clicked Connect on their connect link (CLAUDE.md §193). Sends them to Atlassian's
 * approval screen, and ties the approval to this browser with a short-lived cookie.
 */
import { NextRequest, NextResponse } from "next/server";
import { IntegrationError, startJiraApproval } from "@/server/integrations/connections";
import { CONNECT_COOKIE, CONNECT_COOKIE_PATH } from "@/server/integrations/connect-cookie";
import { connectPageUrl } from "@/server/integrations/urls";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  try {
    const res = NextResponse.redirect(await startJiraApproval(token));
    res.cookies.set(CONNECT_COOKIE, token, {
      httpOnly: true,
      secure: true,
      // Lax, not Strict: Atlassian's redirect back is a cross-site top-level GET.
      sameSite: "lax",
      path: CONNECT_COOKIE_PATH,
      maxAge: 15 * 60,
    });
    return res;
  } catch (err) {
    return NextResponse.redirect(connectPageUrl(token, err instanceof IntegrationError ? err.message : "Couldn't start the approval."));
  }
}
