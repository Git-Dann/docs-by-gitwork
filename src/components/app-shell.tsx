"use client";

import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import {
  ArrowRightOnRectangleIcon,
  Bars3Icon,
  BookOpenIcon,
  ChevronDoubleLeftIcon,
  ChevronDoubleRightIcon,
  IdentificationIcon,
  ChevronUpDownIcon,
  Cog8ToothIcon,
  LifebuoyIcon,
  DocumentTextIcon,
  HomeModernIcon,
  ServerStackIcon,
  SignalIcon,
  SwatchIcon,
  UserGroupIcon,
  WrenchScrewdriverIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/format";
import {
  HEADER_BAND_CLASS,
  HEADER_BAND_H,
  HEADER_BAND_MIN,
  HEADER_SUBTITLE_CLASS,
  HEADER_TITLE_CLASS,
} from "@/components/shell-header";
import { buildPageTitle } from "@/lib/page-title";
import { AppLogo } from "@/components/brand/app-logo";
import { useWorkspaceIdentity } from "@/components/brand/workspace-identity-context";
import { avatarPosition, resolveAvatar } from "@/lib/avatar";
import { useAccount } from "@/hooks/use-account";
import { isAtLeast, isExternalRole, isSuperAdmin } from "@/types/auth";
import { useWorkspaceRoles } from "@/hooks/use-workspace-roles";
import { canUseRecordings } from "@/components/dashboard/hq-header";
import { workspaceHasModule } from "@/lib/workspace-modules";
import { useViewAs, type ViewAsRole, type ViewAsUser } from "@/lib/view-as";
import { listTeamMembers } from "@/lib/api";
import { CARE_UI_VISIBLE } from "@/lib/care-links";
import { useQuery } from "@tanstack/react-query";
import { AiSpendCard } from "@/components/ai-spend-card";
import { ThemeSoundToggle, ThemeToggle } from "@/components/theme-toggle";
import { Modal } from "@/components/ui/modal";
import { GetHelpDialog } from "@/components/help/get-help-dialog";
import { isHomeWorkspaceSlug } from "@/lib/workspace-gate";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { DispatchButton, DispatchPanel } from "@/components/dispatch/dispatch-panel";
import { UpdateWatcher } from "@/components/update-watcher";
import { CommandMenu, CommandMenuButton } from "@/components/command-menu";
import { HalloweenFogFront, HalloweenLogoBadge, HalloweenScene, HalloweenSpiderSlot } from "@/components/seasonal/halloween";
import { ChristmasLogoBadge, ChristmasSnow } from "@/components/seasonal/christmas";
import { BillingBanner } from "@/components/billing/billing-banner";
import { PushPromptBanner } from "@/components/notifications/push-prompt-banner";

// The Desk is a client-only interactive drawer that pulls in a heavy subtree
// (globe world-land data ~28KB, the Brief + morning-brief ~29KB). It renders its
// collapsed dock on every /app page but nothing above the fold depends on it, so
// load it lazily (ssr:false) to keep it out of the initial route bundle.
const DeskDrawer = dynamic(
  () => import("@/components/desk/desk-drawer").then((m) => m.DeskDrawer),
  { ssr: false },
);

type NavItem = {
  href?: string;
  label: string;
  description?: string;
  icon: (props: React.ComponentProps<"svg">) => React.ReactNode;
  disabled?: boolean;
  /** Module permission gating this item. Omit = always visible (e.g. HQ). */
  module?: string;
};

// Last-known set of module keys this viewer is allowed to see, cached so the
// sidebar renders the CORRECT filtered nav on first paint — before /api/account
// resolves — instead of flashing the full list then collapsing it.
const NAV_CACHE_KEY = "gitwork.nav.modules.v1";
// The top band's geometry — the sidebar's brand cell and the page header, which sit side by
// side and must show ONE continuous hairline — lives in `shell-header.ts`, because the demo
// shell draws the same band and could not reach it from here. Why it matters is written there.

// Persists the desktop sidebar's collapsed/expanded state across sessions.
const SIDEBAR_COLLAPSED_KEY = "gitwork.sidebar.collapsed.v1";
// Every module key a nav item can gate on. Admins/super-admins with full access
// cache this whole set. Keep in sync with the `module` fields in `primaryNav`.
const ALL_NAV_MODULES = [
  "pulse",
  "codeclear",
  "proposals",
  "clients",
  "support",
  "monitors",
  "backstage",
  "studio",
];

export function AppShell({
  children,
  title,
  subtitle,
  titleAccessory,
  hideContentHeader = false,
  mainClassName,
  titleContext,
}: {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
  /** Optional element rendered inline next to the page title (e.g. an attribution chip). */
  titleAccessory?: React.ReactNode;
  hideContentHeader?: boolean;
  /**
   * What this page is ABOUT, when the feature name alone isn't enough to tell
   * two tabs apart — the client on a client-scoped page. Ends up first in the
   * document title: "YourGroop · Tasks · Foundry".
   */
  titleContext?: string;
  forceCollapsedSidebar?: boolean;
  mainClassName?: string;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1");
    } catch {
      /* storage unavailable — stays expanded */
    }
  }, []);
  /**
   * The document editor auto-collapses the sidebar, giving the canvas back ~204px.
   *
   * The editor is the one full-bleed workspace in the app, so 280px of navigation is the most
   * expensive thing on screen exactly where space matters most.
   *
   * Two deliberate limits:
   *  · It does NOT write `SIDEBAR_COLLAPSED_KEY`. This is a per-surface default, not a change to
   *    the user's preference — leaving the editor restores whatever they chose, and toggling by
   *    hand inside the editor still persists normally through `toggleCollapsed`.
   *  · It fires only on ENTERING an editor, keyed on the document id, so re-expanding by hand
   *    while editing is not undone on the next render.
   */
  const editorDocId = /^\/app\/docs\/([^/]+)/.exec(pathname ?? "")?.[1] ?? null;
  const isEditor = Boolean(editorDocId) && editorDocId !== "analytics";
  useEffect(() => {
    if (isEditor) setCollapsed(true);
  }, [isEditor, editorDocId]);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        /* storage unavailable — non-fatal, just won't persist */
      }
      return next;
    });
  }
  const account = useAccount();
  const isAdmin = isAtLeast(account.data?.role ?? "", "ADMIN");
  const { viewAs, viewAsUser, setViewAs, setViewAsUser, effectivePermissions, previewLabel } = useViewAs(isAdmin);
  const realPermissions = useMemo(() => account.data?.permissions ?? [], [account.data?.permissions]);
  const workspaceModules = account.data?.workspaceModules ?? null;
  // Everyone inside the business reads the Handbook; a guest never does (canReadHandbook).
  const canReadHandbook = Boolean(account.data) && !isExternalRole(account.data?.role ?? "");
  const isFullAccessAdmin = isAdmin && realPermissions.length === 0;

  /**
   * Keep the browser tab named after the page.
   *
   * Done here rather than page-by-page because `title` is a REQUIRED prop on
   * AppShell: every /app page must already pass one, so this cannot be forgotten
   * on a new page the way a missing `export const metadata` silently would be.
   * The 56 app pages had exactly one between them, which is why every tab read
   * "Foundry by Gitwork".
   *
   * Client-scoped pages also set it server-side via generateMetadata (no flash
   * on first paint); both call buildPageTitle, so they produce the same string.
   */
  const identity = useWorkspaceIdentity();
  useEffect(() => {
    document.title = buildPageTitle(title, titleContext, identity);
  }, [title, titleContext, identity]);

  // Close drawer on route change
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // Hydrate the cached allowed-module list on mount so first paint filters the
  // nav correctly (no full-list → filtered flash). SSR/first render is null →
  // shows only always-on items, then this fills in, then /api/account confirms.
  const [cachedModules, setCachedModules] = useState<string[] | null>(null);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(NAV_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.every((m) => typeof m === "string")) {
          setCachedModules(parsed as string[]);
        }
      }
    } catch {
      /* ignore malformed / unavailable storage */
    }
  }, []);

  // Persist this viewer's OWN resolved modules once known (never a view-as
  // preview set — that would poison the next real load).
  useEffect(() => {
    if (account.isPending) return;
    if (effectivePermissions !== null) return; // previewing another role/user
    const allowed = isFullAccessAdmin ? ALL_NAV_MODULES : realPermissions;
    try {
      localStorage.setItem(NAV_CACHE_KEY, JSON.stringify(allowed));
    } catch {
      /* storage full / unavailable — non-fatal */
    }
  }, [account.isPending, effectivePermissions, isFullAccessAdmin, realPermissions]);

  const primaryNav = useMemo<NavItem[]>(() => {
    const all: NavItem[] = [
      {
        href: "/app",
        label: "Foundry HQ",
        icon: HomeModernIcon,
      },
      {
        href: "/app/pulse",
        label: "Pulse",
        description: "Project health checks",
        icon: SignalIcon,
        module: "pulse",
      },
      {
        href: "/app/staff",
        label: "Staff",
        description: "People and availability",
        icon: IdentificationIcon,
        module: "codeclear",
      },
      {
        href: "/app/docs",
        label: "Docs",
        description: "Proposals and contracts",
        icon: DocumentTextIcon,
        module: "proposals",
      },
      {
        href: "/app/portal",
        label: "Portal",
        description: "Client management",
        icon: UserGroupIcon,
        module: "clients",
      },
      {
        href: "/app/monitors",
        label: "Monitors",
        description: "Client uptime",
        icon: ServerStackIcon,
        module: "monitors",
      },
      {
        href: "/app/backstage",
        label: "Backstage",
        description: "Leave and availability",
        icon: WrenchScrewdriverIcon,
        module: "backstage",
      },
      {
        href: "/app/studio",
        label: "Studio",
        description: "Brand assets",
        icon: SwatchIcon,
        module: "studio",
      },
      // Studio was promoted from Settings → Labs back to the sidebar (Dec 2026) — it's a real brand
      // tool people open daily. Its own extra tools (Demo builder, Costing) stay in Labs. Analytics +
      // Starters remain in the HQ context strip; see §4a in CLAUDE.md.
      ...(CARE_UI_VISIBLE
        ? [{ href: "/app/care", label: "Care", description: "Support and aftercare", icon: LifebuoyIcon, module: "support" }]
        : []),
    ];
    // The business's own module list (src/lib/workspace-modules.ts) applies on top of
    // everything below, admins included: a Super Admin of a business without Care must
    // not see Care. Unrestricted workspaces (Gitwork) return null and keep every item.
    const forWorkspace = (items: NavItem[]) =>
      items.filter((item) => !item.module || workspaceHasModule(item.module, workspaceModules));
    if (account.isPending) {
      // Pre-/api/account first paint: render from the cached module list if we
      // have one (returning users get their correct nav instantly), else show
      // only the always-on items. Never render the full list then collapse it —
      // that collapse is the flash. Progressive reveal reads clean.
      if (cachedModules) {
        return forWorkspace(all).filter((item) => !item.module || cachedModules.includes(item.module));
      }
      return forWorkspace(all).filter((item) => !item.module);
    }

    // When previewing as another role/user, use the effective permissions from the hook.
    // Super Admin (isAdmin, no viewAs, empty permissions) → full access.
    // Admin with non-empty permissions array → respect those permissions.
    // Staff/Developer → filtered by their permissions.
    if (effectivePermissions !== null) {
      // In preview mode — apply whatever permissions the preview role/user has
      return forWorkspace(all).filter((item) => !item.module || effectivePermissions.includes(item.module));
    }
    if (isAdmin && realPermissions.length === 0) return forWorkspace(all); // Super Admin / full-access admin
    return forWorkspace(all).filter((item) => !item.module || realPermissions.includes(item.module));
  }, [isAdmin, effectivePermissions, account.isPending, realPermissions, cachedModules, workspaceModules]);

  // Analytics + Starters are Super-Admin-only tools, not products, so they no
  // longer take sidebar rows — they're links in the HQ context strip beside DECKS
  // (see app-overview.tsx). Kept as a list so the mobile footer, which has room,
  // can still surface them.
  const secondaryNav = useMemo<NavItem[]>(() => [], []);

  return (
    // overflow-hidden is load-bearing: the shell is a fixed h-[100dvh] frame and <main> is the
    // scroll container. Without it, any tall absolutely-positioned descendant that escapes <main>
    // (e.g. the paged-document's off-screen measurer at left:-99999) attaches to this root and
    // grows the whole PAGE — the page then scrolls past the viewport even though <main> is bounded.
    // demo-shell.tsx already clips here; keep the two in sync.
    // `isolate` lets the Halloween scene sit at -z-10: above this background, under everything else.
    <div className="relative isolate flex h-[100dvh] flex-col overflow-hidden bg-[var(--surface-canvas)] text-[var(--text-1)]">
      <HalloweenScene />
      {/* ── Mobile top bar (hidden on lg+) ── */}
      <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-2)] bg-[var(--surface-0)] px-4 py-3 lg:hidden">
        <span className="relative">
          <AppLogo />
          <HalloweenLogoBadge />
          <ChristmasLogoBadge />
        </span>
        <div className="flex items-center gap-1">
          <CommandMenuButton className="border-0 bg-transparent p-2" />
          <DispatchButton className="border-0 bg-transparent p-2" />
          <NotificationBell />
          <button
            type="button"
            aria-label={mobileOpen ? "Close navigation" : "Open navigation"}
            onClick={() => setMobileOpen((v) => !v)}
            className="rounded-[6px] p-2 text-[var(--text-2)] hover:bg-[var(--surface-1)]"
          >
            {mobileOpen ? <XMarkIcon className="h-6 w-6" /> : <Bars3Icon className="h-6 w-6" />}
          </button>
        </div>
      </div>

      {/* ── Mobile nav: fills the screen below the top bar. z-50 so it covers the On Your Desk
          bar (fixed, z-40); a half-height menu over a live page read as two screens at once. ── */}
      {mobileOpen && (
        <div className="absolute inset-x-0 bottom-0 top-[56px] z-50 flex flex-col overflow-y-auto overscroll-contain bg-[linear-gradient(180deg,var(--surface-brand-soft)_0%,var(--surface-0)_60%)] lg:hidden">
          <div className="px-3 py-4">
            <nav className="space-y-1">
              {primaryNav.map((item) => (
                <SidebarNavItem
                  key={item.label}
                  item={item}
                  active={Boolean(item.href && isActivePath(pathname, item.href))}
                />
              ))}
            </nav>
          </div>
          <div className="mt-auto space-y-1 border-t border-[var(--border-2)] px-3 py-3">
            {canReadHandbook && workspaceHasModule("handbook", workspaceModules) ? (
              <SidebarNavItem
                item={{
                  href: "/app/handbook",
                  label: "Handbook",
                  description: "How we work",
                  icon: BookOpenIcon,
                }}
                active={Boolean(isActivePath(pathname, "/app/handbook"))}
              />
            ) : null}
            {secondaryNav.map((item) => (
              <SidebarNavItem
                key={item.label}
                item={item}
                active={Boolean(item.href && isActivePath(pathname, item.href))}
              />
            ))}
            <AiSpendCard />
          </div>
        </div>
      )}

      {/* ── Mobile page title (hidden on lg+) ── */}
      {!hideContentHeader && (
        <div className="shrink-0 border-b border-[var(--border-2)] bg-[var(--surface-0)] px-4 py-4 lg:hidden">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[var(--text-1)]">
              {title}
            </h1>
            {titleAccessory}
          </div>
          {subtitle ? (
            <p className="mt-0.5 text-sm text-[var(--text-3)]">{subtitle}</p>
          ) : null}
        </div>
      )}

      <div
        className={cn(
          // grid-rows-[minmax(0,1fr)] makes the single row (and therefore <main>) a DEFINITE height
          // bounded to the viewport, so <main overflow-auto> becomes the scroll container instead of
          // the body growing. Without it, height-framed pages (the Docs editor) can't bound to the
          // viewport and the whole page scrolls. (demo-shell already does this — keep them in sync.)
          //
          // ⚠️ `flex flex-col` is for BELOW lg, and it is not cosmetic. The grid above only applies
          // at lg+, so on a phone this was a plain block: the content column below took its natural
          // height, <main flex-1> resolved against `auto` and grew to fit its content, and the root's
          // `overflow-hidden` then clipped the lot with NOTHING scrollable — page or main. A dev's
          // My Day list simply stopped at the fold. Measured at 390×844: main 2504px tall in an
          // 844px viewport, main-scrolls=false, page-scrolls=false.
          "flex min-h-0 w-full flex-1 flex-col lg:grid lg:grid-rows-[minmax(0,1fr)]",
          collapsed ? "lg:grid-cols-[76px_minmax(0,1fr)]" : "lg:grid-cols-[280px_minmax(0,1fr)]",
        )}
      >
        {/* ── Desktop sidebar (full height, always visible) ── */}
        <aside className="hidden border-r border-[var(--border-2)] bg-[linear-gradient(180deg,var(--surface-brand-soft)_0%,var(--surface-0)_38%)] lg:flex lg:min-h-0">
          <ExpandedRail
            pathname={pathname}
            primaryNav={primaryNav}
            secondaryNav={secondaryNav}
            viewAs={viewAs}
            viewAsUser={viewAsUser}
            setViewAs={setViewAs}
            setViewAsUser={setViewAsUser}
            isAdmin={isAdmin}
            collapsed={collapsed}
            onToggleCollapsed={toggleCollapsed}
          />
        </aside>

        {/* ── Content column ── */}
        {/* pb-12 reserves the 48px height of the fixed "On Your Desk" dock so page
            content (and any bottom pagination bars) never sits underneath it. */}
        {/* flex-1 is what gives this column a bounded height below lg (as a flex child of the
            wrapper above); at lg+ the grid row bounds it and flex-1 is inert on a grid item. */}
        <div className="flex min-h-0 flex-1 flex-col halloween-clear bg-[var(--surface-canvas)] pb-12">
          {/* View-as preview banner */}
          {isAdmin && viewAs && previewLabel && (
            <div className="flex items-center justify-between gap-4 border-b border-amber-200 bg-amber-50 px-6 py-2">
              <p className="text-xs font-medium text-amber-800">
                👁 Previewing as <strong>{previewLabel}</strong> — you&apos;re seeing a restricted view of the platform
              </p>
              <button
                onClick={() => setViewAs(null)}
                className="shrink-0 rounded-[6px] bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800 transition hover:bg-amber-200"
              >
                Exit preview
              </button>
            </div>
          )}
            {/* The page header and the sidebar's brand cell are two separate elements that
                must read as ONE band across the top: their bottom hairlines have to land on
                the same pixel. They are NOT in a shared grid row (the rail spans full height
                and carries its own brand block), so nothing enforces that structurally —
                which is exactly how they drifted 48.6px apart when the logo shrank.
                `HEADER_BAND_MIN` / `HEADER_BAND_H` is the single value both sides read;
                change it once and the two stay level.

                A long title truncates rather than wrapping, so the band cannot grow and
                knock the two hairlines out of step again — but it carries `title=` so the
                full text is still recoverable on hover. Ellipsed text with no title and no
                scroll is what `audit:clipping` calls a TRUNCATED defect, and rightly: that
                is information the user can no longer reach. */}
          {!hideContentHeader && (
            <header className={cn(HEADER_BAND_CLASS, HEADER_BAND_MIN)}>
              <div className="flex w-full items-center justify-between gap-4">
                <div className="min-w-0 max-w-4xl">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h1 title={title} className={HEADER_TITLE_CLASS}>
                      {title}
                    </h1>
                    {titleAccessory}
                  </div>
                  {subtitle ? (
                    <p title={subtitle} className={HEADER_SUBTITLE_CLASS}>{subtitle}</p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <CommandMenuButton className="mr-1" />
                  <DispatchButton className="mr-1" />
                  <NotificationBell />
                </div>
              </div>
            </header>
          )}
          <PushPromptBanner />
          <BillingBanner billing={account.data?.billing} canManage={!!account.data?.canManageBilling} />
          <main
            className={
              mainClassName ??
              cn(
                // The scrollbar's room is kept whether or not the page scrolls (§309), so content
                // doesn't shift sideways between short and long pages where scrollbars always show.
                "min-h-0 flex-1 overflow-auto px-6 pb-8 pt-6 [scrollbar-gutter:stable] sm:px-8",
                hideContentHeader ? "pt-6" : "pt-7",
              )
            }
          >
            {children}
          </main>
        </div>
      </div>

      {/* The Desk — persistent internal aggregator drawer (fixed to the viewport). */}
      {/* On Your Desk is internal staff tooling — a standup prompt, my-clients cash
          flow, the Gmail/Slack inbox. All of it is either meaningless to a guest or
          about people they do not work with, and the dock is on every /app screen. */}
      {/* Also not for someone with no Portal (People & office): every tab is client work.
          Waits for the account so nobody sees it flash in and out. */}
      {!account.data ||
      isExternalRole(account.data.role) ||
      (!isFullAccessAdmin && !realPermissions.includes("clients")) ? null : (
        <DeskDrawer sidebarCollapsed={collapsed} />
      )}
      <HalloweenFogFront />
      <ChristmasSnow />
      {/* Hangs in the header band's right gutter, so only where there is a band. */}
      {hideContentHeader ? null : <HalloweenSpiderSlot />}
      {/* Dispatch: Claude for the team, about one client at a time, as far as this person can see. */}
      <DispatchPanel />
      <UpdateWatcher />
      {/* ⌘K. The pages are this viewer's own nav, so it never offers a product the sidebar hides. */}
      <CommandMenu
        pages={primaryNav}
        canSeeClients={primaryNav.some((item) => item.href === "/app/portal")}
        canSeeDocs={primaryNav.some((item) => item.href === "/app/docs")}
        canUseMyWork={Boolean(account.data) && !isExternalRole(account.data?.role ?? "")}
        canUseRecordings={canUseRecordings(account.data)}
        canUseSocial={Boolean(account.data) && !isExternalRole(account.data?.role ?? "") && workspaceHasModule("labs", account.data?.workspaceModules ?? undefined)}
        canManageDispatch={isSuperAdmin(account.data?.role ?? "") && workspaceHasModule("clients", workspaceModules)}
      />
    </div>
  );
}

