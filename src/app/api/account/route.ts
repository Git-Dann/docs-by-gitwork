/**
 * GET   /api/account → current signed-in user's profile (id, email, name, avatarUrl, role)
 * PATCH /api/account → update the current user's avatarUrl
 *
 * `email` and `name` are sourced from the OAuth provider and treated as read-only here. We sync
 * `User.name` from the session on every GET so the DB never drifts behind a Google profile
 * update. Avatar URL is the one piece of identity the user can override locally.
 */

import { normalizePersonalLayout, normalizeRoleDashboards } from "@/lib/hq-layout";
import { dashboardForRole } from "@/server/role-dashboards";
import { memberRoleLabel, normalizeRoleSettings } from "@/lib/roles";
import { tidyPersonName } from "@/lib/person-name";
import { NextRequest } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { splitAvatarInput } from "@/lib/avatar";
import { findHomeMembership } from "@/server/auth/home-membership";
import { isPasswordLoginAllowed, isSuperAdmin } from "@/types/auth";
import { resolveWorkspaceModules } from "@/lib/workspace-modules";
import { isPlatformAdminUserId } from "@/server/platform/admin";
import { billingBannerFor } from "@/server/billing/workspace-billing";
import { showsBilling } from "@/lib/billing-rules";
import { showMemberTour } from "@/lib/welcome";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user?.id) return apiError("Not authenticated", 401);

    // Tidied the same way as at first sign-in (tidyPersonName), because this GET copies the
    // Google profile name back onto the record on every visit — without it, an all-lowercase
    // Google name ("ali asghar") overwrote the corrected one the next time that person opened
    // Foundry.
    const sessionName = tidyPersonName(session.user.name) ?? "";
    const sessionEmail = session.user.email?.trim() || "";

    // Look up the User row. If it's missing for any reason (e.g. the DB was reset after the
    // JWT was issued), we still return something useful so the UI doesn't break — and we
    // upsert behind the scenes so subsequent requests are consistent.
    const user = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: {
          id: true,
          email: true,
          name: true,
          avatarUrl: true,
          avatarPosition: true,
        },
      });

    let mutableUser = user;
    if (!mutableUser && sessionEmail) {
      // Lazy re-provision from session — same shape as the auth.ts JWT callback uses on
      // first sign-in. Falling back to email-prefix is harmless and short-lived.
      mutableUser = await prisma.user.upsert({
        where: { email: sessionEmail },
        create: {
          id: session.user.id,
          email: sessionEmail,
          name: sessionName || sessionEmail.split("@")[0],
        },
        update: {},
        select: {
          id: true,
          email: true,
          name: true,
          avatarUrl: true,
          avatarPosition: true,
        },
      });
    }

    if (!mutableUser) return apiError("User not found", 404);

    // The workspace this session is signed in to (src/server/auth/home-membership.ts).
    const membership = await findHomeMembership(mutableUser.id, session.user.workspaceId ?? null);
    const workspace = membership
      ? await prisma.workspace.findUnique({
          where: { id: membership.workspaceId },
          select: { showDevRates: true, docsBackupEnabled: true, modulesRestricted: true, enabledModules: true, disabledModules: true, onboardingRequired: true, roleSettings: true, hrCoversEveryone: true, roleDashboards: true },
        })
      : null;

    // Their own HQ dashboard (§382). Read here rather than in findHomeMembership, which every
    // request runs and which has no use for it.
    const ownDashboard = membership
      ? await prisma.workspaceMember.findUnique({ where: { id: membership.id }, select: { dashboardLayout: true } })
      : null;

    // Keep DB name in sync with the live Google profile name. We only update when something
    // changed — most reads are no-ops.
    //
    // ⚠️ NOT for a password-login account. Their name is editable here (there is no Google
    // profile to source it from), and a JWT carries whatever name it was minted with — so
    // without this guard the next GET after a rename would quietly write the OLD name back
    // and the edit would appear to revert on its own.
    const ownsOwnName = isPasswordLoginAllowed(membership?.role);
    if (!ownsOwnName && sessionName && sessionName !== (mutableUser.name ?? "")) {
      await prisma.user.update({
        where: { id: mutableUser.id },
        data: { name: sessionName },
      });
      mutableUser.name = sessionName;
    }

    return apiOk({
      account: {
        id: mutableUser.id,
        email: mutableUser.email,
        name: mutableUser.name ?? "",
        avatarUrl: mutableUser.avatarUrl ?? "",
        avatarPosition: mutableUser.avatarPosition ?? "",
        role: membership?.role ?? (session.user.role ?? "STAFF"),
        // What this person's role is called in their business (§379): their own role's name,
        // or a built-in role's, renamed or not.
        roleLabel: memberRoleLabel(
          normalizeRoleSettings(workspace?.roleSettings),
          membership?.role ?? (session.user.role ?? "STAFF"),
          membership?.customRole ?? null,
        ),
        permissions:
          (membership?.permissions as string[] | null) ?? session.user.permissions ?? [],
        // Who HR looks after (§380): false = employees and directors, true = everyone.
        hrCoversEveryone: workspace?.hrCoversEveryone === true,
        // Their role's HQ dashboard (§381), or null for Foundry's default for their kind of role.
        dashboard: dashboardForRole(
          normalizeRoleDashboards(workspace?.roleDashboards),
          membership?.role ?? (session.user.role ?? "STAFF"),
          membership?.customRole ?? null,
        ),
        // Their own arrangement of it (§382), or null to use the role's as it is.
        myDashboard: normalizePersonalLayout(ownDashboard?.dashboardLayout),
        showDevRates: workspace?.showDevRates ?? false,
        docsBackupEnabled: workspace?.docsBackupEnabled ?? false,
        // Read live, not from the session, so the sidebar follows a Platform-console
        // change on the next fetch rather than the next token refresh.
        workspaceModules: resolveWorkspaceModules(workspace),
        // Which business this is, so the account page knows whether a password applies here.
        workspaceSlug: membership?.workspace.slug ?? null,
        // Gitwork's platform operators see the Platform console (src/server/platform/admin.ts).
        isPlatformAdmin: await isPlatformAdminUserId(mutableUser.id),
        // The billing banner (§272), web only: this GET reads the browser session. Null for a
        // complimentary workspace (Gitwork, and every one made before billing) and while
        // billing is off. canManageBilling decides whether it links to Settings → Billing.
        billing: billingBannerFor(membership?.workspace),
        canManageBilling: !!membership && isSuperAdmin(membership.role) && showsBilling(membership.workspace.billingStatus),
        // HQ's one-time "What you can see" panel (§274): people who joined a new business. Never
        // Gitwork, never a workspace that existed before onboarding.
        memberTour: showMemberTour(
          membership && workspace ? { slug: membership.workspace.slug, onboardingRequired: workspace.onboardingRequired } : null,
          membership?.role,
        ),
      },
    });
  } catch (error) {
    return fromError(error);
  }
}

