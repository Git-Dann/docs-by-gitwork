/**
 * GET /api/me → the signed-in person and their business, for the iOS app.
 *
 * `/api/account` serves the web, and reads only the browser session (it copies the Google profile
 * name from the session on every visit, which a mobile token can't do). This is the same profile
 * (src/server/account-profile.ts) for any caller `requireAuthedUser` accepts, the app's mobile
 * token included, plus the business's identity so the app can wear its name and colour (§271),
 * and the dashboard resolved ready to draw, so the phone doesn't re-implement the layout rules
 * (src/lib/hq-layout.ts `resolvedHomeLayout`).
 *
 * ⚠️ No billing: no banner, no "manage billing", no plan. The app must never point anyone to pay
 * outside it (App Store guideline 3.1.1), which is also why `/api/billing` refuses the app.
 */

import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { normalizeLayout, resolvedHomeLayout } from "@/lib/hq-layout";
import { parseWorkspaceBranding } from "@/lib/workspace-branding";
import { workspaceIdentity } from "@/lib/workspace-identity";
import { isExternalRole } from "@/types/auth";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { findHomeMembership } from "@/server/auth/home-membership";
import { accountProfile } from "@/server/account-profile";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuthedUser(request);
    const membership = await findHomeMembership(user.id, user.workspaceId);
    const { onboardingRequired: _webOnly, ...profile } = await accountProfile({
      userId: user.id,
      membership,
      fallbackRole: user.role,
      fallbackPermissions: user.permissions,
    });

    const workspace = await prisma.workspace.findUnique({
      where: { id: user.workspaceId },
      select: { id: true, slug: true, name: true, branding: true },
    });
    const identity = workspaceIdentity({
      slug: workspace?.slug,
      name: workspace?.name,
      branding: parseWorkspaceBranding(workspace?.branding),
    });

    return apiOk({
      me: {
        id: user.id,
        email: user.email,
        name: user.name ?? "",
        avatarUrl: user.avatarUrl ?? null,
        ...profile,
        // Resolved per request (roles, overrides, custom roles), not the stored column, which
        // can lag a change to the role matrix.
        permissions: user.permissions,
        home: resolvedHomeLayout({
          role: profile.role,
          permissions: user.permissions,
          isExternal: isExternalRole(profile.role),
          roleLayout: normalizeLayout(profile.dashboard),
          personal: profile.myDashboard,
        }),
        workspace: {
          id: user.workspaceId,
          slug: identity.slug || workspace?.slug || "",
          name: identity.companyName,
          productName: identity.productName,
          isGitwork: identity.isGitwork,
          // `#RRGGBB`, or null for Foundry's own blue. Always null for Gitwork.
          accentHex: identity.accentHex,
          logoLightUrl: identity.logoLightUrl,
          logoDarkUrl: identity.logoDarkUrl,
          markUrl: identity.markUrl,
        },
      },
    });
  } catch (error) {
    return fromError(error);
  }
}