function ExpandedRail({
  pathname,
  primaryNav,
  secondaryNav,
  viewAs,
  viewAsUser,
  setViewAs,
  setViewAsUser,
  isAdmin,
  collapsed,
  onToggleCollapsed,
}: {
  pathname: string | null;
  primaryNav: ReadonlyArray<NavItem>;
  secondaryNav: ReadonlyArray<NavItem>;
  viewAs: ViewAsRole;
  viewAsUser: ViewAsUser | null;
  setViewAs: (role: "STAFF" | "DEVELOPER" | null) => void;
  setViewAsUser: (name: string, permissions: string[], role?: string, id?: string, customRole?: string) => void;
  isAdmin: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}) {
  // Same query the shell reads (cached), so the rail needs no extra props for these.
  const accountData = useAccount().data;
  const workspaceModules = accountData?.workspaceModules ?? null;
  const canReadHandbook = Boolean(accountData) && !isExternalRole(accountData?.role ?? "");
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div
        className={cn(
          // Same band height as the page header beside it — see HEADER_BAND_H.
          "flex shrink-0 items-center border-b border-[var(--border-2)] px-3",
          HEADER_BAND_H,
          collapsed ? "justify-center" : "justify-between",
        )}
      >
        {!collapsed ? (
          <span className="relative">
            <AppLogo />
            <HalloweenLogoBadge />
            <ChristmasLogoBadge />
          </span>
        ) : null}
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="shrink-0 rounded-[6px] p-1.5 text-[var(--text-4)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-2)]"
        >
          {collapsed ? (
            <ChevronDoubleRightIcon className="h-4 w-4" />
          ) : (
            <ChevronDoubleLeftIcon className="h-4 w-4" />
          )}
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col px-3 py-4">
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          <nav className="space-y-1">
            {primaryNav.map((item) => (
              <SidebarNavItem
                key={item.label}
                item={item}
                active={Boolean(item.href && isActivePath(pathname, item.href))}
                collapsed={collapsed}
              />
            ))}
          </nav>

          <div className="space-y-1">
            {secondaryNav.map((item) => (
              <SidebarNavItem
                key={item.label}
                item={item}
                active={Boolean(item.href && isActivePath(pathname, item.href))}
                collapsed={collapsed}
              />
            ))}
          </div>
        </div>

        <div className="mt-4">
          <div className="space-y-2">
            {canReadHandbook && workspaceHasModule("handbook", workspaceModules) ? (
              <SidebarNavItem
                item={{
                  href: "/app/handbook",
                  label: "Handbook",
                  description: "How we work",
                  icon: BookOpenIcon,
                }}
                active={Boolean(isActivePath(pathname, "/app/handbook"))}
                collapsed={collapsed}
              />
            ) : null}
            {!collapsed ? <AiSpendCard /> : null}
            <WorkspaceSwitcher collapsed={collapsed} />
            <ProfileMenu
              viewAs={viewAs}
              viewAsUser={viewAsUser}
              setViewAs={setViewAs}
              setViewAsUser={setViewAsUser}
              isAdmin={isAdmin}
              collapsed={collapsed}
            />
          </div>
          <AppVersion collapsed={collapsed} />
        </div>
      </div>
    </div>
  );
}

