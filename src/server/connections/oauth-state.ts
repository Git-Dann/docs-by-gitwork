/**
 * The OAuth `state` for a business connecting its own services (CLAUDE.md §273): Slack's
 * "Add to Slack" and Google's "Connect Google". Same rules as Jira's approval (§193):
 *
 * - the state is random and stored only as a SHA-256 hash, so a leaked row never completes a
 *   round trip;
 * - it lives 15 minutes and is spent on first use;
 * - the browser that started it gets the state in an httpOnly cookie scoped to the callback path,
 *   and the callback refuses a state that doesn't match its cookie, so a callback URL lured onto
 *   someone else's browser (login CSRF) connects nothing;
 * - the signed-in caller at the callback must be the person who started it, in the same workspace.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hashToken, looksLikeToken, newToken } from "@/server/integrations/tokens";

export const OAUTH_STATE_MINUTES = 15;

export type OAuthProvider = "slack" | "google" | "gmail";

/** One cookie per provider, only ever sent to its own callback. */
export const OAUTH_COOKIES: Record<OAuthProvider, { name: string; path: string }> = {
  slack: { name: "foundry_slack_oauth", path: "/api/integrations/slack/callback" },
  google: { name: "foundry_google_oauth", path: "/api/integrations/google/callback" },
  gmail: { name: "foundry_gmail_oauth", path: "/api/integrations/gmail/callback" },
};

export class OAuthStateError extends Error {}

/** Mints a state for this caller. The caller sets the returned state as the provider's cookie too. */
export async function startOAuthState(input: {
  provider: OAuthProvider;
  workspaceId: string;
  userId: string;
  payload?: Prisma.InputJsonValue;
  now?: Date;
}): Promise<string> {
  const now = input.now ?? new Date();
  const state = newToken();
  // Housekeeping: spent or lapsed states are never useful again.
  await prisma.oAuthConnectState.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => undefined);
  await prisma.oAuthConnectState.create({
    data: {
      stateHash: hashToken(state),
      provider: input.provider,
      workspaceId: input.workspaceId,
      userId: input.userId,
      payload: input.payload ?? undefined,
      expiresAt: new Date(now.getTime() + OAUTH_STATE_MINUTES * 60_000),
    },
  });
  return state;
}

/**
 * Checks and spends a state at the callback. Throws OAuthStateError (with a message fit to show)
 * unless the query state equals the cookie, belongs to this provider and this signed-in user,
 * and has not lapsed.
 */
export async function consumeOAuthState(input: {
  provider: OAuthProvider;
  state: string | null | undefined;
  cookie: string | null | undefined;
  userId: string;
  now?: Date;
}): Promise<{ workspaceId: string; payload: Prisma.JsonValue | null }> {
  const { state, cookie } = input;
  if (!state || !cookie || state !== cookie || !looksLikeToken(state)) {
    throw new OAuthStateError("That approval didn't start in this browser, or it took longer than 15 minutes. Please start again.");
  }
  const row = await prisma.oAuthConnectState.findFirst({ where: { stateHash: hashToken(state), provider: input.provider } });
  if (!row || row.userId !== input.userId) {
    throw new OAuthStateError("That approval didn't start in this browser, or it took longer than 15 minutes. Please start again.");
  }
  // One use, whatever happens next.
  await prisma.oAuthConnectState.delete({ where: { id: row.id } }).catch(() => undefined);
  if (row.expiresAt < (input.now ?? new Date())) {
    throw new OAuthStateError("The approval took too long. Please start again.");
  }
  return { workspaceId: row.workspaceId, payload: row.payload };
}

/**
 * Where a finished connect round trip lands (§424): the welcome page when it started there,
 * Settings otherwise. Only these two paths, so the state can never send anyone elsewhere.
 */
export const CONNECT_RETURN_PATHS = { settings: "/app/settings/integrations", welcome: "/app/welcome" } as const;

/** `from` as a connect route reads it from its query: only "welcome" means anything. */
export function connectFrom(value: string | null | undefined): "welcome" | undefined {
  return value === "welcome" ? "welcome" : undefined;
}

export function connectReturnPath(payload: unknown): string {
  const from = payload && typeof payload === "object" ? (payload as { from?: unknown }).from : undefined;
  return from === "welcome" ? CONNECT_RETURN_PATHS.welcome : CONNECT_RETURN_PATHS.settings;
}

/** Where Foundry lives, for redirect URIs. The same base the Jira connect links use. */
export function appBase(): string {
  return (process.env.NEXTAUTH_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "");
}
