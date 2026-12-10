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
import type { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { findHomeMembership } from "@/server/auth/home-membership";
import { isGitworkWorkspace } from "@/server/workspaces/home";
import { businessGoogleClient, hasGoogleScope, type GoogleFeatureScope } from "@/server/google-business-oauth";

export type UserGoogleAuthFailure = {
  ok: false;
  reason: "not_authenticated" | "not_connected" | "server_misconfigured" | "not_available";
  /** True when the person is at a business other than Gitwork, so a reader can say "Connect Google" rather than Gitwork's "sign out and back in". */
  business?: boolean;
};

export type UserGoogleAuthResult =
  | { ok: true; client: InstanceType<typeof google.auth.OAuth2>; email: string | null; via: "gitwork" | "business" }
  | UserGoogleAuthFailure;

/** The User fields the choice reads. Select these wherever a reader loads people in bulk. */
export const GOOGLE_CONNECTION_SELECT = {
  googleOAuthRefreshToken: true,
  googleOAuthEmail: true,
  googleBusinessRefreshToken: true,
  googleBusinessEmail: true,
  googleBusinessScopes: true,
} as const;

export interface GoogleConnectionRow {
  googleOAuthRefreshToken: string | null;
  googleOAuthEmail?: string | null;
  googleBusinessRefreshToken?: string | null;
  googleBusinessEmail?: string | null;
  googleBusinessScopes?: string[] | null;
}

type TokenPick =
  | { via: "gitwork"; token: string; email: string | null }
  | { via: "business"; token: string; email: string | null }
  | UserGoogleAuthFailure;

/**
 * THE rule, in one place (§273). `gitwork` says whose client this person is on: Gitwork's people
 * always take Gitwork's token. Anyone else takes their business token once they have connected
 * (and only if Google granted what the caller `needs`), else a token they already hold from
 * Gitwork's client, on Gitwork's client.
 */
function pickGoogleToken(row: GoogleConnectionRow | null | undefined, gitwork: boolean, needs: readonly GoogleFeatureScope[]): TokenPick {
  if (!gitwork && row?.googleBusinessRefreshToken) {
    if (needs.some((need) => !hasGoogleScope(row.googleBusinessScopes ?? [], need))) {
      return { ok: false, reason: "not_available", business: true };
    }
    return { via: "business", token: row.googleBusinessRefreshToken, email: row.googleBusinessEmail ?? null };
  }
  if (!row?.googleOAuthRefreshToken) return { ok: false, reason: "not_connected", business: !gitwork };
  return { via: "gitwork", token: row.googleOAuthRefreshToken, email: row.googleOAuthEmail ?? null };
}

/** Would this person's Google work for `needs`? No client is built and no env is read: for lists of who is connected. */
export function googleConnectionUsable(
  row: GoogleConnectionRow | null | undefined,
  opts: { gitwork: boolean; needs?: readonly GoogleFeatureScope[] },
): boolean {
  return !("ok" in pickGoogleToken(row, opts.gitwork, opts.needs ?? []));
}

/**
 * The OAuth2 client for a user row already loaded, for readers that load people in bulk (a
 * workspace's calendars, its CRM mailboxes, its Drive backup). `gitwork` is whether the workspace
 * being read is Gitwork's. For Gitwork this is exactly `googleClientForRefreshToken(googleOAuthRefreshToken)`.
 */
export function googleAuthFromRow(
  row: GoogleConnectionRow | null | undefined,
  opts: { gitwork: boolean; needs?: readonly GoogleFeatureScope[] },
): UserGoogleAuthResult {
  const pick = pickGoogleToken(row, opts.gitwork, opts.needs ?? []);
  if ("ok" in pick) return pick;
  if (pick.via === "business") {
    const client = businessGoogleClient(pick.token);
    if (!client) return { ok: false, reason: "server_misconfigured", business: true };
    return { ok: true, client, email: pick.email, via: "business" };
  }
  const client = googleClientForRefreshToken(pick.token);
  if (!client) return { ok: false, reason: "server_misconfigured", business: !opts.gitwork };
  return { ok: true, client, email: pick.email, via: "gitwork" };
}

/**
 * Prisma filter for "has Google connected" in a workspace's queries. Gitwork's is today's filter,
 * unchanged; another business also counts its people's business tokens (scopes are checked after,
 * with `googleConnectionUsable`).
 */
export function googleConnectedWhere(gitwork: boolean): Prisma.UserWhereInput {
  return gitwork
    ? { googleOAuthRefreshToken: { not: null } }
    : { OR: [{ googleBusinessRefreshToken: { not: null } }, { googleOAuthRefreshToken: { not: null } }] };
}

/** What a reader should say when Google isn't usable: Gitwork's own words for Gitwork, the §273 ones for a business. */
export function googleProblemFor(failure: UserGoogleAuthFailure, gitworkWords: string): string {
  return failure.business ? googleAuthProblem(failure.reason) : gitworkWords;
}

export async function getUserGoogleAuth(opts: { needs?: GoogleFeatureScope[] } = {}): Promise<UserGoogleAuthResult> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, reason: "not_authenticated" };
  return googleAuthForUser(session.user.id, opts);
}

/** The same choice for a known user id, for callers that already resolved who is asking. */
export async function googleAuthForUser(userId: string, opts: { needs?: GoogleFeatureScope[] } = {}): Promise<UserGoogleAuthResult> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: GOOGLE_CONNECTION_SELECT });

  const home = await findHomeMembership(userId);
  const gitwork = !home || (await isGitworkWorkspace(home.workspaceId));
  // A business user who has connected through the business client.
  if (!gitwork && user?.googleBusinessRefreshToken) return googleAuthFromRow(user, { gitwork, needs: opts.needs });

  // Gitwork's client and Gitwork's token: unchanged.
  const clientId = process.env.AUTH_GOOGLE_ID ?? process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.AUTH_GOOGLE_SECRET ?? process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return { ok: false, reason: "server_misconfigured", business: !gitwork };

  if (!user?.googleOAuthRefreshToken) return { ok: false, reason: "not_connected", business: !gitwork };

  const client = new google.auth.OAuth2(clientId, clientSecret);
  client.setCredentials({ refresh_token: user.googleOAuthRefreshToken });

  return { ok: true, client, email: user.googleOAuthEmail, via: "gitwork" };
}

/** What a failed result should say to a person, in one line. */
export function googleAuthProblem(reason: UserGoogleAuthFailure["reason"]): string {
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