function AppVersion({ collapsed }: { collapsed: boolean }) {
  const version = process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0";
  const buildTime = process.env.NEXT_PUBLIC_BUILD_TIME;

  // ⚠️ This stamp is rendered AFTER MOUNT, never during SSR. It is formatted in the viewer's
  // LOCAL time (getFullYear/getHours/…), and the server that prerenders it runs in UTC — so in
  // London the server wrote "17:33" and the browser wrote "18:33" for the same instant. React
  // saw different text and threw hydration error #418 on EVERY /app page, since the sidebar is
  // on all of them.
  //
  // It never reproduced locally because a dev server and its browser share a timezone, which is
  // what made it look intermittent and environment-specific.
  //
  // Deferring is the correct fix rather than `suppressHydrationWarning`: that flag silences the
  // warning while leaving the two renders genuinely disagreeing. Server and first client render
  // now both produce no stamp, so they match by construction; the stamp appears a tick later.
  const [built, setBuilt] = useState<string | null>(null);

  useEffect(() => {
    if (!buildTime) return;
    const d = new Date(buildTime);
    if (Number.isNaN(d.getTime())) return;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mi = String(d.getMinutes()).padStart(2, "0");
    setBuilt(`${yyyy}-${mm}-${dd} ${hh}:${mi}`);
  }, [buildTime]);
  if (collapsed) {
    return (
      <p
        title={built ? `v${version} · ${built}` : `v${version}`}
        className="mt-3 text-center font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--text-4)]"
      >
        v{version}
      </p>
    );
  }
  return (
    <p className="mt-3 border-t border-[var(--border-3)] pt-3 font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--text-4)]">
      v{version}
      {built ? <span className="ml-1.5 normal-case tracking-normal text-[var(--text-4)]">· {built}</span> : null}
    </p>
  );
}

