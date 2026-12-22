import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { AppShell } from "@/components/app-shell";
import { PlatformNav } from "@/components/platform/platform-nav";
import { PaymentsConsole } from "@/components/platform/payments/payments-console";
import { isPlatformAdminUserId } from "@/server/platform/admin";

export const dynamic = "force-dynamic";

/** Platform → Payments (CLAUDE.md §421). Platform admins only, checked live; 404 for anyone else. */
export default async function PlatformPaymentsPage() {
  const session = await auth();
  if (!(await isPlatformAdminUserId(session?.user?.id))) notFound();

  return (
    <AppShell title="Payments" subtitle="Every invoice, payment and refund across Foundry, and the controls to change them.">
      <div className="space-y-5">
        <PlatformNav />
        <PaymentsConsole />
      </div>
    </AppShell>
  );
}
