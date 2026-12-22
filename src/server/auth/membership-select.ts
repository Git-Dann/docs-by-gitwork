/**
 * The workspace columns every membership read carries (src/server/auth/home-membership.ts), so
 * the module switch, the role matrix and the workspace gate (§272, §368) cost no extra query.
 * Its own module so the support view (src/server/support-access/session.ts) can build a
 * membership of the same shape without importing home-membership, which imports it.
 */

import type { Prisma } from "@prisma/client";

export const MEMBERSHIP_WORKSPACE_SELECT = {
  slug: true,
  name: true,
  rolePermissions: true,
  roleSettings: true,
  modulesRestricted: true,
  enabledModules: true,
  disabledModules: true,
  billingStatus: true,
  trialEndsAt: true,
  pastDueSince: true,
  // §422: a LICENSED business's licence end, for the gate and the banner.
  licensedUntil: true,
  suspendedAt: true,
  // §420: a business waiting to be deleted shows its members the date.
  deletionScheduledFor: true,
} as const satisfies Prisma.WorkspaceSelect;