function SidebarNavItem({
  item,
  active,
  collapsed = false,
}: {
  item: NavItem;
  active: boolean;
  /** Icon-only mode for the collapsed sidebar rail. */
  collapsed?: boolean;
}) {
  const Icon = item.icon;
  const classes = cn(
    "flex w-full items-start gap-2.5 rounded-[6px] border px-2.5 py-1.5 text-[13px] font-medium leading-snug transition",
    collapsed && "items-center justify-center px-2 py-2.5",
    active
      ? "border-[var(--brand-300)] bg-[var(--surface-brand)] text-[var(--brand-800)] shadow-[var(--shadow-xs)]"
      : "border-transparent text-[var(--text-2)] hover:bg-[var(--surface-1)]",
    item.disabled ? "cursor-default opacity-70 hover:bg-transparent" : "",
  );

  const icon = (
    <Icon
      className={cn(
        collapsed ? "h-5 w-5 shrink-0" : "mt-[3px] h-4 w-4 shrink-0",
        active ? "text-[var(--brand-700)]" : "text-[var(--text-4)]",
      )}
    />
  );

  const content = collapsed ? (
    icon
  ) : (
    <>
      {icon}
      <span className="min-w-0">
        <span className="block">{item.label}</span>
        {item.description ? (
          <span className="mt-px block text-[11px] font-normal leading-[1.35] text-[var(--text-4)]">
            {item.description}
          </span>
        ) : null}
      </span>
    </>
  );

  if (!item.href || item.disabled) {
    return (
      <div aria-disabled="true" className={classes} title={collapsed ? item.label : undefined}>
        {content}
      </div>
    );
  }

  return (
    <Link href={item.href} className={classes} title={collapsed ? item.label : undefined}>
      {content}
    </Link>
  );
}

