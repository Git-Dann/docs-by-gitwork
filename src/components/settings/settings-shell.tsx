"use client";

import Link from "next/link";
import { useState } from "react";
import {
  BeakerIcon,
  BellIcon,
  BoltIcon,
  BuildingOffice2Icon,
  ChatBubbleLeftRightIcon,
  ChevronDownIcon,
  ClipboardDocumentCheckIcon,
  ClipboardDocumentListIcon,
  CodeBracketIcon,
  Cog6ToothIcon,
  CpuChipIcon,
  DocumentDuplicateIcon,
  PuzzlePieceIcon,
  ServerStackIcon,
  ShieldCheckIcon,
  SwatchIcon,
  UserCircleIcon,
  UserGroupIcon,
} from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { segmentedTabClass, segmentedTabsClass } from "@/components/ui/segmented-tabs";
import { workspaceHasModule } from "@/lib/workspace-modules";
import { isHomeWorkspaceSlug } from "@/lib/workspace-gate";
import { useAccount } from "@/hooks/use-account";
import { isAtLeast, isSuperAdmin } from "@/types/auth";
import { DISPATCH_HOME } from "@/lib/dispatch/page";

export type SettingsSectionId =
  // My account
  | "account"
  | "notifications"
  | "connected-apps"
  // Workspace
  | "general"
  | "branding"
  | "templates"
  | "bank"
  | "onboarding"
  | "launchpad"
  | "content"
  | "rate-card"
  | "people"
  | "team"
  | "roles"
  | "integrations"
  | "agents"
  | "checks"
  | "curator"
  | "foreman"
  | "appearance"
  | "mcp"
  | "agents-checks" // legacy — redirects to "agents"
  // System
  | "labs"
  | "analytics"
  | "audit"
  | "developer"
  | "dependencies"
  | "privacy"
  // Help requests and support access (§420): any business but Gitwork
  | "support"
  // A billed business's owners only (§272)
  | "billing"
  // Switch the business's products on and off (§379), Super Admin
  | "features"
  // Back-compat: the old "workspace" mega-section
  | "workspace";

/** Who may see a rail section (or a link-out row). */
interface SectionGate {
  adminOnly?: boolean;
  /** Visible only to Super Admins (e.g. the role matrix editor). */
  superAdminOnly?: boolean;
  /** Matrix permission id that gates this section (per-role). Super Admins bypass. */
  permission?: string;
  /**
   * The workspace module this section belongs to (src/lib/workspace-modules.ts). A
   * business without the module never sees it, Super Admins included.
   */
  module?: string;
  /**
   * Only for the owners of a business that is billed (§272): never Gitwork, never a
   * complimentary workspace. Read from /api/account's canManageBilling.
   */
  billingOnly?: boolean;
  /**
   * Only inside a business that isn't Gitwork (§420): Foundry's support for its customers.
   * Gitwork's own rail never shows it. Read from /api/account's workspaceSlug.
   */
  businessOnly?: boolean;
}

interface SectionDef extends SectionGate {
  id: SettingsSectionId;
  /** Tab label inside its rail entry. */
  label: string;
}

/**
 * One row in the settings rail. Related sections share a row and become tabs
 * on its page (Oct 2026: 19 rows became 9). Each section keeps its own URL,
 * permission and gate, so every existing link, bookmark and matrix permission
 * still works; merging is presentation only. A row shows when at least one of
 * its sections is visible to you, and links to the first one you can open.
 */
interface RailEntry {
  id: string;
  label: string;
  icon: (props: React.ComponentProps<"svg">) => React.ReactNode;
  sections: SectionDef[];
  /**
   * A row that opens a page outside Settings (§371): it has no sections of its own, shows to
   * whoever `gate` allows, and links to `href`. Dispatch is the one: its settings moved to
   * /app/dispatch, and this row is still where people look for them.
   */
  linkOut?: { href: string; gate: SectionGate };
}

interface SectionGroup {
  id: string;
  label: string;
  entries: RailEntry[];
}

