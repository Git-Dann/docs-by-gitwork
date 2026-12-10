/**
 * Per-user Google OAuth helper. Returns an authenticated OAuth2 client for the *signed-in
 * user*, never a workspace-shared token.
 *
 * Use this for personal dashboard widgets (Calendar, Gmail, Meeting summary) — anywhere
 * the data must scope to the current user. Shared workspace flows (cron sync, Care Gmail
 * ingest) should keep using `Workspace.googleOAuthRefreshToken` because they need a single
 * stable account, not per-user.
 *
 * Two Google clients (CLAUDE.md §273). Someone whose workspace is Gitwork's uses Gitwork's own
 * client and `User.googleOAuthRefreshToken`, exactly as before. Anyone else uses the business
 * client and `User.googleBusinessRefreshToken` once they have clicked Connect Google; until then
 * a token they already hold from Gitwork's client still works with Gitwork's client. A caller that
 * needs a restricted scope (Gmail, reading Drive) names it, and a business user who wasn't granted
 * it gets `not_available` rather than an error from Google.
 */

import { google } from "googleapis";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { findHomeMembership } from "@/server/auth/home-membership";
import { isGitworkWorkspace } from "@/server/workspaces/home";
import { businessGoogleClient, hasGoogleScope, type GoogleFeatureScope } from "@/server/google-business-oauth";

export type UserGoogleAuthResult =
  | { ok: true; client: InstanceType<typeof google.auth.OAuth2>; email: string | null; via: "gitwork" | "business" }
  | { ok: false; reason: "not_authenticated" | "not_connected" | "server_misconfigured" | "not_available" };

export async function getUserGoogleAuth(opts: { needs?: GoogleFeatureScope[] } = {}): Promise<UserGoogleAuthResult> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, reason: "not_authenticated" };
  return googleAuthForUser(session.user.id, opts);
}

/** The same choice for a known user id, for callers that already resolved who is asking. */
export async function googleAuthForUser(userId: string, opts: { needs?: GoogleFeatureScope[] } = {}): Promise<UserGoogleAuthResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      googleOAuthRefreshToken: true,
      googleOAuthEmail: true,
      googleBusinessRefreshToken: true,
      googleBusinessEmail: true,
      googleBusinessScopes: true,
    },
  });

  const home = await findHomeMembership(userId);
  const gitwork = !home || (await isGitworkWorkspace(home.workspaceId));
  // A business user who has connected through the business client.
  if (!gitwork && user?.googleBusinessRefreshToken) {
    if ((opts.needs ?? []).some((need) => !hasGoogleScope(user.googleBusinessScopes, need))) {
      return { ok: false, reason: "not_available" };
    }
    const client = businessGoogleClient(user.googleBusinessRefreshToken);
    if (!client) return { ok: false, reason: "server_misconfigured" };
    return { ok: true, client, email: user.googleBusinessEmail, via: "business" };
  }

  // Gitwork's client and Gitwork's token: unchanged.
  const clientId = process.env.AUTH_GOOGLE_ID ?? process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.AUTH_GOOGLE_SECRET ?? process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return { ok: false, reason: "server_misconfigured" };

  if (!user?.googleOAuthRefreshToken) return { ok: false, reason: "not_connected" };

  const client = new google.auth.OAuth2(clientId, clientSecret);
  client.setCredentials({ refresh_token: user.googleOAuthRefreshToken });

  return { ok: true, client, email: user.googleOAuthEmail, via: "gitwork" };
}

/** What a failed result should say to a person, in one line. */
export function googleAuthProblem(reason: Exclude<UserGoogleAuthResult, { ok: true }>["reason"]): string {
  if (reason === "not_available") return "This needs Google access Foundry can't ask your business for yet. It's not available yet.";
  if (reason === "server_misconfigured") return "Google isn't set up on this server.";
  return "Connect your Google account in Settings → Integrations → Google.";
}

/**
 * Build an OAuth2 client directly from a stored per-user refresh token — no session required.
 * For background jobs (e.g. the Scribe transcript cron) that act on behalf of users without a
 * request context. Returns null when the Google client env vars aren't configured.
 *
 * ⚠️ Gitwork's client only: pass it `User.googleOAuthRefreshToken`, never a business token. A
 * business token goes through `businessGoogleClient` (src/server/google-business-oauth.ts).
 */
export function googleClientForRefreshToken(
  refreshToken: string,
): InstanceType<typeof google.auth.OAuth2> | null {
  const clientId = process.env.AUTH_GOOGLE_ID ?? process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.AUTH_GOOGLE_SECRET ?? process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;

  const client = new google.auth.OAuth2(clientId, clientSecret);
  client.setCredentials({ refresh_token: refreshToken });
  return client;
}
