"use client";

/**
 * The top of HQ as one header (§282), like every wiki page's (wiki-page-header.tsx): the date
 * as a small mono line, a title, anything on the right, then HQ's places as small icon cards
 * (Dashboard · My work · Social · Recordings · Money · Analytics · Starters), then the figures passed in as children.
 * One rule underneath closes it off.
 *
 * Drawn by the admin HQ, the developer HQ and My work, so you can move between them from any.
 * Since §286 the (hq) layout draws it once for all seven places (hq-layout-header.tsx), so it
 * stays put as you move between them. The no-login demo's developer HQ still draws its own.
 * Each card keeps the permission it had as a link in the old strip:
 *   Money      Super Admin, or `clients.viewFinancials`, and the business has Portal
 *   Analytics  Super Admin, and the business has Analytics
 *   Starters   Super Admin, and the business has Starters
 *   Social     everyone inside the business, when it has Labs (§444)
 *   Recordings whoever may connect the phone app (§449)
 *   Dashboard and My work: everyone inside the business.
 */

import Link from "next/link";
import type { ComponentType, ReactNode, SVGProps } from "react";
import {
  BanknotesIcon,
  ChartBarIcon,
  CheckCircleIcon,
  MegaphoneIcon,
  MicrophoneIcon,
  RocketLaunchIcon,
  Squares2X2Icon,
} from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { isSuperAdmin, isExternalRole } from "@/types/auth";
import { workspaceHasModule } from "@/lib/workspace-modules";

export type HqPlace = "dashboard" | "my-work" | "social" | "recordings" | "money" | "analytics" | "starters";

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
  { id: "social", label: "Social", href: "/app/social", icon: MegaphoneIcon, tint: "bg-[var(--brand-50)] text-[var(--brand-600)]" },
  { id: "recordings", label: "Recordings", href: "/app/recordings", icon: MicrophoneIcon, tint: "bg-[var(--brand-50)] text-[var(--brand-600)]" },
  { id: "money", label: "Money", href: "/app/money", icon: BanknotesIcon, tint: "bg-[var(--success-50)] text-[var(--success-text)]" },
  { id: "analytics", label: "Analytics", href: "/app/analytics", icon: ChartBarIcon, tint: "bg-[var(--info-50)] text-[var(--info-500)]" },
  { id: "starters", label: "Starters", href: "/app/starters", icon: RocketLaunchIcon, tint: "bg-[var(--warning-50)] text-[var(--warning-text)]" },
];

/** Where each place's card links, for the demo's link check (§354). */
export const HQ_PLACE_HREFS: Readonly<Record<HqPlace, string>> = Object.fromEntries(PLACES.map((p) => [p.id, p.href])) as Record<HqPlace, string>;

/**
 * Recordings (§449) come from the Foundry OS phone app, so its card goes to whoever may connect it
 * (`mcp.connect`). The page itself only ever shows the caller's own.
 */
export function canUseRecordings(viewer: { role: string; permissions: string[]; workspaceModules?: string[] | null } | null | undefined): boolean {
  if (!viewer || isExternalRole(viewer.role) || !workspaceHasModule("mcp", viewer.workspaceModules ?? undefined)) return false;
  return isSuperAdmin(viewer.role) || viewer.permissions.includes("mcp.connect");
}

/** Which places a viewer gets. Pure, so the gates are tested without rendering. */
export function hqPlaces(viewer: { role: string; permissions: string[]; workspaceModules?: string[] | null }): HqPlace[] {
  const superAdmin = isSuperAdmin(viewer.role);
  const mods = viewer.workspaceModules ?? undefined;
  const out: HqPlace[] = ["dashboard", "my-work"];
  if (!isExternalRole(viewer.role) && workspaceHasModule("labs", mods)) out.push("social");
  if (canUseRecordings(viewer)) out.push("recordings");
  if ((superAdmin || viewer.permissions.includes("clients.viewFinancials")) && workspaceHasModule("clients", mods)) out.push("money");
  if (superAdmin && workspaceHasModule("analytics", mods)) out.push("analytics");
  // Starters is everyone inside the business's since §289.
  if (!isExternalRole(viewer.role) && workspaceHasModule("starters", mods)) out.push("starters");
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

function PlacesNav({ active, places }: { active: HqPlace; places: HqPlace[] }) {
  const shown = PLACES.filter((p) => places.includes(p.id));
  // Two across on a phone, then rows of three or four, and one row once seven fit. That row is
  // shared by however many someone has, so four cards don't squeeze into seven columns (§471).
  return (
      <nav aria-label="HQ" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:auto-cols-[minmax(max-content,1fr)] xl:grid-flow-col xl:grid-cols-none">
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