const GROUPS: SectionGroup[] = [
  {
    id: "you",
    label: "Account",
    entries: [
      { id: "profile", label: "Profile", icon: UserCircleIcon, sections: [{ id: "account", label: "Profile" }] },
      {
        id: "notifications",
        label: "Notifications",
        icon: BellIcon,
        sections: [{ id: "notifications", label: "Notifications" }],
      },
    ],
  },
  {
    id: "workspace",
    label: "Workspace",
    entries: [
      {
        id: "documents",
        label: "Documents",
        icon: DocumentDuplicateIcon,
        sections: [
          // "branding" and "content" are cards inside Document defaults; their
          // URLs redirect to /general.
          { id: "general", label: "Defaults", permission: "settings.general" },
          { id: "templates", label: "Templates", permission: "settings.templates" },
          { id: "bank", label: "Bank details", superAdminOnly: true },
        ],
      },
      {
        id: "client-forms",
        label: "Client forms",
        icon: ClipboardDocumentCheckIcon,
        sections: [
          { id: "onboarding", label: "Onboarding", adminOnly: true },
          { id: "launchpad", label: "Launchpad", adminOnly: true },
        ],
      },
      {
        id: "people",
        label: "People & access",
        icon: UserGroupIcon,
        // Billing sits here rather than in a row of its own: the rail stays at ten rows,
        // and only a billed business's owners ever see the tab (§272).
        // Features sits here for the same reason (§379): it is about what the business can
        // reach, the rail is at its cap, and only Super Admins see the tab.
        // One row of tabs (§383): Roles was a second row of tabs inside the first.
        sections: [
          { id: "people", label: "Members", adminOnly: true },
          { id: "roles", label: "Roles", superAdminOnly: true },
          { id: "features", label: "Features", superAdminOnly: true },
          { id: "billing", label: "Billing", billingOnly: true },
        ],
      },
      {
        id: "appearance",
        label: "Appearance",
        icon: SwatchIcon,
        sections: [{ id: "appearance", label: "Appearance", adminOnly: true }],
      },
    ],
  },
  {
    id: "connections",
    label: "Connections",
    entries: [
      {
        id: "integrations",
        label: "Integrations",
        icon: PuzzlePieceIcon,
        sections: [{ id: "integrations", label: "Integrations", permission: "settings.integrations" }],
      },
      {
        id: "mcp",
        label: "Claude (MCP)",
        icon: BoltIcon,
        sections: [{ id: "mcp", label: "Claude (MCP)", permission: "mcp.connect", module: "mcp" }],
      },
      {
        id: "developer",
        label: "API",
        icon: CodeBracketIcon,
        sections: [{ id: "developer", label: "API", permission: "settings.developer" }],
      },
    ],
  },
  {
    id: "ai",
    label: "AI",
    entries: [
      // Its own row since 10 Dec 2026: Dispatch's settings, what it reads, and the files it was
      // given were the last tabs under Automation, and Dan couldn't find them. Since §371 the
      // four tabs are Dispatch's own page; the row stays, as a link to it, for Super Admins.
      {
        id: "dispatch",
        label: "Dispatch",
        icon: ChatBubbleLeftRightIcon,
        sections: [],
        // Portal: /app/dispatch is Portal's page in the workspace-module map, as /api/dispatch is (§355).
        linkOut: { href: DISPATCH_HOME, gate: { superAdminOnly: true, module: "clients" } },
      },
      {
        id: "automation",
        label: "Automation",
        icon: CpuChipIcon,
        sections: [
          { id: "agents", label: "AI agents", permission: "settings.agents" },
          { id: "checks", label: "Pulse checks", permission: "settings.agents", module: "pulse" },
          { id: "curator", label: "Curator", superAdminOnly: true, module: "starters" },
          { id: "foreman", label: "Foreman", adminOnly: true },
        ],
      },
    ],
  },
  {
    id: "system",
    label: "System",
    entries: [
      {
        id: "labs",
        label: "Labs",
        icon: BeakerIcon,
        sections: [{ id: "labs", label: "Labs", superAdminOnly: true, module: "labs" }],
      },
      // Analytics is not here: it is a full page, reached from the HQ context
      // strip. /app/settings/analytics still redirects to it.
      {
        id: "audit",
        label: "Audit log",
        icon: ClipboardDocumentListIcon,
        sections: [{ id: "audit", label: "Audit log", permission: "settings.audit" }],
      },
      {
        id: "privacy",
        label: "Privacy & data",
        icon: ShieldCheckIcon,
        sections: [
          { id: "privacy", label: "Privacy & data", permission: "settings.privacy" },
          // §420: everyone in a business can ask for help here; a tab, so the rail stays at 15.
          { id: "support", label: "Support", businessOnly: true },
        ],
      },
      // What Foundry runs on and what's out of date (§252). Admins and Super Admins.
      {
        id: "dependencies",
        label: "Dependencies",
        icon: ServerStackIcon,
        sections: [{ id: "dependencies", label: "Dependencies", adminOnly: true }],
      },
    ],
  },
];

