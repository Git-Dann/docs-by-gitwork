// Bearer auth for /api/os/v1 (the Foundry OS phone). Same OAuth tokens as /api/mcp, but only
// a token issued to FOUNDRY_OS_CLIENT_ID with the "os" scope gets through, and it resolves to
// the person in the one workspace the connection was approved in. Like MCP, the person is
// re-checked on every call (archived, removed, or `mcp.connect` taken away → 401).

import { prisma } from "@/lib/prisma";
import { FOUNDRY_OS_CLIENT_ID, validateAccessToken } from "@/server/oauth";
import { resolveMcpActor } from "@/server/mcp/auth";
import type { EffectiveUser } from "@/server/auth/effective-user";

export type OsActor = { user: EffectiveUser; userId: string; workspaceId: string };

/**
 * Is this person's Foundry OS phone connection still live in this workspace, and are they still
 * allowed in (active member, `mcp.connect`)? The agent-host routes call it on every request
 * (§430): a host token is only as good as the phone connection that issued it, and used to
 * outlive an archived or removed person and a revoked phone.
 */
export async function osConnectionLive(userId: string, workspaceId: string): Promise<boolean> {
  const connection = await prisma.mcpConnection.findUnique({
    where: { userId_oauthClientId: { userId, oauthClientId: FOUNDRY_OS_CLIENT_ID } },
    select: { workspaceId: true, revokedAt: true },
  });
  if (!connection || connection.revokedAt || connection.workspaceId !== workspaceId) return false;
  return !!(await resolveMcpActor(userId, workspaceId));
}

export async function validateOsBearer(req: Request): Promise<OsActor | null> {
  const header = req.headers.get("authorization");
  if (!header || !header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice(7).trim();
  if (!token) return null;

  const validated = await validateAccessToken(token);
  if (!validated) return null;
  if (validated.oauthClientId !== FOUNDRY_OS_CLIENT_ID) return null;
  if (!validated.scope.includes("os")) return null;

  const connection = await prisma.mcpConnection.findUnique({
    where: { userId_oauthClientId: { userId: validated.user.id, oauthClientId: validated.oauthClientId } },
    select: { workspaceId: true, revokedAt: true },
  });
  if (!connection || connection.revokedAt) return null;

  const user = await resolveMcpActor(validated.user.id, connection.workspaceId);
  if (!user) return null;
  return { user, userId: validated.user.id, workspaceId: connection.workspaceId };
}
