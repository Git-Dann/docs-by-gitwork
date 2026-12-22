// Device token persistence + retrieval. Thin wrapper around Prisma; the
// `failedAt` column is the soft-delete signal used by APNs failure handling
// in notifications.ts (BadDeviceToken / Unregistered → mark failed, don't
// hard-delete so we can debug if a device re-registers).

import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { hasFeature, isExternalRole } from "@/types/auth";

export type DeviceTokenInput = {
  userId: string;
  token: string;
  environment: "sandbox" | "production";
  appBuild?: string | null;
  appVersion?: string | null;
};

export type DeviceTokenRecord = {
  id: string;
  userId: string;
  token: string;
  environment: "sandbox" | "production";
  platform: string;
  appBuild: string | null;
  appVersion: string | null;
  createdAt: Date;
  lastUsedAt: Date;
  failedAt: Date | null;
};

/**
 * Upsert by token. The (userId, token) pair shouldn't really change on the
 * same device (APNs tokens are stable for the lifetime of an install) but a
 * sign-out + sign-in with a different user on the same device is possible —
 * in that case we move the token to the new user. The caller must have checked the user is an
 * active member (POST /api/devices/register uses requireAuthedUser, §430).
 */
export async function registerDeviceToken(input: DeviceTokenInput): Promise<DeviceTokenRecord> {
  // Moving a token is the intended flow (sign out, sign in as someone else on the same phone), so
  // it stays allowed for a caller the route has checked is an active member (§430). It is logged,
  // without the token, so a takeover can be traced.
  const previous = await prisma.deviceToken.findUnique({ where: { token: input.token }, select: { userId: true } });
  if (previous && previous.userId !== input.userId) {
    console.info("[devices] device token moved to another user", { from: previous.userId, to: input.userId });
  }
  const row = await prisma.deviceToken.upsert({
    where: { token: input.token },
    update: {
      userId: input.userId,
      environment: input.environment,
      appBuild: input.appBuild ?? null,
      appVersion: input.appVersion ?? null,
      lastUsedAt: new Date(),
      failedAt: null, // resurrect a previously-failed token if it re-registers
    },
    create: {
      userId: input.userId,
      token: input.token,
      platform: "ios",
      environment: input.environment,
      appBuild: input.appBuild ?? null,
      appVersion: input.appVersion ?? null,
    },
  });
  return row as DeviceTokenRecord;
}

/**
 * Returns active (non-failed) device tokens for a user across all their
 * devices. Used to fan out a push to a single recipient on every device they
 * have the app installed on (iPhone + iPad in future).
 */
export async function listActiveDeviceTokensForUser(userId: string): Promise<DeviceTokenRecord[]> {
  const rows = await prisma.deviceToken.findMany({
    where: { userId, failedAt: null },
    orderBy: { lastUsedAt: "desc" },
  });
  return rows as DeviceTokenRecord[];
}

/**
 * Returns active device tokens for every member of a workspace. Used by
 * monitor-triggered (i.e. system-triggered) pushes that don't have a single
 * recipient.
 */
export async function listActiveDeviceTokensForWorkspace(workspaceId: string): Promise<DeviceTokenRecord[]> {
  // ACTIVE only — a leaver's phone must stop receiving client notifications.
  const memberships = await prisma.workspaceMember.findMany({
    where: { workspaceId, ...ACTIVE_MEMBER },
    select: { userId: true },
  });
  if (memberships.length === 0) return [];
  const userIds = memberships.map((m) => m.userId);
  const rows = await prisma.deviceToken.findMany({
    where: { userId: { in: userIds }, failedAt: null },
    orderBy: { lastUsedAt: "desc" },
  });
  return rows as DeviceTokenRecord[];
}

/**
 * Device tokens for the people who may see a workspace's Pulse scans (§430): active, internal
 * members holding the `pulse` module (a Super Admin always does). A system-triggered scan push
 * names the site and its score, so a guest or someone without Pulse must not get it.
 */
export async function listPulseDeviceTokensForWorkspace(workspaceId: string): Promise<DeviceTokenRecord[]> {
  const memberships = await prisma.workspaceMember.findMany({
    where: { workspaceId, ...ACTIVE_MEMBER },
    select: { userId: true, role: true, permissions: true },
  });
  const userIds = memberships
    .filter((m) => {
      const permissions = Array.isArray(m.permissions) ? m.permissions.filter((p): p is string => typeof p === "string") : [];
      return !isExternalRole(m.role) && hasFeature(m.role, permissions, "pulse");
    })
    .map((m) => m.userId);
  if (userIds.length === 0) return [];
  const rows = await prisma.deviceToken.findMany({
    where: { userId: { in: userIds }, failedAt: null },
    orderBy: { lastUsedAt: "desc" },
  });
  return rows as DeviceTokenRecord[];
}

/**
 * Soft-delete: mark token as failed without removing the row. Lets us see
 * "this device used to be registered" in admin queries and avoids re-sending
 * to dead tokens. A subsequent register() call (e.g. user reinstalls) wipes
 * `failedAt` and the token is live again.
 */
export async function markDeviceTokenFailed(token: string): Promise<void> {
  await prisma.deviceToken.updateMany({
    where: { token },
    data: { failedAt: new Date() },
  });
}

/**
 * Bump lastUsedAt after a successful send. Helps spot stale tokens in admin.
 */
export async function markDeviceTokenUsed(token: string): Promise<void> {
  await prisma.deviceToken.updateMany({
    where: { token },
    data: { lastUsedAt: new Date() },
  });
}

/**
 * Hard delete — called from DELETE /api/devices/me on explicit user sign-out.
 */
export async function unregisterDeviceToken(userId: string, token: string): Promise<void> {
  await prisma.deviceToken.deleteMany({
    where: { userId, token },
  });
}

/**
 * Corrects a device's recorded APNs environment after the other gateway accepted it.
 *
 * The environment is self-reported by the app at registration and can be wrong — see
 * `sendToDevice`. Once a send proves which gateway the token belongs to, that is better
 * evidence than the client's guess, so it is written back and the next send goes
 * straight to the right place instead of paying a failed request first.
 */
export async function correctDeviceEnvironment(
  token: string,
  environment: string,
): Promise<void> {
  await prisma.deviceToken.updateMany({
    where: { token },
    data: { environment, failedAt: null },
  });
}