/** Every section the rail knows about, flattened. Exported for tests. */
export const RAIL_SECTION_IDS: SettingsSectionId[] = GROUPS.flatMap((g) =>
  g.entries.flatMap((e) => e.sections.map((s) => s.id)),
);

/** The rows that open a page outside Settings, as hrefs. Exported for tests. */
export const RAIL_LINK_OUTS: string[] = GROUPS.flatMap((g) => g.entries.flatMap((e) => (e.linkOut ? [e.linkOut.href] : [])));

/** Number of rows the rail can show. Exported for tests. */
export const RAIL_ENTRY_COUNT = GROUPS.reduce((n, g) => n + g.entries.length, 0);

export function SettingsShell({
  activeSection,
  children,
}: {
  activeSection: SettingsSectionId;
  children: React.ReactNode;
}) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // Read role + permissions DB-fresh (via /api/account) so the rail reflects matrix
  // edits to a Settings section without waiting for the member to re-log in.
  const { data: account, isLoading: accountLoading } = useAccount();
  const role = account?.role ?? "";
  const permissions = account?.permissions ?? [];
  const isAdmin = isAtLeast(role, "ADMIN");
  const isSuper = isSuperAdmin(role);

  const workspaceModules = account?.workspaceModules ?? null;

  const canSee = (section: SectionGate) => {
    if (section.module && !workspaceHasModule(section.module, workspaceModules)) return false;
    if (section.billingOnly) return !!account?.canManageBilling;
    if (section.businessOnly) return !!account?.workspaceSlug && !isHomeWorkspaceSlug(account.workspaceSlug);
    if (section.superAdminOnly) return isSuper;
    if (section.permission) return isSuper || permissions.includes(section.permission);
    if (section.adminOnly) return isAdmin;
    return true;
  };

  const navGroups = GROUPS.map((group) => ({
    ...group,
    visible: group.entries
      .map((entry) => ({ ...entry, visibleSections: entry.sections.filter(canSee) }))
      .filter((entry) => (entry.linkOut ? canSee(entry.linkOut.gate) : entry.visibleSections.length > 0)),
  })).filter((g) => g.visible.length > 0);

  const activeEntry = GROUPS.flatMap((g) => g.entries).find((e) =>
    e.sections.some((s) => s.id === activeSection),
  );
  const tabs = activeEntry ? activeEntry.sections.filter(canSee) : [];
  const CurrentIcon = activeEntry?.icon;
  const entryHref = (e: { visibleSections: SectionDef[]; linkOut?: RailEntry["linkOut"] }) =>
    e.linkOut ? e.linkOut.href : `/app/settings/${e.visibleSections[0].id}`;

  return (
    <div className="grid gap-6 xl:grid-cols-[200px_minmax(0,1fr)] xl:gap-10">
      {/* Mobile: collapsible settings nav (hidden on xl+). The expanded panel is
          absolutely positioned so it floats OVER the page content instead of
          pushing everything below it down. */}
      <div className="relative xl:hidden">
        <button
          type="button"
          onClick={() => setMobileNavOpen((v) => !v)}
          className="flex w-full items-center justify-between rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] px-4 py-3 text-sm font-medium text-[var(--text-1)] shadow-[var(--shadow-xs)]"
        >
          <span className="flex items-center gap-2.5">
            {CurrentIcon && <CurrentIcon className="h-4 w-4 shrink-0 text-[var(--brand-700)]" />}
            <span>{activeEntry?.label ?? "Settings"}</span>
          </span>
          <ChevronDownIcon
            className={cn(
              "h-4 w-4 shrink-0 text-[var(--text-3)] transition-transform duration-200",
              mobileNavOpen && "rotate-180",
            )}
          />
        </button>
        {mobileNavOpen && (
          <>
            {/* Tap-away backdrop — closes the menu without shifting layout. */}
            <div className="fixed inset-0 z-40" onClick={() => setMobileNavOpen(false)} aria-hidden />
            <div className="absolute inset-x-0 top-[calc(100%+8px)] z-50 max-h-[70vh] space-y-3 overflow-y-auto rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] p-2 shadow-[var(--shadow-lg)]">
              {navGroups.map((group) => (
                <div key={group.id}>
                  <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-4)]">
                    {group.label}
                  </p>
                  <nav className="space-y-0.5">
                    {group.visible.map((entry) => {
                      const active = entry.id === activeEntry?.id;
                      const Icon = entry.icon;
                      return (
                        <Link
                          key={entry.id}
                          href={entryHref(entry)}
                          onClick={() => setMobileNavOpen(false)}
                          className={cn(
                            "flex items-center gap-2.5 rounded-[6px] px-2 py-2 text-sm transition",
                            active
                              ? "bg-[var(--surface-brand)] font-medium text-[var(--brand-700)]"
                              : "text-[var(--text-2)] hover:bg-[var(--surface-1)]",
                          )}
                        >
                          <Icon
                            className={cn(
                              "h-4 w-4 shrink-0",
                              active ? "text-[var(--brand-700)]" : "text-[var(--text-4)]",
                            )}
                          />
                          <span>{entry.label}</span>
                        </Link>
                      );
                    })}
                  </nav>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <aside className="hidden xl:block">
        {/* top-0, not top-6 (§309): <main> is the scroll container and its own top padding already
            spaces the rail. top-6 pushed the rail 24px down on any page tall enough to scroll and
            left it alone on short ones, so it jumped every time you changed section. */}
        <div className="sticky top-0 space-y-5">
          {/* Until the account (role + permissions) has loaded, draw the rail's shape rather than
              the cut-down rail a member without settings access sees. That flashed "Workspace
              settings are managed by your admins" at every admin on every visit (10 Dec 2026). */}
          {accountLoading ? <RailSkeleton /> : null}
          {!accountLoading &&
            navGroups.map((group) => (
              <div key={group.id}>
                <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-4)]">
                  {group.label}
                </p>
                <nav aria-label={group.label} className="space-y-px">
                  {group.visible.map((entry) => {
                    const active = entry.id === activeEntry?.id;
                    const Icon = entry.icon;
                    return (
                      <Link
                        key={entry.id}
                        href={entryHref(entry)}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-[13.5px] leading-5 transition-colors",
                          active
                            ? "bg-[var(--surface-brand)] font-medium text-[var(--brand-700)]"
                            : "text-[var(--text-2)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]",
                        )}
                      >
                        <Icon
                          className={cn(
                            "h-4 w-4 shrink-0",
                            active ? "text-[var(--brand-700)]" : "text-[var(--text-4)]",
                          )}
                        />
                        <span className="truncate">{entry.label}</span>
                      </Link>
                    );
                  })}
                </nav>
              </div>
            ))}

          {!accountLoading && !isAdmin && !permissions.some((p) => p.startsWith("settings.")) ? (
            <p className="px-2.5 text-xs leading-5 text-[var(--text-4)]">
              Workspace settings are managed by your admins. Ask one if you need access to a section.
            </p>
          ) : null}
        </div>
      </aside>

      <div className="min-w-0">
        {!accountLoading && tabs.length > 1 ? (
          // Sections that share a rail row. A segmented control (DESIGN.md's
          // pick-one grammar), wrapping rather than scrolling on a phone.
          <nav
            aria-label={`${activeEntry?.label} sections`}
            className={cn("mb-4", segmentedTabsClass)}
          >
            {tabs.map((tab) => {
              const active = tab.id === activeSection;
              return (
                <Link
                  key={tab.id}
                  href={`/app/settings/${tab.id}`}
                  aria-current={active ? "page" : undefined}
                  className={segmentedTabClass(active)}
                >
                  {tab.label}
                </Link>
              );
            })}
          </nav>
        ) : null}
        {children}
      </div>
    </div>
  );
}

/** The rail's outline while the account loads: one grey bar per row, grouped as the rail is. */
function RailSkeleton() {
  return (
    <div aria-hidden className="space-y-5">
      {GROUPS.map((group) => (
        <div key={group.id}>
          <div className="mx-2.5 mb-2 h-2.5 w-16 rounded-[3px] bg-[var(--surface-2)]" />
          <div className="space-y-px">
            {group.entries.map((entry) => (
              <div key={entry.id} className="flex items-center gap-2.5 px-2.5 py-2">
                <div className="h-4 w-4 shrink-0 rounded-[4px] bg-[var(--surface-2)]" />
                <div className="h-3 w-24 rounded-[3px] bg-[var(--surface-2)]" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// Re-export so callers can import the icon name without importing from heroicons separately.
export { BuildingOffice2Icon, Cog6ToothIcon };
