"use client";

/**
 * HQ's header as the (hq) layout draws it (§286): the date, the greeting and the cards, once,
 * for all seven places, so it doesn't redraw as you move between them. Which card is outlined
 * follows the URL. On the Dashboard it also says who's off today, for anyone with Backstage.
 *
 * Nothing for a guest: a guest's /app is GuestOverview, which has its own header, and the other
 * places are internal. Nothing until the account has loaded (AppShell loads the same query),
 * so a guest never sees the cards flash.
 */

import { usePathname } from "next/navigation";
import { useAccount } from "@/hooks/use-account";
import { useStaffingAlerts } from "@/hooks/use-backstage";
import { isAtLeast, isExternalRole, isSuperAdmin } from "@/types/auth";
import { HqHeader, greetingPart, hqPlaces, type HqPlace } from "./hq-header";
import { localToday } from "@/lib/my-work/views";

export function hqPlaceForPath(pathname: string | null): HqPlace {
  if (!pathname) return "dashboard";
  if (pathname.startsWith("/app/my-work")) return "my-work";
  if (pathname.startsWith("/app/social")) return "social";
  if (pathname.startsWith("/app/recordings")) return "recordings";
  if (pathname.startsWith("/app/money")) return "money";
  if (pathname.startsWith("/app/analytics")) return "analytics";
  if (pathname.startsWith("/app/starters")) return "starters";
  return "dashboard";
}

export function HqLayoutHeader() {
  const pathname = usePathname();
  const account = useAccount();
  if (!account.data || isExternalRole(account.data.role)) return null;

  const role = account.data.role ?? "";
  const permissions = account.data.permissions ?? [];
  const active = hqPlaceForPath(pathname);
  const places = hqPlaces({ role, permissions, workspaceModules: account.data.workspaceModules });
  const firstName = (account.data.name ?? "").trim().split(/\s+/)[0];
  const seesLeave = isSuperAdmin(role) || isAtLeast(role, "ADMIN") || permissions.includes("backstage");

  return (
    <div className="mb-5">
      <HqHeader
        active={active}
        places={places}
        title={firstName ? `${greetingPart()}, ${firstName}` : greetingPart()}
        aside={active === "dashboard" && seesLeave ? <WhoIsOffToday /> : null}
      />
    </div>
  );
}

/** "N off today: names", from the staffing alerts; nothing if everyone's in. */
function WhoIsOffToday() {
  const { data } = useStaffingAlerts();
  // §430: the person's own calendar day, not UTC's (a day behind 00:00–01:00 BST).
  const ymd = localToday();
  const names = Array.from(
    new Set(
      (data?.alerts ?? [])
        .filter((a) => a.kind === "leave" && a.startDate.slice(0, 10) <= ymd && a.endDate.slice(0, 10) >= ymd)
        .map((a) => (a.kind === "leave" ? a.user.name : "")),
    ),
  ).filter(Boolean);
  if (names.length === 0) return null;
  return (
    <span>
      <span className="font-medium text-[var(--text-3)]">{names.length} off today:</span> {names.join(", ")}
    </span>
  );
}
