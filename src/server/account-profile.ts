/**
 * Who someone is inside their business: role and what it's called, permissions, modules, their
 * dashboard, and the business-wide switches the UI follows. Shared by `GET /api/account` (the web,
 * from the browser session) and `GET /api/me` (the iOS app, from its mobile token), so the two
 * can't drift apart.
 *
 * Deliberately not here: anything only the web may show. The billing banner and "manage billing"
 * stay in `/api/account`, because the app must never point anyone to pay outside it (App Store
 * guideline 3.1.1; `/api/billing` refuses the app for the same reason).
 */

import { prisma } from "@/lib/prisma";
import { normalizePersonalLayout, normalizeRoleDashboards } from "@/lib/hq-layout";
import { memberRoleLabel, normalizeRoleSettings } from "@/lib/roles";
import { resolveWorkspaceModules } from "@/lib/workspace-modules";
import { dashboardForRole } from "@/server/role-dashboards";
import { isPlatformAdminUserId } from "@/server/platform/admin";
import type { findHomeMembership } from "@/server/auth/home-membership";

type Membership = NonNullable<Awaited<ReturnType<typeof findHomeMembership>>>;

export async function accountProfile(input: {
  userId: string;
  membership: Membership | null;
  /** Used only when there is no membership (the session's own claims). */
  fallbackRole: string;
  fallbackPermissions: string[];
}) {
  const { userId, membership } = input;
  const workspace = membership
    ? await prisma.workspace.findUnique({
        where: { id: membership.workspaceId },
        select: {
          showDevRates: true,
          docsBackupEnabled: true,
          modulesRestricted: true,
          enabledModules: true,
          disabledModules: true,
          onboardingRequired: true,
          roleSettings: true,
          hrCoversEveryone: true,
          roleDashboards: true,
        },
      })
    : null;
  // Their own HQ dashboard (§382). Read here rather than in findHomeMembership, which every
  // request runs and which has no use for it.
  const own = membership
    ? await prisma.workspaceMember.findUnique({ where: { id: membership.id }, select: { dashboardLayout: true } })
    : null;

  const role = membership?.role ?? input.fallbackRole;
  const customRole = membership?.customRole ?? null;

  const profile = {
    role,
    // What this person's role is called in their business (§379).
    roleLabel: memberRoleLabel(normalizeRoleSettings(workspace?.roleSettings), role, customRole),
    permissions: (membership?.permissions as string[] | null) ?? input.fallbackPermissions,
    // Who HR looks after (§380): false = employees and directors, true = everyone.
    hrCoversEveryone: workspace?.hrCoversEveryone === true,
    // Their role's HQ dashboard (§381), or null for Foundry's default for their kind of role.
    dashboard: dashboardForRole(normalizeRoleDashboards(workspace?.roleDashboards), role, customRole),
    // Their own arrangement of it (§382), or null to use the role's as it is.
    myDashboard: normalizePersonalLayout(own?.dashboardLayout),
    showDevRates: workspace?.showDevRates ?? false,
    docsBackupEnabled: workspace?.docsBackupEnabled ?? false,
    // Read live, not from the session, so a Platform-console change shows on the next fetch
    // rather than the next token refresh.
    workspaceModules: resolveWorkspaceModules(workspace),
    workspaceSlug: membership?.workspace.slug ?? null,
    isPlatformAdmin: await isPlatformAdminUserId(userId),
  };
  // Beside the profile, not in it: the web's one-time member tour reads it; the app doesn't.
  return { profile, onboardingRequired: workspace?.onboardingRequired ?? false };
}
