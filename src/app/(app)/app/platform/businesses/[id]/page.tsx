import { Suspense } from "react";
import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { AppShell } from "@/components/app-shell";
import { BusinessPage } from "@/components/platform/business-page";
import { isPlatformAdminUserId } from "@/server/platform/admin";

export const dynamic = "force-dynamic";

/**
 * One business on Foundry, for platform admins (CLAUDE.md §420). The same live check as the
 * console: 404, never 403, for anyone else.
 */
export default async function PlatformBusinessPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!(await isPlatformAdminUserId(session?.user?.id))) notFound();
  const { id } = await params;

  return (
    <AppShell title="Platform" subtitle="One business: what it has, who owns it, and how it is doing.">
      <Suspense fallback={<p className="text-sm text-[var(--text-3)]">Loading…</p>}>
        <BusinessPage id={id} />
      </Suspense>
    </AppShell>
  );
}
