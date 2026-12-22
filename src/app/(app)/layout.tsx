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
import { headers } from "next/headers";
import { after } from "next/server";
import { auth } from "@/auth";
import { BrandAccentStyle } from "@/components/brand/brand-accent-style";
import { WorkspaceIdentityProvider } from "@/components/brand/workspace-identity-context";
import { loadPublicHost } from "@/server/public-links";
import { GITWORK_IDENTITY, type WorkspaceIdentity } from "@/lib/workspace-identity";
import { AuthCard } from "@/components/auth/auth-card";
import { ScheduledDeletionActions, SuspendedBusinessActions } from "@/components/platform/suspended-business";
import { SupportBanner } from "@/components/help/support-banner";
import { deletionDateLabel } from "@/lib/business-rules";
import { isSuperAdmin } from "@/types/auth";
import { exportLinkFor } from "@/server/platform/deletion";
import { supportViewForPage } from "@/server/support-access/session";
import { prisma } from "@/lib/prisma";
import { SUSPENDED_MESSAGE, isHomeWorkspaceSlug } from "@/lib/workspace-gate";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { findSessionMembership } from "@/server/auth/home-membership";
import { ACTIVE_WORKSPACE } from "@/server/workspaces/gate";
import { accentCssFor, loadWorkspaceIdentity } from "@/server/workspace-identity";
import { TermsReviewBanner } from "@/components/legal/terms-review-banner";
import { gpcToRecord, recordGpcSignal, shouldShowTermsBanner } from "@/server/legal/app-legal";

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

/**
 * A business waiting to be deleted (§420): the date, how to get it back, and, for its Super
 * Admins, the export link its owner was emailed. Null when it isn't waiting.
 */
async function deletionNotice(workspaceId: string, role: string) {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, deletionRequestedAt: true, deletionScheduledFor: true },
  });
  if (!ws?.deletionRequestedAt || !ws.deletionScheduledFor) return null;
  return {
    date: deletionDateLabel(ws.deletionScheduledFor),
    exportUrl: isSuperAdmin(role) ? exportLinkFor({ id: ws.id, deletionRequestedAt: ws.deletionRequestedAt }) : null,
    supportEmail: process.env.FOUNDRY_SUPPORT_EMAIL?.trim() || null,
  };
}

export default async function AppGroupLayout({ children }: { children: React.ReactNode }) {
  const { userId, member } = await sessionMember();
  if (member?.workspace.suspendedAt && !isHomeWorkspaceSlug(member.workspace.slug)) {
    const others = userId ? await otherBusinesses(userId, member.workspaceId) : [];
    const deleting = await deletionNotice(member.workspaceId, member.role).catch(() => null);
    if (deleting) {
      return (
        <AuthCard
          title="This business is scheduled for deletion"
          subtitle={`Everything in it will be deleted on ${deleting.date}. Contact support to restore it before then.`}
        >
          <ScheduledDeletionActions exportUrl={deleting.exportUrl} supportEmail={deleting.supportEmail} />
          <SuspendedBusinessActions others={others} />
        </AuthCard>
      );
    }
    return (
      <AuthCard title="This business is suspended" subtitle={SUSPENDED_MESSAGE}>
        <SuspendedBusinessActions others={others} />
      </AuthCard>
    );
  }
  const identity = await sessionIdentity();
  // The business's own domain for the links it shares (§423). Null keeps the app's origin.
  const publicHost = member ? await loadPublicHost(member.workspaceId) : null;
  // A platform admin's support view (§420): the read-only banner, or, when the view has just
  // ended, the same component closing it. Null for everyone else, at the cost of a cookie read.
  const support = await supportViewForPage(userId).catch(() => null);
  // §425, other businesses only (Gitwork sees no change): record a Global Privacy Control signal
  // once, after the response, and ask anyone who hasn't accepted the current Terms to review them.
  const gpc = gpcToRecord(await headers(), userId, member);
  if (gpc) after(() => recordGpcSignal(gpc.userId, gpc.workspaceId));
  const termsBanner = await shouldShowTermsBanner(userId, member?.workspace.slug);
  return (
    <WorkspaceIdentityProvider identity={identity} publicHost={publicHost}>
      <BrandAccentStyle css={accentCssFor(identity)} />
      {children}
      {support ? (
        <SupportBanner
          live={support.status === "live"}
          workspaceName={support.status === "live" ? support.workspace.name : ""}
          expiresAt={support.status === "live" ? support.grant.expiresAt.toISOString() : null}
        />
      ) : null}
      {termsBanner ? <TermsReviewBanner /> : null}
    </WorkspaceIdentityProvider>
  );
}