// Avatar URLs can be either a remote URL (Google photo) or a base64 data URL coming from the
// ImagePicker. We allow up to ~8MB encoded so even chunky uploads round-trip. Stored on the
// User row — eventual move to an object-storage upload pipeline can shrink this back down.
const patchSchema = z.object({
  // Editable ONLY for a password-login account (see the PATCH handler). A Google
  // account's name is owned by Google Workspace and is re-synced from the session on
  // every GET, so letting one edit it here would silently revert on the next request —
  // worse than not offering it.
  name: z.string().trim().min(1, "Enter a name").max(120).optional(),
  avatarUrl: z.string().trim().max(8_000_000).optional(),
  // CSS object-position — "50% 30%" style, or empty to clear (centre). Kept short and
  // constrained so it can never be an injection vector when written into an inline style.
  avatarPosition: z
    .string()
    .trim()
    .max(20)
    .regex(/^$|^\d{1,3}% \d{1,3}%$/, "Invalid position")
    .optional(),
});

export async function PATCH(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) return apiError("Not authenticated", 401);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return apiError("Invalid JSON body", 400);

    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues.map((issue) => issue.message).join(", "), 400);
    }

    let nameUpdate: string | undefined;
    if (parsed.data.name !== undefined) {
      const membership = await findHomeMembership(session.user.id, session.user.workspaceId ?? null);
      // Read the role from the DATABASE, not the token — a JWT outlives a role change.
      if (!isPasswordLoginAllowed(membership?.role, membership?.workspace.slug)) {
        return apiError("Your name is managed by Google Workspace.", 400);
      }
      nameUpdate = parsed.data.name;
    }

    // A `data:` avatar must never land in `avatarUrl` (it would be inlined per
    // row into every list that embeds an avatar). Split it: the blob goes to the
    // private `avatarImage` column, and `avatarUrl` gets the short served path.
    const avatarData =
      parsed.data.avatarUrl !== undefined
        ? splitAvatarInput(parsed.data.avatarUrl, session.user.id, Date.now())
        : null;

    const updated = await prisma.user.update({
      where: { id: session.user.id },
      data: {
        ...(avatarData
          ? { avatarUrl: avatarData.avatarUrl, avatarImage: avatarData.avatarImage }
          : {}),
        ...(parsed.data.avatarPosition !== undefined
          ? { avatarPosition: parsed.data.avatarPosition }
          : {}),
        ...(nameUpdate !== undefined ? { name: nameUpdate } : {}),
      },
      select: { id: true, email: true, name: true, avatarUrl: true, avatarPosition: true },
    });

    return apiOk({
      account: {
        id: updated.id,
        email: updated.email,
        name: updated.name ?? "",
        avatarUrl: updated.avatarUrl ?? "",
        avatarPosition: updated.avatarPosition ?? "",
      },
    });
  } catch (error) {
    return fromError(error);
  }
}
