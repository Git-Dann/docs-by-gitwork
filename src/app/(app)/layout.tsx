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
 * caller. This only reads who is asking, to brand the page.
 */

import { cache } from "react";
import type { Metadata } from "next";
import { auth } from "@/auth";
import { BrandAccentStyle } from "@/components/brand/brand-accent-style";
import { WorkspaceIdentityProvider } from "@/components/brand/workspace-identity-context";
import { GITWORK_IDENTITY, type WorkspaceIdentity } from "@/lib/workspace-identity";
import { findSessionMembership } from "@/server/auth/home-membership";
import { accentCssFor, loadWorkspaceIdentity } from "@/server/workspace-identity";

export const dynamic = "force-dynamic";

const sessionIdentity = cache(async (): Promise<WorkspaceIdentity> => {
  // Outside the try: reading the session is what marks this route dynamic, and that signal must
  // not be swallowed.
  const session = await auth();
  try {
    const member = await findSessionMembership(session?.user);
    if (member) return await loadWorkspaceIdentity(member.workspaceId);
  } catch {
    // Branding is decoration: a failed read leaves the page as Foundry, never breaks it.
  }
  return GITWORK_IDENTITY;
});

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
  const identity = await sessionIdentity();
  return (
    <WorkspaceIdentityProvider identity={identity}>
      <BrandAccentStyle css={accentCssFor(identity)} />
      {children}
    </WorkspaceIdentityProvider>
  );
}
