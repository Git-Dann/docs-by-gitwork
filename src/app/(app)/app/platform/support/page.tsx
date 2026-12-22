import { Suspense } from "react";
import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { AppShell } from "@/components/app-shell";
import { HelpInbox } from "@/components/platform/help-inbox";
import { isPlatformAdminUserId } from "@/server/platform/admin";

export const dynamic = "force-dynamic";

/** Platform → Help requests: every business's "Get help" requests (CLAUDE.md §420). Platform admins only. */
export default async function PlatformSupportPage() {
  const session = await auth();
  if (!(await isPlatformAdminUserId(session?.user?.id))) notFound();

  return (
    <AppShell title="Platform" subtitle="Help requests from every business.">
      <Suspense fallback={<p className="text-sm text-[var(--text-3)]">Loading…</p>}>
        <HelpInbox />
      </Suspense>
    </AppShell>
  );
}
