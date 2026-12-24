"use client";

import { GettingStartedCard } from "@/components/dashboard/getting-started-card";
import { MemberTourCard } from "@/components/dashboard/member-tour-card";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { segmentedTabClass, segmentedTabsClass } from "@/components/ui/segmented-tabs";
import { rowHeight, rowsOf } from "@/lib/hq-rows";
import dynamic from "next/dynamic";
import PulseWidget from "@/components/dashboard/pulse-widget";
import CareWidget from "@/components/dashboard/care-widget";
import { CARE_UI_VISIBLE } from "@/lib/care-links";
import LaunchpadWidget from "@/components/dashboard/launchpad-widget";
import ProposalsWidget from "@/components/dashboard/proposals-widget";
import ClientsWidget from "@/components/dashboard/clients-widget";
import GmailWidget from "@/components/dashboard/gmail-widget";
import CalendarWidget from "@/components/dashboard/calendar-widget";
import TeamLeaveWidget from "@/components/dashboard/team-leave-widget";
import HrWidget from "@/components/dashboard/hr-widget";
import ExpensesWidget from "@/components/dashboard/expenses-widget";
import { DevOverview } from "@/components/dashboard/dev-overview";
import { OnYourDeskCard } from "@/components/dashboard/on-your-desk-card";
import { LoadFailed } from "@/components/dashboard/tile-parts";
// Below-the-fold, admin-only, and the single heaviest dashboard card (~41KB).
// Lazy-load it so it never sits in the initial route bundle.
const AgenticWorkflowCard = dynamic(
  () => import("@/components/dashboard/agentic-workflow-card").then((m) => m.AgenticWorkflowCard),
  { ssr: false },
);
import { DailyRollup } from "@/components/tasks/daily-rollup";
import { BroadcastComposer } from "@/components/tasks/broadcast-composer";
import { can } from "@/components/dashboard/dashboard-config";
import { useAccount } from "@/hooks/use-account";
import { useClientList } from "@/hooks/use-proposals";
import { isAtLeast, isExternalRole, isSuperAdmin } from "@/types/auth";
import { useViewAs } from "@/lib/view-as";
import { cn } from "@/lib/format";
import { SkeletonBlock } from "@/components/ui/motion/skeleton";
import { FadeIn } from "@/components/ui/motion/fade-in";
import { HqTodayBand } from "@/components/dashboard/hq-today-band";
import { NeedsYouCard } from "@/components/dashboard/needs-you-card";
import { AchievementCelebrator } from "@/components/achievements/celebrate";
import { HQ_TILES, HQ_TILE_IDS, HR_PERMISSIONS, hqPresetFor, type HqTileDef, type HqTileId } from "@/lib/hq-tiles";
import {
  HQ_BLOCKS,
  HQ_BLOCK_IDS,
  HQ_SECTION_IDS,
  HQ_TAB_LABEL,
  defaultLayout,
  groupForRender,
  normalizeLayout,
  resolveLayout,
  sameLayout,
  tabsOf,
  type HqBlockId,
  type HqRenderItem,
  type HqSectionId,
  type HqTabId,
} from "@/lib/hq-layout";
import { useWorkspaceRoles } from "@/hooks/use-workspace-roles";
import { useQueryClient } from "@tanstack/react-query";
import { Squares2X2Icon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { DashboardEditorDialog } from "@/components/dashboard/dashboard-editor-dialog";
import { updateMyDashboard } from "@/lib/api";

const isHqSection = (b: string): b is HqSectionId => (HQ_SECTION_IDS as readonly string[]).includes(b);

type WidgetBand = "feed" | "summary";

type TileComponent = React.ComponentType<{ index: number }>;
type GridEntry = HqTileDef & { component: TileComponent };

const ROW_HEIGHT = 220;
const TILE_GAP = 12;

/** Each catalogue tile's component (src/lib/hq-tiles.ts holds the rest: label, access, tab). */
const TILE_COMPONENT: Record<HqTileId, TileComponent> = {
  clients: ClientsWidget,
  mail: GmailWidget,
  calendar: CalendarWidget,
  pulse: PulseWidget,
  care: CareWidget,
  docs: ProposalsWidget,
  // Gated on `clients` (it reads the Portal client list), and only for a business with a
  // Launchpad, so it's absent rather than reporting a healthy-looking 0.
  launchpad: LaunchpadWidget,
  "team-leave": TeamLeaveWidget,
  expenses: ExpensesWidget,
  hr: HrWidget,
};

// The bento renders in two bands so it always tiles cleanly, whatever the
// viewer's permissions filter out:
//   • feeds  (CLIENTS / MAIL / CALENDAR) — tall, feed-style content (client
//     list, mail inbox, upcoming meetings) that needs height to be readable.
//   • summaries (PULSE / CARE / DOCS) — short stat tiles.
// Each band lays its tiles on a 6-column grid and the final row stretches to
// fill the full width (3→2-span, 2→3-span, 1→6-span), so there is never a
// blank cell — and numbering stays sequential because the parent assigns it.
// Care is hidden while it's rethought (§277); `CARE_UI_VISIBLE` brings the card back.
const GRID: GridEntry[] = HQ_TILE_IDS.filter((id) => id !== "care" || CARE_UI_VISIBLE).map((id) => ({
  ...HQ_TILES[id],
  component: TILE_COMPONENT[id],
}));

type NumberedTile = GridEntry & { number: number };

/**
 * Foundry HQ for someone outside Gitwork.
 *
 * The internal dashboard is a standup, a client roster, staffing alerts and an inbox —
 * every one of which is either about people a guest does not work with or a prompt they
 * cannot answer. So this is not a trimmed version of it: it renders ONLY the tiles for
 * modules a Super Admin actually switched on, and says plainly when that is none.
 *
 * `widgets` is already filtered by the caller, so this component cannot show a tile the
 * guest has no permission for even if someone adds one to the GRID later.
 */
function GuestOverview({
  widgets,
  firstName,
  longDate,
}: {
  widgets: GridEntry[];
  firstName: string;
  longDate: string;
}) {
  const feeds = widgets.filter((w) => w.band === "feed").map((w, i) => ({ ...w, number: i + 1 }));
  const summaries = widgets
    .filter((w) => w.band === "summary")
    .map((w, i) => ({ ...w, number: feeds.length + i + 1 }));

  return (
    <div className="space-y-6">
      <div>
        <p className="widget-data-label text-[var(--text-4)]">{longDate}</p>
        <h2 className="mt-1 font-serif text-[28px] leading-tight text-[var(--text-1)]">
          {firstName ? `Welcome, ${firstName}.` : "Welcome."}
        </h2>
      </div>

      {widgets.length === 0 ? (
        // Not an error state — nobody has granted anything yet, and the guest cannot
        // fix that themselves, so it says who can rather than what went wrong.
        <div className="widget-card">
          <div className="widget-header">
            <span>01 // NOTHING SHARED YET</span>
          </div>
          <div className="widget-body">
            <p className="text-sm leading-6 text-[var(--text-3)]">
              Your account is set up, but nothing has been shared with it yet. Whoever
              invited you can switch on the products you need — ask them and refresh this
              page.
            </p>
          </div>
        </div>
      ) : (
        <>
          {feeds.length > 0 ? <BentoBand tiles={feeds} band="feed" /> : null}
          {summaries.length > 0 ? <BentoBand tiles={summaries} band="summary" /> : null}
        </>
      )}
    </div>
  );
}

// Literal class names so Tailwind emits them.
const XL_SPAN: Record<number, string> = { 1: "xl:col-span-6", 2: "xl:col-span-3", 3: "xl:col-span-2" };
const LG_SPAN: Record<number, string> = { 1: "lg:col-span-6", 2: "lg:col-span-3" };

/** Tiles per row at the current width: 3 from xl, 2 from lg, else 1 (each tile its own row). */
function perRowNow(): number {
  if (typeof window === "undefined") return 3;
  if (window.matchMedia("(min-width: 1280px)").matches) return 3;
  if (window.matchMedia("(min-width: 1024px)").matches) return 2;
  return 1;
}

/**
 * One band of bento tiles on a 6-column grid. Rows of three tiles span 2
 * columns each; a final row of two spans 3 each and a lone tile spans all 6 —
 * so every row is completely filled and no blank cells are ever left.
 */
function BentoBand({ tiles, band }: { tiles: NumberedTile[]; band: WidgetBand }) {
  const cap = band === "feed" ? ROW_HEIGHT * 2 + TILE_GAP : ROW_HEIGHT;
  // Floors keep a row readable when one tile is nearly empty; the empty space that leaves in
  // that tile stays under the 48px HQ allows.
  const floor = band === "feed" ? 228 : 160;
  const cards = useRef<Array<HTMLDivElement | null>>([]);
  const cells = useRef<Array<HTMLDivElement | null>>([]);
  const [heights, setHeights] = useState<number[]>([]);

  // Measure each tile's natural height (cards at auto height, not stretched), then give every
  // row its shortest tile's height (`rowHeight`). Re-measured when content or width changes.
  const measure = useCallback(() => {
    const els = cards.current.slice(0, tiles.length);
    if (els.some((e) => !e)) return;
    const perRow = perRowNow();
    // Letting a tile grow to be measured puts its scrolled list back to the top, so remember
    // where each was: every refetch and every resize runs this (§486).
    const scrolled = els.flatMap((el) =>
      Array.from(el!.querySelectorAll<HTMLElement>("*")).flatMap((n) => (n.scrollTop > 0 ? [{ n, top: n.scrollTop }] : [])),
    );
    els.forEach((el, i) => {
      el!.style.height = "auto";
      el!.style.maxHeight = "none";
      const cell = cells.current[i];
      if (cell) cell.style.alignSelf = "start";
    });
    const naturals = els.map((el) => el!.offsetHeight);
    const next: number[] = [];
    for (const row of rowsOf(tiles.length, perRow)) {
      // Below lg each tile is its own row: its natural height, capped.
      const h = perRow === 1 ? Math.min(cap, naturals[row[0]]) : rowHeight(row.map((i) => naturals[i]), floor, cap);
      for (const i of row) next[i] = h;
    }
    els.forEach((el, i) => {
      el!.style.height = `${next[i]}px`;
      el!.style.maxHeight = "";
      const cell = cells.current[i];
      if (cell) cell.style.alignSelf = "";
    });
    for (const { n, top } of scrolled) n.scrollTop = top;
    setHeights((prev) => (prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next));
  }, [tiles.length, cap, floor]);

  useLayoutEffect(() => {
    measure();
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    // Data arriving (a list filling in) changes what's inside the tiles, not their size, so
    // watch the DOM as well as the window.
    const mo = new MutationObserver(schedule);
    const root = cards.current[0]?.parentElement?.parentElement?.parentElement;
    if (root) mo.observe(root, { childList: true, subtree: true, characterData: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      mo.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [measure]);

  return (
    <div
      className="grid grid-cols-1 lg:grid-cols-6"
      style={{ gap: `${TILE_GAP}px` }}
    >
      {tiles.map(({ component: Widget, number }, i) => {
        // Three to a row from xl, two from lg, one below. Each row's last tiles stretch to
        // fill it (3→2 cols, 2→3, 1→6), so there is never a blank cell at either width.
        const xlRowStart = Math.floor(i / 3) * 3;
        const xlSpan = XL_SPAN[Math.min(3, tiles.length - xlRowStart)];
        const lgRowStart = Math.floor(i / 2) * 2;
        const lgSpan = LG_SPAN[Math.min(2, tiles.length - lgRowStart)];
        return (
          <div
            key={number}
            ref={(el) => {
              cells.current[i] = el;
            }}
            className={cn("min-w-0", lgSpan, xlSpan)}
          >
          <FadeIn delayMs={Math.min(i, 8) * 45} className="h-full">
          <div
            ref={(el) => {
              cards.current[i] = el;
            }}
            data-hq-card="tile"
            // ⚠️ Was `bg-white` + a literal `rgba(0,0,0,0.08)` border; surface tokens now so it
            // flips in dark mode (§42.13). The height is set per row by `measure` above.
            className="overflow-hidden rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)]"
            style={{ height: heights[i] ? `${heights[i]}px` : `${cap}px` }}
          >
            <Widget index={number} />
          </div>
          </FadeIn>
          </div>
        );
      })}
    </div>
  );
}

export function AppOverview() {
  const account = useAccount();
  const clientList = useClientList();
  const isAdmin = isAtLeast(account.data?.role ?? "", "ADMIN");
  const { viewAs, viewAsUser, effectivePermissions } = useViewAs(isAdmin);
  // Each role's dashboard (§381), so an Admin's "view as" draws the previewed role's layout.
  const { dashboards } = useWorkspaceRoles({ enabled: isAdmin });
  // Their own dashboard (§382): the editor, and saving it.
  const queryClient = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [savingFresh, setSavingFresh] = useState(false);
  // "Needs you" hides when the viewer can read none of its sources; it reports that so the
  // numbering below stays gap-free (declared before any early return, for the rules of hooks).
  const [needsVisible, setNeedsVisible] = useState(true);
  // The one tab of the HQ panel that is open (§275), remembered per browser.
  const [tab, setTabState] = useState<HqTab>("desk");
  const setTab = useCallback((next: HqTab) => {
    setTabState(next);
    try {
      window.localStorage.setItem(HQ_TAB_KEY, next);
    } catch {
      /* blocked storage: the choice lasts this visit */
    }
  }, []);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(HQ_TAB_KEY);
      if (saved && (HQ_TABS as readonly string[]).includes(saved)) setTabState(saved as HqTab);
    } catch {
      /* blocked storage: Desk */
    }
    // The figure row's "My tasks" links to #hq-desk: open that tab and bring it into view.
    // The hash is cleared afterwards so a second click fires again.
    const onHash = () => {
      const target = HASH_TAB[window.location.hash];
      if (!target) return;
      const anchor = window.location.hash.slice(1);
      setTabState(target);
      history.replaceState(null, "", window.location.pathname + window.location.search);
      // A tabbed dashboard scrolls to its panel; a one-page one (§381) to the block itself.
      requestAnimationFrame(() =>
        (document.getElementById("hq-panel") ?? document.getElementById(anchor))?.scrollIntoView({ behavior: "smooth", block: "start" }),
      );
    };
    onHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Wait for role/permissions so a restricted developer never flashes the full
  // agency grid before their task-focused view loads.
  if (account.isPending) {
    return <SkeletonBlock />;
  }

  // Without the account there is no telling which dashboard is theirs; guessing drew the wrong one.
  if (!account.data) {
    return (
      <div className="widget-card">
        <LoadFailed what="your dashboard" onRetry={() => void account.refetch()} retrying={account.isFetching} />
      </div>
    );
  }

  const role = account.data.role;
  const realPermissions = account.data?.permissions ?? [];

  // effectivePermissions is null when viewing as Super Admin (full access).
  // Otherwise it's the preview role/user's permissions array.
  const previewPerms = effectivePermissions; // from useViewAs
  const resolvedPermissions = previewPerms ?? realPermissions;
  // The role HQ is drawn for. While previewing it's the previewed person's, never yours:
  // previewing Siân as a Super Admin used to keep the Admin bypass, so cards she can't see
  // (Agentic workflow, the Analytics and Starters links) appeared in the preview.
  const viewRole = previewPerms === null ? role : viewAs === "USER" ? viewAsUser?.role ?? "STAFF" : viewAs ?? role;

  // Someone outside Gitwork: signs in with an email and password, and holds only what
  // a Super Admin switched on for them.
  const isExternal = isExternalRole(viewRole);

  // Which dashboard this person gets (§380, src/lib/hq-tiles.ts), from what they can do:
  // guest, team (the developer view: some clients, not all), HR (people, not clients) or the
  // agency dashboard. "View as Staff" keeps the agency grid it has always shown.
  const preset = hqPresetFor({
    role: viewRole,
    permissions: resolvedPermissions,
    isExternal,
    previewingStaffPreset: viewAs === "STAFF",
  });
  const isDeveloper = preset === "team";

  // Full unrestricted view: real Super Admin (isAdmin, no preview, empty permissions array).
  const showAll = isAdmin && previewPerms === null && realPermissions.length === 0;

  const acct = { role: viewRole, permissions: resolvedPermissions };
  const canSeeTasks = showAll || can(acct, "clients");
  const canSeeSignoff = showAll || can(acct, "proposals");
  const canManageClientRecords = showAll || can(acct, "clients.manage");
  // Visibility of the roll-up CARD + broadcast composer. Mirror the server's
  // canPublishTaskRollup = admin+ OR `tasks.publish` (see effective-user.ts) so
  // the card only renders when the roster fetch will actually succeed — a viewer
  // who can't read it must not see it 403 into an empty box. "Effective admin" is
  // "real role ADMIN+, not previewing down", so a preview reflects the previewed
  // person's access.
  const isEffectiveAdmin = previewPerms === null && isAtLeast(role, "ADMIN");
  const hasTaskPublish = resolvedPermissions.includes("tasks.publish");
  const canPublishRollup = isEffectiveAdmin || hasTaskPublish;
  // Visibility of the Publish / Publish-anyway BUTTONS — admins/super admins are
  // explicitly EXCLUDED (they monitor only). Publishing the client-grouped roll-up
  // is the DevOps lead's job (Shahab — explicit `tasks.publish`, non-admin).
  const canActuallyPublish = !isAdmin && hasTaskPublish;
  // The DevOps broadcast composer shares the roll-up's gate.
  const canBroadcast = canPublishRollup;
  // Same query key ClientsWidget uses, so this reads the cache rather than refetching.
  const anyLaunchpad = (clientList.data?.clients ?? []).some((c) => c.launchpad);
  // Leave, expenses and HR are personal grants an Admin doesn't get by role: the server allows a
  // Super Admin or whoever holds the permission, so offering an Admin the card only shows a refusal.
  const holds = (p: string) => isSuperAdmin(viewRole) || resolvedPermissions.includes(p);
  const personal: readonly string[] = HR_PERMISSIONS;
  // A guest has no Google account, so Gmail and Calendar can only render an error for
  // them. Neither carries a module permission, so nothing else would have filtered them.
  const widgets = GRID.filter(
    (g) =>
      (!g.module || resolvedPermissions.includes(g.module) || (showAll && (isSuperAdmin(viewRole) || !personal.includes(g.module)))) &&
      (g.requires !== "launchpad" || anyLaunchpad) &&
      (g.requires !== "google" || !isExternal),
  );

  const firstName = (account.data?.name ?? "").trim().split(/\s+/)[0];
  const longDate = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(new Date());

  // ⚠️ The guest branch sits HERE, below `widgets`, because the guest view renders it.
  // `hqPresetFor` tests guest first: a guest is "not an admin, not scoped to every client",
  // which would otherwise land them on DevOverview (an internal AM/PM standup, a "My Clients"
  // list and a publish roll-up, none of which applies to someone outside the company).
  if (isExternal) {
    return <GuestOverview widgets={widgets} firstName={firstName} longDate={longDate} />;
  }

  // ── The layout (§381): the role's own, set on Settings → Roles, else Foundry's default for
  //    the kind of dashboard this is. While previewing, the previewed role's. A layout only
  //    orders and hides; every block below is still checked against what the viewer can see.
  const previewRoleKey =
    previewPerms === null ? null : viewAs === "USER" ? viewAsUser?.customRole ?? viewAsUser?.role ?? null : viewAs;
  const roleLayout =
    previewPerms === null
      ? normalizeLayout(account.data?.dashboard)
      : previewRoleKey
        ? normalizeLayout(dashboards[previewRoleKey] ?? (viewAs === "USER" && viewAsUser?.role ? dashboards[viewAsUser.role] : null))
        : null;
  const baseLayout = roleLayout ?? defaultLayout(preset);
  const live = previewPerms === null;
  // Their own arrangement (§382), with whatever the role locks put back. A preview shows the
  // role's dashboard as it is, never the previewing Admin's own.
  const resolved = live
    ? resolveLayout(baseLayout, account.data?.myDashboard ?? null)
    : { layout: baseLayout, own: false, fresh: [] as HqBlockId[] };
  const layout = resolved.layout;

  const canSeeAgentic = canSeeTasks && canSeeSignoff && canManageClientRecords;
  const tileById = new Map(widgets.map((w) => [w.id, w] as const));
  const sectionOk: Record<HqSectionId, boolean> = {
    today: true,
    "needs-you": true,
    desk: true,
    standups: canPublishRollup || canBroadcast,
    // The developer view: their own standup, tasks and clients.
    "my-day": canSeeTasks || isDeveloper,
    agentic: canSeeAgentic,
  };
  const canSee = (b: HqBlockId) => (isHqSection(b) ? sectionOk[b] : tileById.has(b));
  const blocks = layout.blocks.filter(canSee);
  // What they could put on their own dashboard, and what their role has gained since they did.
  const offered = HQ_BLOCK_IDS.filter(canSee);
  const fresh = resolved.fresh.filter(canSee);

  const saveMine = async (next: { blocks: HqBlockId[]; tabs: boolean } | null) => {
    await updateMyDashboard(
      next ? { ...next, seen: Array.from(new Set([...baseLayout.blocks, ...(account.data?.myDashboard?.seen ?? [])])) } : null,
    );
    await queryClient.invalidateQueries({ queryKey: ["account"] });
  };
  const keepFresh = async (add: boolean) => {
    setSavingFresh(true);
    try {
      await saveMine({ blocks: add ? [...layout.blocks, ...fresh] : layout.blocks, tabs: layout.tabs });
    } catch (err) {
      toast.error("Couldn't update your dashboard", err instanceof Error ? err.message : undefined);
    } finally {
      setSavingFresh(false);
    }
  };
  const freshNotice =
    live && fresh.length > 0 ? (
      <FreshBlocksNotice
        labels={fresh.map((b) => HQ_BLOCKS[b].label)}
        busy={savingFresh}
        onAdd={() => void keepFresh(true)}
        onDismiss={() => void keepFresh(false)}
      />
    ) : null;
  const editFooter = live ? (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 pt-1" data-hq-edit>
      {resolved.own ? <span className="text-[12px] text-[var(--text-4)]">Your own layout</span> : null}
      <Button type="button" variant="tertiary" size="xs" onClick={() => setEditing(true)}>
        <Squares2X2Icon aria-hidden className="h-3.5 w-3.5" />
        Edit dashboard
      </Button>
    </div>
  ) : null;
  const editor =
    live && editing ? (
      <DashboardEditorDialog
        title="Your dashboard"
        dataAttr={["my-dashboard", "1"]}
        intro={
          <>
            Arrange HQ the way you work: take off what you don&rsquo;t use, add what you do. Only you see this.
            {resolved.own ? null : " You're on your role's dashboard; change anything to make it your own."}
          </>
        }
        start={{ blocks: layout.blocks.filter(canSee), tabs: layout.tabs }}
        offered={offered}
        lockMode="respect"
        lockedByRole={(baseLayout.locked ?? []).filter(canSee)}
        fresh={fresh}
        isUnchanged={(draft) => sameLayout({ blocks: layout.blocks.filter(canSee), tabs: layout.tabs }, draft)}
        reset={
          resolved.own
            ? {
                label: "Use my role’s dashboard",
                run: async () => {
                  await saveMine(null);
                  setEditing(false);
                  toast.success("You're back on your role's dashboard");
                },
              }
            : undefined
        }
        onSave={async (draft) => {
          // Keep any block they can't see right now (a permission taken away for a while) where
          // it was, so getting it back doesn't lose their place for it.
          const unseen = layout.blocks.filter((b) => !canSee(b));
          await saveMine({ blocks: [...draft.blocks, ...unseen], tabs: draft.tabs });
          setEditing(false);
          toast.success("Dashboard saved");
        }}
        onClose={() => setEditing(false)}
      />
    ) : null;
  const has = (b: HqBlockId) => blocks.includes(b);
  const hasPerm = (p: string) => showAll || can(acct, p);

  // Today's figures follow the blocks on the page. A tabbed layout keeps the agency row it has
  // always had (tasks, Care, Pulse, next meeting); a one-page layout also gets leave, expenses
  // and HR's dates when those tiles are on it.
  const band = (
    <HqTodayBand
      access={{
        tasks: (canSeeTasks || isDeveloper) && (has("desk") || has("my-day")),
        tasksHref: has("my-day") && !has("desk") ? "#dev-tasks" : "#hq-desk",
        myStandup: has("my-day"),
        care: CARE_UI_VISIBLE && has("care") && hasPerm("support"),
        pulse: has("pulse") && hasPerm("pulse"),
        calendar: (canSeeTasks || isDeveloper) && (has("calendar") || has("my-day")),
        leave: !layout.tabs && has("team-leave"),
        expenses: !layout.tabs && has("expenses"),
        hr: !layout.tabs && has("hr"),
      }}
    />
  );

  // ── Sequential numbering, computed from what actually renders so there are never holes
  //    (01, 02, 03 …). In a tabbed layout only one tab is drawn at a time, so each tab
  //    numbers from the same starting point.
  const counter = { n: 1 };
  const draw = (b: HqBlockId | HqRenderItem, next: { n: number }): React.ReactNode => {
    const item: HqRenderItem = typeof b === "string" ? (isHqSection(b) ? { kind: "section", id: b } : { kind: "tiles", band: HQ_TILES[b].band, ids: [b] }) : b;
    if (item.kind === "tiles") {
      const tiles = item.ids.flatMap((id) => {
        const t = tileById.get(id);
        return t ? [{ ...t, number: next.n++ }] : [];
      });
      return tiles.length ? <BentoBand key={`tiles-${item.ids.join("-")}`} tiles={tiles} band={item.band} /> : null;
    }
    switch (item.id) {
      case "today":
        return null; // drawn once, at the top
      case "needs-you": {
        const index = next.n;
        if (needsVisible) next.n++;
        return <NeedsYouCard key="needs-you" index={index} onVisibilityChange={setNeedsVisible} />;
      }
      case "desk": {
        const index = next.n++;
        return (
          <div key="desk" id={layout.tabs ? undefined : "hq-desk"} className="scroll-mt-4">
            <OnYourDeskCard
              index={index}
              canApproveLeave={holds("backstage.approve")}
              canReviewExpenses={holds("backstage.expenses")}
              canSeeTasks={canSeeTasks}
              canSeeSignoff={canSeeSignoff}
            />
          </div>
        );
      }
      case "standups": {
        const rollupIndex = next.n;
        if (canPublishRollup) next.n++;
        const broadcastIndex = next.n;
        if (canBroadcast) next.n++;
        // Side by side on a wide screen (§282): the roll-up is the work, the broadcast is one
        // button, and full-width each was a strip of empty space.
        return (
          <div
            key="standups"
            id={layout.tabs ? undefined : "hq-rollup"}
            className={cn("grid scroll-mt-4 grid-cols-1 gap-3", canPublishRollup && canBroadcast && "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]")}
          >
            {canPublishRollup ? <DailyRollup index={rollupIndex} canPublish={canActuallyPublish} /> : null}
            {canBroadcast ? <BroadcastComposer index={broadcastIndex} enabled side={canPublishRollup} /> : null}
          </div>
        );
      }
      case "my-day": {
        const index = next.n;
        next.n += 3; // My day, My tasks, My clients
        return <DevOverview key="my-day" startIndex={index} showHeader={false} showBand={false} />;
      }
      case "agentic":
        return <AgenticWorkflowCard key="agentic" index={next.n++} />;
    }
  };

  const top = (
    <>
      {has("today") ? band : null}
      {isEffectiveAdmin ? <GettingStartedCard /> : null}
      {/* Someone who just joined a new business (§274); never Gitwork. Not in a preview. */}
      {live ? <MemberTourCard /> : null}
      {/* A new achievement tier is announced wherever you land; no UI of its own. */}
      {live ? <AchievementCelebrator /> : null}
      {freshNotice}
    </>
  );

  if (!layout.tabs) {
    // One page: every block in the layout's order, consecutive tiles sharing a grid.
    return (
      <div className="space-y-5" data-hq-layout="page" data-hq-preset={preset}>
        {top}
        {groupForRender(blocks).map((item) => draw(item, counter))}
        {editFooter}
        {editor}
      </div>
    );
  }

  // Tabbed (§275): Today's figures and Needs you above, everything else one tab at a time.
  // Only the open tab is mounted, so a closed tab costs no requests.
  const topBlocks = blocks.filter((b) => HQ_BLOCKS[b].tab === "top");
  const topNodes = topBlocks.map((b) => draw(b, counter));
  const available = tabsOf(blocks);
  const activeTab: HqTab | null = available.includes(tab) ? tab : available[0] ?? null;
  // One counter for the whole tab, so a card after the tiles carries on from them.
  const tabCounter = { n: counter.n };
  const tabBlocks = activeTab ? blocks.filter((b) => HQ_BLOCKS[b].tab === activeTab) : [];

  return (
    <div className="space-y-5" data-hq-layout="tabs" data-hq-preset={preset}>
      {top}
      {topNodes}
      {activeTab ? (
        <section id="hq-panel" className="scroll-mt-4 space-y-3" aria-label="More on HQ">
          {available.length > 1 ? <HqTabBar tabs={available} active={activeTab} onChange={setTab} /> : null}
          <div
            role={available.length > 1 ? "tabpanel" : undefined}
            id={`hq-tabpanel-${activeTab}`}
            aria-labelledby={available.length > 1 ? `hq-tab-${activeTab}` : undefined}
            className="space-y-3"
          >
            {groupForRender(tabBlocks).map((item) => draw(item, tabCounter))}
          </div>
        </section>
      ) : null}
      {editFooter}
      {editor}
    </div>
  );
}

/** Their role's dashboard has gained something since they made HQ their own (§382): offered, not forced. */
function FreshBlocksNotice({
  labels,
  busy,
  onAdd,
  onDismiss,
}: {
  labels: string[];
  busy: boolean;
  onAdd: () => void;
  onDismiss: () => void;
}) {
  const list = labels.length > 1 ? `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}` : labels[0];
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[10px] border border-[var(--border-2)] px-4 py-3"
      data-hq-fresh
    >
      <p className="min-w-0 flex-1 text-sm text-[var(--text-2)]">
        Your role&rsquo;s dashboard now has <span className="font-medium text-[var(--text-1)]">{list}</span>.
      </p>
      <div className="flex items-center gap-2">
        <Button type="button" variant="tertiary" size="xs" disabled={busy} onClick={onDismiss}>
          Not now
        </Button>
        <Button type="button" variant="secondary" size="xs" loading={busy} onClick={onAdd}>
          Add to mine
        </Button>
      </div>
    </div>
  );
}

/** The HQ panel's tabs (§275); which show, and in what order, follows the layout (§381). */
type HqTab = Exclude<HqTabId, "top">;
const HQ_TABS = Object.keys(HQ_TAB_LABEL) as HqTab[];
const HQ_TAB_KEY = "foundry.hq.tab.v1";
/** In-page links that open a tab: the figure row's "My tasks" and older bookmarks. */
const HASH_TAB: Record<string, HqTab> = { "#hq-desk": "desk", "#hq-rollup": "standups", "#dev-tasks": "myday", "#dev-myday": "myday" };

/** The settings tab bar's segmented control, as tabs; arrow keys move between them. */
function HqTabBar({ tabs, active, onChange }: { tabs: HqTab[]; active: HqTab; onChange: (t: HqTab) => void }) {
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const i = tabs.indexOf(active);
    const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    onChange(next);
    document.getElementById(`hq-tab-${next}`)?.focus();
  };
  return (
    <div role="tablist" aria-label="HQ" className={segmentedTabsClass} onKeyDown={onKeyDown} data-hq-tabs>
      {tabs.map((t) => (
        <button
          key={t}
          id={`hq-tab-${t}`}
          type="button"
          role="tab"
          aria-selected={t === active}
          aria-controls={`hq-tabpanel-${t}`}
          tabIndex={t === active ? 0 : -1}
          onClick={() => onChange(t)}
          className={segmentedTabClass(t === active)}
        >
          {HQ_TAB_LABEL[t]}
        </button>
      ))}
    </div>
  );
}
