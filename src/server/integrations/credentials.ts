/**
 * A connection's OAuth tokens, encrypted at rest (src/lib/encryption.ts), and the one place that
 * refreshes them (CLAUDE.md §193).
 *
 * ⚠️ Atlassian refresh tokens rotate, and the old one stops working the moment a new one is
 * issued. Two refreshes racing (a cron sync and a "Sync now" click) would leave one of them holding
 * a dead token and the connection broken. So a refresh holds a row lock on the connection
 * (SELECT … FOR UPDATE), re-reads the tokens under it, and only refreshes if they are still stale.
 */

import { prisma } from "@/lib/prisma";
import { decrypt, encrypt } from "@/lib/encryption";
import { JiraAuthError, refreshJiraTokens, type JiraTokens } from "@/server/integrations/jira/oauth";

export function sealTokens(tokens: JiraTokens): string {
  return encrypt(JSON.stringify(tokens));
}

export function openTokens(sealed: string | null): JiraTokens | null {
  if (!sealed) return null;
  try {
    const t = JSON.parse(decrypt(sealed)) as Partial<JiraTokens>;
    if (typeof t.accessToken === "string" && typeof t.refreshToken === "string" && typeof t.expiresAt === "number") {
      return { accessToken: t.accessToken, refreshToken: t.refreshToken, expiresAt: t.expiresAt };
    }
  } catch {
    // An unreadable blob (wrong ENCRYPTION_KEY, corrupt row) is treated as no tokens.
  }
  return null;
}

/** Marks a connection as needing someone to connect again, with the reason shown in Portal. */
export async function markNeedsReconnect(connectionId: string, reason: string): Promise<void> {
  await prisma.integrationConnection.update({
    where: { id: connectionId },
    data: { status: "NEEDS_RECONNECT", lastSyncError: reason.slice(0, 2000) },
  });
}

/**
 * A usable access token for the connection, refreshing it first if it has expired (or `force`,
 * after the API answered 401). Throws JiraAuthError; when the grant is gone the connection is
 * marked NEEDS_RECONNECT before the error is rethrown.
 */
export async function accessTokenFor(connectionId: string, opts: { force?: boolean } = {}): Promise<string> {
  const row = await prisma.integrationConnection.findUnique({ where: { id: connectionId }, select: { credentials: true } });
  const current = openTokens(row?.credentials ?? null);
  if (!current) {
    await markNeedsReconnect(connectionId, "No stored sign-in for this connection.");
    throw new JiraAuthError("This connection has no stored sign-in.", true);
  }
  if (!opts.force && current.expiresAt > Date.now() + 30_000) return current.accessToken;

  try {
    return await prisma.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<Array<{ credentials: string | null }>>`
          SELECT "credentials" FROM "IntegrationConnection" WHERE "id" = ${connectionId} FOR UPDATE`;
        const fresh = openTokens(locked[0]?.credentials ?? null);
        if (!fresh) throw new JiraAuthError("This connection has no stored sign-in.", true);
        // Someone else refreshed while we waited for the lock: use theirs.
        if (fresh.refreshToken !== current.refreshToken || (!opts.force && fresh.expiresAt > Date.now() + 30_000)) {
          return fresh.accessToken;
        }
        const next = await refreshJiraTokens(fresh.refreshToken);
        await tx.integrationConnection.update({ where: { id: connectionId }, data: { credentials: sealTokens(next) } });
        return next.accessToken;
      },
      { timeout: 30_000, maxWait: 30_000 },
    );
  } catch (err) {
    if (err instanceof JiraAuthError && err.needsReconnect) {
      await markNeedsReconnect(connectionId, "Jira access was withdrawn or has expired. Send the client a new connect link.");
    }
    throw err;
  }
}
