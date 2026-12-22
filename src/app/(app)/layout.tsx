/**
 * The /app layout: resolves the signed-in person's workspace identity once, on the server, and
 * hands it to the client chrome (CLAUDE.md §271).
 *
 * It renders no element of its own. For Gitwork (and anyone it cannot resolve) it adds nothing to
 * the page: no style, no wrapper, no metadata, the same identity AppShell assumed before. For
 * another business it sets the tab title suffix and favicon, and with an accent colour adds one
 * `<style>` with the `--brand-*` scale, server-rendered so there is no flash of Foundry blue.
 *
 * Auth stays where it was: middleware gates /app, and every page and route still checks its own
 * caller. This only reads who is asking, to brand the page, and to show a member of a suspended
 * business one plain page instead of the app (§368). Every API route refuses them anyway; the
 * page is so they are told why rather than meeting a wall of errors.
 */

import { cache } from "react";
import type { Metadata } from "next";
import { auth } from "@/auth";
import { BrandAccentStyle } from "@/components/brand/brand-accent-style";
import { WorkspaceIdentityProvider } from "@/components/brand/workspace-identity-context";
import { loadPublicHost } from "@/server/public-links";
import { GITWORK_IDENTITY, type WorkspaceIdentity } from "@/lib/workspace-identity";
import { AuthCard } from "@/components/auth/auth-card";
import { SuspendedBusinessActions } from "@/components/platform/suspended-business";
import { prisma } from "@/lib/prisma";
import { SUSPENDED_MESSAGE, isHomeWorkspaceSlug } from "@/lib/workspace-gate";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { findSessionMembership } from "@/server/auth/home-membership";
import { ACTIVE_WORKSPACE } from "@/server/workspaces/gate";
import { accentCssFor, loadWorkspaceIdentity } from "@/server/workspace-identity";

export const dynamic = "force-dynamic";

const sessionMember = cache(async () => {
  // Outside the try: reading the session is what marks this route dynamic, and that signal must
  // not be swallowed.
  const session = await auth();
  try {
    return { userId: session?.user?.id ?? null, member: await findSessionMembership(session?.user) };
  } catch {
    return { userId: session?.user?.id ?? null, member: null };
  }
});

const sessionIdentity = cache(async (): Promise<WorkspaceIdentity> => {
  const { member } = await sessionMember();
  try {
    if (member) return await loadWorkspaceIdentity(member.workspaceId);
  } catch {
    // Branding is decoration: a failed read leaves the page as Foundry, never breaks it.
  }
  return GITWORK_IDENTITY;
});

/** The other businesses this person can open from the suspended page: active, not suspended. */
async function otherBusinesses(userId: string, currentWorkspaceId: string) {
  const rows = await prisma.workspaceMember.findMany({
    where: { userId, ...ACTIVE_MEMBER, workspaceId: { not: currentWorkspaceId }, workspace: ACTIVE_WORKSPACE },
    select: { workspaceId: true, workspace: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({ id: r.workspaceId, name: r.workspace.name }));
}

/** Gitwork: nothing, so the root layout's title and icon stand. Others: their name and favicon. */
export async function generateMetadata(): Promise<Metadata> {
  const identity = await sessionIdentity();
  if (identity.isGitwork) return {};
  return {
    title: { default: identity.productName, template: `%s · ${identity.productName}` },
    ...(identity.faviconUrl ? { icons: { icon: identity.faviconUrl } } : {}),
  };
}

export default async function AppGroupLayout({ children }: { children: React.ReactNode }) {
  const { userId, member } = await sessionMember();
  if (member?.workspace.suspendedAt && !isHomeWorkspaceSlug(member.workspace.slug)) {
    const others = userId ? await otherBusinesses(userId, member.workspaceId) : [];
    return (
      <AuthCard title="This business is suspended" subtitle={SUSPENDED_MESSAGE}>
        <SuspendedBusinessActions others={others} />
      </AuthCard>
    );
  }
  const identity = await sessionIdentity();
  // The business's own domain for the links it shares (§423). Null keeps the app's origin.
  const publicHost = member ? await loadPublicHost(member.workspaceId) : null;
  return (
    <WorkspaceIdentityProvider identity={identity} publicHost={publicHost}>
      <BrandAccentStyle css={accentCssFor(identity)} />
      {children}
    </WorkspaceIdentityProvider>
  );
}
