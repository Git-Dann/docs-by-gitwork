import { Suspense } from "react";
import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { findSessionMembership } from "@/server/auth/home-membership";
import { isSuperAdmin } from "@/types/auth";
import { AnalyticsDashboard } from "@/components/analytics/analytics-dashboard";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  // Resolve role live from the DB (matches the Settings super-admin gate) rather than the JWT.
  const session = await auth();
  const sessionUser = session?.user;
  // The workspace this session is signed in to (src/server/auth/home-membership.ts).
  const member = await findSessionMembership(sessionUser);
  const role = member?.role ?? sessionUser?.role ?? "";
  if (!isSuperAdmin(role)) notFound();

  // The title bar and HQ's header come from the (hq) layout (§286).
  return (
      <Suspense fallback={<p className="text-sm text-[var(--text-3)]">Loading analytics…</p>}>
        <AnalyticsDashboard />
      </Suspense>
  );
}
