import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { findSessionMembership } from "@/server/auth/home-membership";
import { loadOnboardingWorkspace } from "@/server/welcome";
import { canOpenWelcome } from "@/lib/welcome";
import { AppShell } from "@/components/app-shell";
import { WelcomeFlow } from "@/components/welcome/welcome-flow";

export const dynamic = "force-dynamic";

/**
 * The welcome page of a new business (CLAUDE.md §274): six steps, each skippable, each done or
 * not from real data. Its Super Admins only, and only for a business made by the sign-up or
 * Platform → Add business. Gitwork and every workspace that existed before onboarding get a 404,
 * so nobody there can land here, by link or otherwise.
 */
export default async function WelcomePage() {
  const session = await auth();
  const member = await findSessionMembership(session?.user);
  const ws = member ? await loadOnboardingWorkspace(member.workspaceId) : null;
  if (!member || !canOpenWelcome(ws, member.role)) notFound();

  return (
    <AppShell title="Welcome" subtitle={`Getting ${ws!.name} set up on Foundry. Every step can be skipped.`}>
      <WelcomeFlow />
    </AppShell>
  );
}
