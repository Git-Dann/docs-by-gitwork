/**
 * The client clicked "Connect Jira" on their connect link (CLAUDE.md §192). Sends them to
 * Atlassian's approval screen, and ties the approval to this browser with a short-lived cookie.
 */
import { NextRequest, NextResponse } from "next/server";
import { IntegrationError, startJiraApproval } from "@/server/integrations/connections";
import { CONNECT_COOKIE, CONNECT_COOKIE_PATH } from "@/server/integrations/connect-cookie";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  try {
    const url = await startJiraApproval(token);
    const res = NextResponse.redirect(url);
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
    const message = err instanceof IntegrationError ? err.message : "Couldn't start the Jira approval.";
    return NextResponse.redirect(new URL(`/connect/${encodeURIComponent(token)}?error=${encodeURIComponent(message)}`, req.url));
  }
}
