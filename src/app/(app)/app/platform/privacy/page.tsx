import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { AppShell } from "@/components/app-shell";
import { PrivacyQueue } from "@/components/platform/privacy-queue";
import { isPlatformAdminUserId } from "@/server/platform/admin";

export const dynamic = "force-dynamic";

/**
 * People's data-protection requests (CLAUDE.md §425): access, deletion, correction, opt-outs.
 * Platform admins only, the same live check as the console itself (404 for anyone else).
 */
export default async function PlatformPrivacyPage() {
  const session = await auth();
  if (!(await isPlatformAdminUserId(session?.user?.id))) notFound();

  return (
    <AppShell title="Privacy requests" subtitle="People asking to see, correct or delete their data. Each one is due within a month.">
      <div className="mb-4">
        <Link href="/app/platform" className="text-sm text-[var(--text-3)] hover:text-[var(--text-1)]">
          ← Platform
        </Link>
      </div>
      <PrivacyQueue />
    </AppShell>
  );
}
