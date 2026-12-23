/**
 * Atlassian's redirect back after the client approves (or declines) access (CLAUDE.md §193).
 * Must match the callback URL registered on the Atlassian app exactly.
 */
import { NextRequest, NextResponse } from "next/server";
import { IntegrationError, completeJiraApproval } from "@/server/integrations/connections";
import { CONNECT_COOKIE, CONNECT_COOKIE_PATH } from "@/server/integrations/connect-cookie";
import { JiraAuthError } from "@/server/integrations/jira/oauth";
import { connectPageUrl } from "@/server/integrations/urls";

export const dynamic = "force-dynamic";

function plain(message: string, status: number) {
  return new NextResponse(`${message}\n\nOpen your connect link again to start over.`, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const linkToken = req.cookies.get(CONNECT_COOKIE)?.value ?? "";
  if (!linkToken) return plain("This approval didn't start in this browser, or it took longer than 15 minutes.", 400);
  const back = (error?: string) => {
    const res = NextResponse.redirect(connectPageUrl(linkToken, error));
    res.cookies.set(CONNECT_COOKIE, "", { path: CONNECT_COOKIE_PATH, maxAge: 0 });
    return res;
  };

  const declined = searchParams.get("error");
  if (declined) return back(declined === "access_denied" ? "Access wasn't approved." : "The connection wasn't approved.");

  const code = searchParams.get("code");
  const state = searchParams.get("state");
  if (!code || !state) return back("The reply was missing its approval code.");
  try {
    await completeJiraApproval({ state, code, linkToken });
    return back();
  } catch (err) {
    if (!(err instanceof IntegrationError)) console.error("[integrations] jira callback failed", { error: (err as Error).message });
    return back(err instanceof IntegrationError || err instanceof JiraAuthError ? err.message : "Couldn't finish connecting.");
  }
}
