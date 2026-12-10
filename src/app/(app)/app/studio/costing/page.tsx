import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { findSessionMembership } from "@/server/auth/home-membership";
import { isSuperAdmin } from "@/types/auth";
import { AppShell } from "@/components/app-shell";
import { CostingWorkspace } from "@/components/studio/costing/costing-workspace";

export const dynamic = "force-dynamic";

// Gitwork costing & quote calculator — a separate Settings → Labs tool, split out of the Studio mode
// bar (Dec 2026). Super Admin only, read live from the membership (not the token) so a revoke takes
// effect at once — same gate as Money. Anyone else gets a 404.
export default async function StudioCostingPage() {
  const session = await auth();
  const member = await findSessionMembership(session?.user);
  if (!isSuperAdmin(member?.role ?? "")) notFound();

  return (
    <AppShell title="Costing" subtitle="Gitwork costing and quote calculator — margin, overhead and rate-card driven.">
      <CostingWorkspace />
    </AppShell>
  );
}
