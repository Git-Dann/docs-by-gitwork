import dynamic from "next/dynamic";
import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { findSessionMembership } from "@/server/auth/home-membership";
import { AppShell } from "@/components/app-shell";
import { DispatchPageNav } from "@/components/dispatch/dispatch-page-nav";
import { isSuperAdmin } from "@/types/auth";
import { DISPATCH_TABS, dispatchTabFor, tuningViewFrom } from "@/lib/dispatch/page";

// Each tab ships as its own chunk, as it did in Settings.
const DispatchSettingsPanel = dynamic(() => import("@/components/settings/dispatch-settings-panel").then((m) => ({ default: m.DispatchSettingsPanel })));
const KnowledgeBasePanel = dynamic(() => import("@/components/settings/knowledge-base-panel").then((m) => ({ default: m.KnowledgeBasePanel })));
const KnowledgeLibrary = dynamic(() => import("@/components/settings/knowledge-library").then((m) => ({ default: m.KnowledgeLibrary })));
const TuningPanel = dynamic(() => import("@/components/settings/tuning-panel").then((m) => ({ default: m.TuningPanel })));

/**
 * Dispatch's page (§371): Settings · Knowledge base · Library · Tuning, which were a Settings row
 * (§250). Super Admins only, exactly as that row was, read live from the database rather than the
 * session token. The middleware gates /app/dispatch on Portal first (Dispatch reads the client
 * book; /api/dispatch is Portal's too, §355), and Admins and Super Admins pass that gate.
 */
export default async function DispatchPage({
  params,
  searchParams,
}: {
  params: Promise<{ tab?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tab: segments } = await params;
  const tab = dispatchTabFor(segments);
  if (!tab) notFound();
  const meta = DISPATCH_TABS.find((t) => t.id === tab)!;

  const session = await auth();
  const sessionUser = session?.user;
  // The workspace this session is signed in to (src/server/auth/home-membership.ts).
  const member = await findSessionMembership(sessionUser);
  const role = member?.role ?? sessionUser?.role ?? "";

  if (!isSuperAdmin(role)) {
    return (
      <AppShell title="Dispatch" subtitle="Super Admin access required.">
        <div className="app-card p-6">
          <h2 className="text-lg font-semibold text-[var(--text-1)]">Super Admins only</h2>
          <p className="mt-2 text-sm text-[var(--text-3)]">
            Dispatch&apos;s settings, knowledge base, library and tuning are for Super Admins. You can still ask
            Dispatch from the button at the top of any page.
          </p>
        </div>
      </AppShell>
    );
  }

  const view = tab === "tuning" ? tuningViewFrom((await searchParams).view) : undefined;

  return (
    <AppShell title="Dispatch" subtitle={meta.subtitle}>
      <DispatchPageNav active={tab} />
      {tab === "settings" ? <DispatchSettingsPanel /> : null}
      {tab === "knowledge" ? <KnowledgeBasePanel /> : null}
      {tab === "library" ? <KnowledgeLibrary /> : null}
      {tab === "tuning" ? <TuningPanel initialView={view} /> : null}
    </AppShell>
  );
}
