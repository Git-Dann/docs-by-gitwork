"use client";

/**
 * The top of HQ as one header (§282), like every wiki page's (wiki-page-header.tsx): the date
 * as a small mono line, a title, anything on the right, then HQ's places as small icon cards
 * (Dashboard · My work · Money · Analytics · Starters), then the figures passed in as children.
 * One rule underneath closes it off.
 *
 * Drawn by the admin HQ, the developer HQ and My work, so you can move between them from any.
 * Money, Analytics and Starters have their own page titles, so they draw only the cards
 * (`HqPlacesNav`), which is also their way back to the Dashboard.
 * Each card keeps the permission it had as a link in the old strip:
 *   Money      Super Admin, or `clients.viewFinancials`, and the business has Portal
 *   Analytics  Super Admin, and the business has Analytics
 *   Starters   Super Admin, and the business has Starters
 *   Dashboard and My work: everyone inside the business.
 */

import Link from "next/link";
import type { ComponentType, ReactNode, SVGProps } from "react";
import {
  BanknotesIcon,
  ChartBarIcon,
  CheckCircleIcon,
  RocketLaunchIcon,
  Squares2X2Icon,
} from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { isSuperAdmin } from "@/types/auth";
import { workspaceHasModule } from "@/lib/workspace-modules";
import { useAccount } from "@/hooks/use-account";

export type HqPlace = "dashboard" | "my-work" | "money" | "analytics" | "starters";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

interface PlaceDef {
  id: HqPlace;
  label: string;
  href: string;
  icon: Icon;
  /** Icon square: background and glyph colour, both theme tokens so dark mode follows. */
  tint: string;
}

const PLACES: PlaceDef[] = [
  { id: "dashboard", label: "Dashboard", href: "/app", icon: Squares2X2Icon, tint: "bg-[var(--surface-2)] text-[var(--text-2)]" },
  { id: "my-work", label: "My work", href: "/app/my-work", icon: CheckCircleIcon, tint: "bg-[var(--brand-50)] text-[var(--brand-600)]" },
  { id: "money", label: "Money", href: "/app/money", icon: BanknotesIcon, tint: "bg-[var(--success-50)] text-[var(--success-500)]" },
  { id: "analytics", label: "Analytics", href: "/app/analytics", icon: ChartBarIcon, tint: "bg-[var(--info-50)] text-[var(--info-500)]" },
  { id: "starters", label: "Starters", href: "/app/starters", icon: RocketLaunchIcon, tint: "bg-[var(--warning-50)] text-[var(--warning-500)]" },
];

/** Which places a viewer gets. Pure, so the gates are tested without rendering. */
export function hqPlaces(viewer: { role: string; permissions: string[]; workspaceModules?: string[] | null }): HqPlace[] {
  const superAdmin = isSuperAdmin(viewer.role);
  const mods = viewer.workspaceModules ?? undefined;
  const out: HqPlace[] = ["dashboard", "my-work"];
  if ((superAdmin || viewer.permissions.includes("clients.viewFinancials")) && workspaceHasModule("clients", mods)) out.push("money");
  if (superAdmin && workspaceHasModule("analytics", mods)) out.push("analytics");
  if (superAdmin && workspaceHasModule("starters", mods)) out.push("starters");
  return out;
}

export function greetingPart(now = new Date()): string {
  const h = now.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export function longDateLabel(now = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(now);
}

export function HqHeader({
  active,
  places,
  title,
  aside,
  children,
}: {
  active: HqPlace;
  places: HqPlace[];
  title: ReactNode;
  /** Small text on the right of the title line, e.g. who's off today. */
  aside?: ReactNode;
  /** HQ's figures, under the cards. */
  children?: ReactNode;
}) {
  return (
    <header data-hq-header className="space-y-4 border-b border-[var(--border-1)] pb-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="motion-rise min-w-0">
          <p className="text-[11px] uppercase tracking-[0.1em] text-[var(--text-4)]" style={{ fontFamily: "var(--font-mono)" }}>
            {longDateLabel()}
          </p>
          <h1
            className="mt-1 text-[28px] font-normal leading-[1.15] tracking-[-0.02em] text-[var(--text-1)]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {title}
          </h1>
        </div>
        {aside ? <div className="text-xs text-[var(--text-4)]">{aside}</div> : null}
      </div>

      <PlacesNav active={active} places={places} />

      {children}
    </header>
  );
}

/**
 * The cards on their own, for a page in HQ that has its own title (Money, Analytics, Starters):
 * how you get back to the Dashboard or across to another place. Works out the viewer's places
 * itself; until the account loads it shows the two everyone has.
 */
export function HqPlacesNav({ active }: { active: HqPlace }) {
  const account = useAccount();
  const places = hqPlaces({
    role: account.data?.role ?? "",
    permissions: account.data?.permissions ?? [],
    workspaceModules: account.data?.workspaceModules,
  });
  // The page you're on is always a card, even before the account says you may see it.
  const withActive = places.includes(active) ? places : [...places, active];
  return (
    <div className="mb-6 border-b border-[var(--border-1)] pb-5">
      <PlacesNav active={active} places={withActive} />
    </div>
  );
}

function PlacesNav({ active, places }: { active: HqPlace; places: HqPlace[] }) {
  const shown = PLACES.filter((p) => places.includes(p.id));
  // Two across on a phone, then one row: the cards share the width, so five never crowd and
  // two never stretch into banners.
  return (
      <nav aria-label="HQ" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {shown.map((p) => {
          const on = p.id === active;
          const Glyph = p.icon;
          return (
            <Link
              key={p.id}
              href={p.href}
              aria-current={on ? "page" : undefined}
              className={cn(
                "flex min-w-0 items-center gap-2.5 rounded-[10px] border bg-[var(--surface-0)] px-3 py-2.5 transition",
                on
                  ? "border-[var(--text-1)] shadow-[inset_0_0_0_1px_var(--text-1)]"
                  : "border-[var(--border-1)] hover:border-[var(--border-1)] hover:bg-[var(--surface-1)]",
              )}
            >
              <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-[6px]", p.tint)}>
                <Glyph className="size-4" aria-hidden />
              </span>
              <span className="truncate text-sm font-medium text-[var(--text-1)]">{p.label}</span>
            </Link>
          );
        })}
      </nav>
  );
}
