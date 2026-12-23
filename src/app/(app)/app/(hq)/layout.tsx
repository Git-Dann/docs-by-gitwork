import { WorkEntry } from "@/components/dispatch/work-brain";
import { AppShell } from "@/components/app-shell";
import { HqLayoutHeader } from "@/components/dashboard/hq-layout-header";

/**
 * HQ's places (§286): Dashboard, My work, Social, Recordings, Money, Analytics and Starters. They share this
 * layout, so the title bar, the date, the greeting and the cards are drawn once and stay put as
 * you move between them; only the content underneath changes, like switching tabs.
 *
 * A route group: the URLs are unchanged (/app, /app/my-work, /app/money, /app/analytics,
 * /app/starters). Each page still checks its own caller; Starters' other pages (a starter, New,
 * Recipes) stay outside the group with their own title bar. Auth is the middleware's, as before.
 */
export default function HqLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell title="Foundry HQ" titleAccessory={<WorkEntry />} subtitle="Your workspace at a glance">
      <HqLayoutHeader />
      {children}
    </AppShell>
  );
}
