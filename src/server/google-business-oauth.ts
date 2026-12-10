/**
 * "Connect Google" for people at other businesses (CLAUDE.md §273, docs/setup/google-oauth.md).
 *
 * Gitwork signs in with its own Google client (`google` in src/auth.ts), which asks for Gmail,
 * Calendar and Drive, and stores the refresh token on `User.googleOAuthRefreshToken`. None of that
 * changes. Everyone else connects through the SECOND client (AUTH_GOOGLE_BUSINESS_ID/_SECRET), and
 * the token lands on `User.googleBusinessRefreshToken`, encrypted. A refresh token only works with
 * the client that issued it, so the two never mix.
 *
 * Two tiers, matching Google's review:
 * - tier 1 (brand verification): sign-in, calendar.readonly, drive.file;
 * - tier 2 (restricted scopes + CASA): gmail.readonly and drive.readonly, asked for only once the
 *   server sets GOOGLE_RESTRICTED_SCOPES_APPROVED=1.
 * What Google actually granted is stored, and a feature needing a scope that wasn't granted says
 * "not available yet" (`hasGoogleScope`) instead of failing at Google.
 */

import { google } from "googleapis";
import { prisma } from "@/lib/prisma";
import { readSecret, storeSecret } from "@/server/stored-secret";
import { appBase } from "@/server/connections/oauth-state";

const G = "https://www.googleapis.com/auth/";

export const GOOGLE_SCOPES = {
  calendar: `${G}calendar.readonly`,
  driveFile: `${G}drive.file`,
  gmail: `${G}gmail.readonly`,
  driveRead: `${G}drive.readonly`,
} as const;

export const GOOGLE_TIER1_SCOPES = ["openid", "email", "profile", GOOGLE_SCOPES.calendar, GOOGLE_SCOPES.driveFile] as const;
export const GOOGLE_TIER2_SCOPES = [GOOGLE_SCOPES.gmail, GOOGLE_SCOPES.driveRead] as const;

/** A feature's need, named for what it reads. */
export type GoogleFeatureScope = "calendar" | "driveFile" | "gmail" | "driveRead";

export function businessGoogleClientConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.AUTH_GOOGLE_BUSINESS_ID?.trim() && env.AUTH_GOOGLE_BUSINESS_SECRET?.trim());
}

export function restrictedScopesApproved(env: Record<string, string | undefined> = process.env): boolean {
  return env.GOOGLE_RESTRICTED_SCOPES_APPROVED?.trim() === "1";
}

/** The scopes Connect Google asks for on this server. */
export function businessGoogleScopes(env: Record<string, string | undefined> = process.env): string[] {
  return [...GOOGLE_TIER1_SCOPES, ...(restrictedScopesApproved(env) ? GOOGLE_TIER2_SCOPES : [])];
}

export function googleBusinessRedirectUri(): string {
  return `${appBase()}/api/integrations/google/callback`;
}

export function googleBusinessAuthorizeUrl(state: string, loginHint?: string | null): string {
  const params = new URLSearchParams({
    client_id: process.env.AUTH_GOOGLE_BUSINESS_ID?.trim() ?? "",
    redirect_uri: googleBusinessRedirectUri(),
    response_type: "code",
    scope: businessGoogleScopes().join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    ...(loginHint ? { login_hint: loginHint } : {}),
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/** Trades the code for tokens with the business client. */
export async function exchangeBusinessGoogleCode(code: string): Promise<{ refreshToken: string; scopes: string[]; email: string | null }> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.AUTH_GOOGLE_BUSINESS_ID?.trim() ?? "",
      client_secret: process.env.AUTH_GOOGLE_BUSINESS_SECRET?.trim() ?? "",
      redirect_uri: googleBusinessRedirectUri(),
      grant_type: "authorization_code",
    }).toString(),
  });
  const body = (await res.json().catch(() => ({}))) as { refresh_token?: string; scope?: string; id_token?: string; error?: string };
  if (!res.ok || !body.refresh_token) throw new Error(body.error ?? "no_refresh_token");
  return { refreshToken: body.refresh_token, scopes: (body.scope ?? "").split(/\s+/).filter(Boolean), email: emailFromIdToken(body.id_token) };
}

/** The email claim of the ID token Google just handed us over TLS (no signature check needed). */
function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: string };
    return typeof payload.email === "string" ? payload.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

export async function saveBusinessGoogle(userId: string, input: { refreshToken: string; scopes: string[]; email: string | null }): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: {
      googleBusinessRefreshToken: storeSecret(input.refreshToken),
      googleBusinessScopes: input.scopes,
      googleBusinessEmail: input.email,
      googleBusinessConnectedAt: new Date(),
    },
  });
}

export async function clearBusinessGoogle(userId: string): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { googleBusinessRefreshToken: null, googleBusinessScopes: [], googleBusinessEmail: null, googleBusinessConnectedAt: null },
  });
}

/** Did Google grant what this feature needs? Sign-in scopes are always granted. */
export function hasGoogleScope(granted: readonly string[], need: GoogleFeatureScope): boolean {
  const scope = GOOGLE_SCOPES[need];
  if (granted.includes(scope)) return true;
  // drive.readonly reads everything drive.file can see; drive.file never stands in for it.
  return need === "driveFile" && granted.includes(GOOGLE_SCOPES.driveRead);
}

/** The tier a set of granted scopes amounts to, for Settings. */
export function googleTier(granted: readonly string[]): 1 | 2 {
  return hasGoogleScope(granted, "gmail") && hasGoogleScope(granted, "driveRead") ? 2 : 1;
}

/** An OAuth2 client on the BUSINESS client for a stored (encrypted) business refresh token. */
export function businessGoogleClient(storedRefreshToken: string | null | undefined): InstanceType<typeof google.auth.OAuth2> | null {
  const refreshToken = readSecret(storedRefreshToken);
  const id = process.env.AUTH_GOOGLE_BUSINESS_ID?.trim();
  const secret = process.env.AUTH_GOOGLE_BUSINESS_SECRET?.trim();
  if (!refreshToken || !id || !secret) return null;
  const client = new google.auth.OAuth2(id, secret);
  client.setCredentials({ refresh_token: refreshToken });
  return client;
}
