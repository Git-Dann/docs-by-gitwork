/**
 * Atlassian's redirect back after the client approves (or declines) access (CLAUDE.md §192).
 * Must match the callback URL registered on the Atlassian app exactly.
 */
import { NextRequest, NextResponse } from "next/server";
import { IntegrationError, completeJiraApproval } from "@/server/integrations/connections";
import { CONNECT_COOKIE, CONNECT_COOKIE_PATH } from "@/server/integrations/connect-cookie";
import { JiraAuthError } from "@/server/integrations/jira/oauth";

export const dynamic = "force-dynamic";

function plain(message: string, status: number) {
  return new NextResponse(`${message}\n\nOpen your connect link from Gitwork again to start over.`, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const linkToken = req.cookies.get(CONNECT_COOKIE)?.value ?? "";
  if (!linkToken) return plain("This approval didn't start in this browser, or it took longer than 15 minutes.", 400);
  const back = (query = "") => {
    const res = NextResponse.redirect(new URL(`/connect/${encodeURIComponent(linkToken)}${query}`, req.url));
    res.cookies.set(CONNECT_COOKIE, "", { path: CONNECT_COOKIE_PATH, maxAge: 0 });
    return res;
  };

  const declined = url.searchParams.get("error");
  if (declined) return back(`?error=${encodeURIComponent(declined === "access_denied" ? "Access wasn't approved in Jira." : "Jira didn't approve the connection.")}`);

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) return back(`?error=${encodeURIComponent("Jira's reply was missing its approval code.")}`);
  try {
    await completeJiraApproval({ state, code, linkToken });
    return back();
  } catch (err) {
    const message = err instanceof IntegrationError || err instanceof JiraAuthError ? err.message : "Couldn't finish connecting to Jira.";
    if (!(err instanceof IntegrationError)) console.error("[integrations] jira callback failed", { error: (err as Error).message });
    return back(`?error=${encodeURIComponent(message)}`);
  }
}