function Avatar({ name, url, position }: { name: string; url: string; position?: string }) {
  const initials = name
    .split(" ")
    .map((w) => w[0] ?? "")
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?";

  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={name}
        width={36}
        height={36}
        loading="lazy"
        decoding="async"
        // `shrink-0` matters: this sits in a flex row, so without it the image is
        // squashed to whatever width the padding leaves — measured 26px wide by
        // 36 tall in the 76px collapsed rail, i.e. a circular photo rendered as
        // an oval. The initials fallback below already had it, which is the tell
        // that this was an oversight rather than a choice.
        className="h-9 w-9 shrink-0 rounded-full object-cover"
        style={position ? { objectPosition: position } : undefined}
        onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; (e.currentTarget.nextSibling as HTMLElement | null)?.style.setProperty("display", "flex"); }}
      />
    );
  }

  return (
    <div className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-brand)] text-sm font-semibold text-[var(--brand-700)]">
      {initials}
    </div>
  );
}

function ProfileMenu({
  viewAs,
  viewAsUser,
  setViewAs,
  setViewAsUser,
  isAdmin,
  collapsed = false,
}: {
  viewAs: ViewAsRole;
  viewAsUser: ViewAsUser | null;
  setViewAs: (role: "STAFF" | "DEVELOPER" | null) => void;
  setViewAsUser: (name: string, permissions: string[], role?: string, id?: string, customRole?: string) => void;
  isAdmin: boolean;
  collapsed?: boolean;
}) {
  const { data: session } = useSession();
  // What this business calls its roles (§379). A guest may not read the list; the built-in
  // names stand in.
  const { labelFor } = useWorkspaceRoles({ enabled: !!session?.user && !isExternalRole(session.user.role) });
  const accountQuery = useAccount();
  const account = accountQuery.data;
  const [open, setOpen] = useState(false);
  // View-as list is collapsed until asked for — see the comment at its trigger.
  const [viewAsOpen, setViewAsOpen] = useState(false);
  /** Sign-out confirmation. Signing out mid-task loses unsaved work and costs a
   *  Google round trip to get back in, and the control now sits directly under
   *  Settings — one slip away from the thing people actually meant to click. */
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  // "Get help" (§420): Foundry support for a business. Never in Gitwork's own workspace.
  const [helpOpen, setHelpOpen] = useState(false);
  const canGetHelp = !!account?.workspaceSlug && !isHomeWorkspaceSlug(account.workspaceSlug);

  // Fetch team members so we can show real admin users in the preview switcher
  const { data: teamData } = useQuery({
    queryKey: ["team-members"],
    queryFn: listTeamMembers,
    enabled: isAdmin && open, // only fetch when the menu is open
    staleTime: 1000 * 60 * 5,
  });
  // Only show admins who have actual restrictions (non-empty permissions array).
  // Full-access admins (empty = Super Admin equivalent) are identical to your own view — no point previewing.
  // Also exclude the bootstrap placeholder (owner@gitwork.io) and yourself.
  const BOOTSTRAP_EMAIL = "owner@gitwork.io";
  const selectableMembers = (teamData?.members ?? []).filter(
    (m) => m.email !== session?.user?.email && m.email !== BOOTSTRAP_EMAIL,
  );
  const adminMembers = selectableMembers.filter(
    (m) => m.role === "ADMIN" && m.permissions.length > 0,
  );
  // Individual staff + developers — drill into one teammate to see their exact view.
  const teammateMembers = selectableMembers.filter(
    (m) => m.role === "STAFF" || m.role === "DEVELOPER",
  );

  // Identity reads from the live Google session first, then falls back to the account
  // record. The account hook also supplies a custom avatar if one was uploaded; React
  // Query caches it aggressively so it's a once-per-session fetch in practice.
  //
  // ⚠️ The fallback is load-bearing for a password sign-in. Google fills token.name in
  // itself; credentials do not, so a guest rendered an empty name and a "?" avatar here
  // while the rest of the app knew perfectly well who they were. `auth.ts` now writes
  // both onto the token — but a session minted BEFORE that deploy still lacks them, and
  // a JWT is long-lived, so reading the account record is what fixes the existing
  // sessions rather than making everyone sign in again.
  const displayName = session?.user?.name || account?.name || "";
  const displayEmail = session?.user?.email || account?.email || "";
  const resolvedAvatar = resolveAvatar(account?.avatarUrl, session?.user?.image);
  const displayAvatar = resolvedAvatar.src;
  const displayAvatarPosition = avatarPosition(account?.avatarPosition);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        title={collapsed ? displayName : undefined}
        className={cn(
          "flex w-full items-center gap-3 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] text-left transition hover:bg-[var(--surface-1)]",
          // Collapsed: a SQUARE tile. The rail is 76px and its column is `px-3`,
          // so this button is 76−24 = 52px wide. Padding is 6px, not 8: the 36px
          // avatar plus 2×8 plus the 1px borders comes to 54 and overflows a
          // 52px box, which is what shrank the image. 6px leaves 38px of content
          // for a 36px avatar. Expanded keeps its roomier padding.
          //
          // ⚠️ The padding is written as an EITHER/OR, not as `p-2` layered over a
          // base `px-3 py-3`. Tailwind v4 emits the `padding` shorthand BEFORE the
          // `padding-inline`/`padding-block` longhands, so `px-3 py-3` beats a
          // later `p-2` in the class list — measured: computed padding stayed 12px
          // and the tile came out 52×62, since 36px of avatar plus 24px of padding
          // overflows the square and forces the height. Same shape of trap as the
          // Deck split-button radius in §30: class order in the attribute is not
          // precedence. Don't "simplify" this back into a single base + override.
          collapsed ? "aspect-square justify-center p-1.5" : "px-3 py-3",
        )}
      >
        <Avatar name={displayName} url={displayAvatar} position={displayAvatarPosition} />
        {!collapsed ? (
          <>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-[var(--text-1)]">{displayName}</p>
              <p className="truncate text-xs text-[var(--text-4)]">{displayEmail}</p>
            </div>
            <ChevronUpDownIcon className="h-4 w-4 shrink-0 text-[var(--text-4)]" />
          </>
        ) : null}
      </button>

      {open ? (
        <div
          className={cn(
            "absolute bottom-[calc(100%+12px)] z-50 max-h-[70vh] overflow-y-auto rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] p-2 shadow-[var(--shadow-lg)]",
            collapsed ? "left-0 w-72" : "left-0 right-0",
          )}
        >

          {/* View as — Super Admin only. Collapsed behind one row by default: the
              full list (you + every restricted admin + a teammate picker + two
              presets) is long enough to bury Settings, Theme and Sign out under a
              control most sessions never touch. The row states what you're
              currently viewing as, so the menu still answers that at a glance. */}
          {isAdmin && (
            <div className="mb-1 border-b border-[var(--border-3)] pb-1">
              <button
                type="button"
                onClick={() => setViewAsOpen((v) => !v)}
                aria-expanded={viewAsOpen}
                className="flex w-full items-center justify-between gap-2 rounded-[6px] px-3 py-2.5 text-left transition hover:bg-[var(--surface-1)]"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-[var(--text-2)]">
                    View platform as
                  </span>
                  <span
                    className={cn(
                      "block truncate text-[11px]",
                      viewAs === null && !viewAsUser
                        ? "text-[var(--text-4)]"
                        : "text-[var(--brand-700)]",
                    )}
                  >
                    {viewAsUser?.name ??
                      (viewAs === "STAFF"
                        ? labelFor("STAFF")
                        : viewAs === "DEVELOPER"
                          ? labelFor("DEVELOPER")
                          : `${labelFor("SUPER_ADMIN")} (you)`)}
                  </span>
                </span>
                <ChevronUpDownIcon className="h-4 w-4 shrink-0 text-[var(--text-4)]" />
              </button>

              <div className={viewAsOpen ? "" : "hidden"}>

              {/* Super Admin — always first, clears any preview */}
              <button
                type="button"
                onClick={() => { setViewAs(null); setOpen(false); }}
                className={`flex w-full items-start justify-between gap-2 rounded-[6px] px-3 py-2 text-left transition ${
                  viewAs === null ? "bg-[var(--surface-brand)] text-[var(--brand-700)]" : "text-[var(--text-2)] hover:bg-[var(--surface-1)]"
                }`}
              >
                <div>
                  <p className={`text-sm ${viewAs === null ? "font-semibold" : "font-medium"}`}>Super Admin (you)</p>
                  <p className={`text-[11px] ${viewAs === null ? "text-[var(--brand-500)]" : "text-[var(--text-4)]"}`}>Full platform access</p>
                </div>
                {viewAs === null && <span className="mt-1 shrink-0 text-[10px] text-[var(--brand-700)]">●</span>}
              </button>

              {/* Real admin users — each with their actual stored permissions */}
              {adminMembers.length > 0 && (
                <div className="my-1 border-t border-[var(--border-3)] pt-1">
                  <p className="px-3 pb-0.5 text-[9px] font-medium uppercase tracking-[1px] text-[var(--text-4)]" style={{ fontFamily: "var(--font-mono)" }}>
                    Admins
                  </p>
                  {adminMembers.map((m) => {
                    const label = m.name ?? m.email;
                    const active = viewAs === "USER" && viewAsUser?.name === label;
                    const perms = m.permissions as string[];
                    return (
                      <button
                        key={m.memberId}
                        type="button"
                        onClick={() => { setViewAsUser(label, perms, m.role, m.userId, m.customRole ?? undefined); setOpen(false); }}
                        className={`flex w-full items-start justify-between gap-2 rounded-[6px] px-3 py-2 text-left transition ${
                          active ? "bg-[var(--surface-brand)] text-[var(--brand-700)]" : "text-[var(--text-2)] hover:bg-[var(--surface-1)]"
                        }`}
                      >
                        <div>
                          <p className={`text-sm ${active ? "font-semibold" : "font-medium"}`}>{m.name}</p>
                          <p className={`text-[11px] ${active ? "text-[var(--brand-500)]" : "text-[var(--text-4)]"}`}>
                            {perms.length === 0 ? "Full access" : `${perms.length} module${perms.length !== 1 ? "s" : ""} enabled`}
                          </p>
                        </div>
                        {active && <span className="mt-1 shrink-0 text-[10px] text-[var(--brand-700)]">●</span>}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Individual teammates — drill into a specific staff member or developer via a dropdown */}
              {teammateMembers.length > 0 && (
                <div className="my-1 border-t border-[var(--border-3)] pt-1">
                  <p className="px-3 pb-1 text-[9px] font-medium uppercase tracking-[1px] text-[var(--text-4)]" style={{ fontFamily: "var(--font-mono)" }}>
                    Specific teammate
                  </p>
                  <div className="px-3 pb-1">
                    <select
                      value={
                        viewAs === "USER" && teammateMembers.some((m) => (m.name ?? m.email) === viewAsUser?.name)
                          ? viewAsUser?.name ?? ""
                          : ""
                      }
                      onChange={(e) => {
                        const m = teammateMembers.find((x) => (x.name ?? x.email) === e.target.value);
                        if (!m) return;
                        setViewAsUser(m.name ?? m.email, m.permissions as string[], m.role, m.userId, m.customRole ?? undefined);
                        setOpen(false);
                      }}
                      className="app-select-compact w-full text-sm"
                    >
                      <option value="">Select a teammate…</option>
                      {teammateMembers.map((m) => {
                        const label = m.name ?? m.email;
                        const perms = m.permissions as string[];
                        const roleTag = labelFor(m.role);
                        const modules = perms.length === 0 ? "no modules" : `${perms.length} module${perms.length !== 1 ? "s" : ""}`;
                        return (
                          <option key={m.memberId} value={label}>
                            {label} — {roleTag}, {modules}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>
              )}

              {/* Preset role previews */}
              <div className="my-1 border-t border-[var(--border-3)] pt-1">
                <p className="px-3 pb-0.5 text-[9px] font-medium uppercase tracking-[1px] text-[var(--text-4)]" style={{ fontFamily: "var(--font-mono)" }}>
                  Preset roles
                </p>
                {(["STAFF", "DEVELOPER"] as const).map((role) => {
                  const label = labelFor(role);
                  const desc = role === "STAFF" ? "All modules, no admin tools" : "Task board + assigned clients only";
                  const active = viewAs === role;
                  return (
                    <button
                      key={role}
                      type="button"
                      onClick={() => { setViewAs(role); setOpen(false); }}
                      className={`flex w-full items-start justify-between gap-2 rounded-[6px] px-3 py-2 text-left transition ${
                        active ? "bg-[var(--surface-brand)] text-[var(--brand-700)]" : "text-[var(--text-2)] hover:bg-[var(--surface-1)]"
                      }`}
                    >
                      <div>
                        <p className={`text-sm ${active ? "font-semibold" : "font-medium"}`}>{label}</p>
                        <p className={`text-[11px] ${active ? "text-[var(--brand-500)]" : "text-[var(--text-4)]"}`}>{desc}</p>
                      </div>
                      {active && <span className="mt-1 shrink-0 text-[10px] text-[var(--brand-700)]">●</span>}
                    </button>
                  );
                })}
              </div>
              </div>
            </div>
          )}

          {/* Appearance — quick Light / Dark / System toggle */}
          <div className="mb-1 flex items-center justify-between gap-2 border-b border-[var(--border-3)] px-3 py-2">
            <span
              className="text-[10px] font-medium uppercase tracking-[1px] text-[var(--text-4)]"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              Theme
            </span>
            <span className="flex items-center gap-1">
              <ThemeSoundToggle />
              <ThemeToggle />
            </span>
          </div>

          {/* Account group, last: Settings and Sign out belong together, and both are
              things you reach for far less often than View as or Theme. */}
          <div>
            <Link
              href="/app/settings/account"
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-3 rounded-[6px] px-3 py-2.5 text-sm font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)]"
            >
              <Cog8ToothIcon className="h-4.5 w-4.5 shrink-0 text-[var(--text-4)]" style={{ width: 18, height: 18 }} />
              Settings
            </Link>
            {canGetHelp ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setHelpOpen(true);
                }}
                className="flex w-full items-center gap-3 rounded-[6px] px-3 py-2.5 text-sm font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)]"
              >
                <LifebuoyIcon className="h-4.5 w-4.5 shrink-0 text-[var(--text-4)]" style={{ width: 18, height: 18 }} />
                Get help
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                // Close the menu but keep the confirm mounted — it lives outside this
                // dropdown precisely so dismissing the menu can't unmount the dialog.
                setOpen(false);
                setConfirmSignOut(true);
              }}
              className="flex w-full items-center gap-3 rounded-[6px] px-3 py-2.5 text-sm font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)]"
            >
              <ArrowRightOnRectangleIcon className="h-4.5 w-4.5 shrink-0 text-[var(--text-4)]" style={{ width: 18, height: 18 }} />
              Sign out
            </button>
          </div>
        </div>
      ) : null}

      {canGetHelp ? <GetHelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} /> : null}

      {/* Outside the `open &&` above on purpose: clicking Sign out closes the menu,
          and a dialog nested inside it would unmount on the same click. */}
      <Modal
        open={confirmSignOut}
        onClose={() => setConfirmSignOut(false)}
        title="Sign out?"
        panelClassName="w-[380px] max-w-[92vw]"
      >
        <p className="text-sm leading-6 text-[var(--text-3)]">
          You&rsquo;ll be signed out of Foundry on this device. Anything you haven&rsquo;t saved
          will be lost, and you&rsquo;ll need to sign in with Google again.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setConfirmSignOut(false)}
            className="app-button app-button-md"
          >
            Stay signed in
          </button>
          <button
            type="button"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              void import("next-auth/react").then(({ signOut }) => signOut());
            }}
            className="app-button app-button-md app-button-danger"
          >
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </Modal>
    </div>
  );
}


function isActivePath(pathname: string | null, href: string) {
  if (href === "/app") {
    // HQ's places share its header (§286), so they keep HQ lit too.
    return (
      pathname === "/app" ||
      Boolean(pathname && /^\/app\/(projects|my-work|social|recordings|money|analytics|starters)(\/|$)/.test(pathname))
    );
  }
  // Staff owns /app/staff/** (Developers and Hiring included). /app/code and /app/codeclear
  // are legacy redirect stubs, kept lit for the moment before the redirect lands.
  if (href === "/app/staff") {
    return Boolean(pathname && /^\/app\/(staff|code|codeclear)(\/|$)/.test(pathname));
  }

  return pathname === href || (href !== "/app" && Boolean(pathname?.startsWith(href)));
}
