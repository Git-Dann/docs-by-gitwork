/**
 * A dashboard's layout (§381): which of HQ's blocks it shows, in what order, and whether the
 * blocks below the figures are grouped into tabs. Pure, shared by HQ, the editor on
 * Settings → Roles and the server that stores it.
 *
 * A layout never grants anything: HQ drops a block its viewer can't see, and the server
 * refuses the data anyway. Each role's layout is the business's choice
 * (`Workspace.roleDashboards`); a role without one gets Foundry's default for the kind of
 * dashboard it is (`defaultLayout`, picked by `hqPresetFor`).
 */

import { HQ_TILES, HQ_TILE_IDS, type HqPreset, type HqTileId } from "@/lib/hq-tiles";

/** HQ's sections that aren't tiles. */
export const HQ_SECTION_IDS = ["today", "needs-you", "desk", "standups", "my-day", "agentic"] as const;
export type HqSectionId = (typeof HQ_SECTION_IDS)[number];

export type HqBlockId = HqSectionId | HqTileId;
export const HQ_BLOCK_IDS: readonly HqBlockId[] = [...HQ_SECTION_IDS, ...HQ_TILE_IDS];

/** The tab a block sits under when a layout groups into tabs. "top" stays above the tabs. */
export type HqTabId = "top" | "desk" | "standups" | "myday" | "clients" | "inbox" | "workspace";

export const HQ_TAB_LABEL: Record<Exclude<HqTabId, "top">, string> = {
  desk: "Desk",
  standups: "Standups",
  myday: "My day",
  clients: "Clients",
  inbox: "Mail & calendar",
  workspace: "Workspace",
};

export interface HqBlockDef {
  id: HqBlockId;
  label: string;
  /** One line for the editor: what the block shows. */
  description: string;
  tab: HqTabId;
  /** "tile" blocks sit in the bento grid; consecutive tiles share one. */
  kind: "section" | "tile";
  /**
   * Permissions a role needs to see it, any one of them (Admins see everything). Empty means
   * everyone. Only a hint for the editor: HQ checks access itself.
   */
  needsAny: readonly string[];
}

const SECTIONS: Record<HqSectionId, HqBlockDef> = {
  today: {
    id: "today",
    label: "Today's figures",
    description: "A row of big numbers for what's on the dashboard: tasks, leave, expenses and so on.",
    tab: "top",
    kind: "section",
    needsAny: [],
  },
  "needs-you": {
    id: "needs-you",
    label: "Needs you",
    description: "One ranked list of what's waiting on this person.",
    tab: "top",
    kind: "section",
    needsAny: [],
  },
  desk: {
    id: "desk",
    label: "On your desk",
    description: "Overdue tasks, approvals and sign-offs, dealt with in place.",
    tab: "desk",
    kind: "section",
    needsAny: [],
  },
  standups: {
    id: "standups",
    label: "Standups",
    description: "Today's standups across the team, and a message to everyone.",
    tab: "standups",
    kind: "section",
    needsAny: ["tasks.publish"],
  },
  "my-day": {
    id: "my-day",
    label: "My day, tasks and clients",
    description: "Their own standup, open tasks and the clients they work on.",
    tab: "myday",
    kind: "section",
    needsAny: ["clients"],
  },
  agentic: {
    id: "agentic",
    label: "Agentic workflow",
    description: "Where client work stands from enquiry to delivery.",
    tab: "workspace",
    kind: "section",
    needsAny: ["clients.manage"],
  },
};

const TILE_DESCRIPTION: Record<HqTileId, string> = {
  clients: "The client list.",
  mail: "Their Gmail inbox.",
  calendar: "Their next meetings.",
  pulse: "Pulse scans and scores.",
  care: "Client support queues.",
  docs: "Documents out for review and signing.",
  launchpad: "What clients still owe us.",
  "team-leave": "Leave to approve and who's off next.",
  expenses: "Expense claims to review.",
  hr: "HR dates coming up and records missing details.",
};

export const HQ_BLOCKS: Record<HqBlockId, HqBlockDef> = {
  ...SECTIONS,
  ...(Object.fromEntries(
    HQ_TILE_IDS.map((id) => {
      const t = HQ_TILES[id];
      const tab: HqTabId = t.tab;
      return [id, { id, label: t.label, description: TILE_DESCRIPTION[id], tab, kind: "tile", needsAny: t.module ? [t.module] : [] }];
    }),
  ) as unknown as Record<HqTileId, HqBlockDef>),
};

export interface HqLayout {
  /** Shown blocks, in order. */
  blocks: HqBlockId[];
  /** Group the blocks below Today's figures and Needs you into tabs (the agency dashboard, §275). */
  tabs: boolean;
}

export const HQ_LAYOUT_MAX_BLOCKS = HQ_BLOCK_IDS.length;

const ALL_TILES_AFTER = (first: readonly HqBlockId[]): HqBlockId[] => [
  ...first,
  ...HQ_TILE_IDS.filter((id) => !first.includes(id)),
];

/** Foundry's default for each kind of dashboard. The agency one is HQ as it was before §381. */
export function defaultLayout(preset: HqPreset): HqLayout {
  switch (preset) {
    case "team":
      return { blocks: ["today", "my-day"], tabs: false };
    case "hr":
      // HR's own work first; anything else they were given follows (§380).
      return { blocks: ["today", "needs-you", "desk", ...ALL_TILES_AFTER(["hr", "team-leave", "expenses"])], tabs: false };
    case "guest":
      return { blocks: [...HQ_TILE_IDS], tabs: false };
    case "agency":
    default:
      return {
        blocks: [
          "today",
          "needs-you",
          "desk",
          "standups",
          "clients",
          "mail",
          "calendar",
          "pulse",
          "care",
          "docs",
          "launchpad",
          "team-leave",
          "expenses",
          "hr",
          "agentic",
        ],
        tabs: true,
      };
  }
}

export function isHqBlockId(value: unknown): value is HqBlockId {
  return typeof value === "string" && (HQ_BLOCK_IDS as readonly string[]).includes(value);
}

/**
 * A stored layout, cleaned: unknown blocks dropped (a block Foundry retired), duplicates
 * dropped, `tabs` a boolean. Null when there's nothing usable, so HQ falls back to the
 * default rather than drawing an empty page.
 */
export function normalizeLayout(raw: unknown): HqLayout | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { blocks?: unknown; tabs?: unknown };
  if (!Array.isArray(r.blocks)) return null;
  const blocks: HqBlockId[] = [];
  for (const b of r.blocks) if (isHqBlockId(b) && !blocks.includes(b)) blocks.push(b);
  if (blocks.length === 0) return null;
  return { blocks, tabs: r.tabs === true };
}

/** `Workspace.roleDashboards`, cleaned: role key → layout. Unusable entries are dropped. */
export function normalizeRoleDashboards(raw: unknown): Record<string, HqLayout> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, HqLayout> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const layout = normalizeLayout(value);
    if (layout && key.length <= 80) out[key] = layout;
  }
  return out;
}

/** Whether a role with these permissions can see a block (Admins see everything). */
export function roleCanSeeBlock(block: HqBlockId, permissions: readonly string[], isAdmin: boolean): boolean {
  if (isAdmin) return true;
  const needs = HQ_BLOCKS[block].needsAny;
  return needs.length === 0 || needs.some((p) => permissions.includes(p));
}

export function sameLayout(a: HqLayout | null, b: HqLayout | null): boolean {
  if (!a || !b) return a === b;
  return a.tabs === b.tabs && a.blocks.length === b.blocks.length && a.blocks.every((x, i) => x === b.blocks[i]);
}

/**
 * Blocks to draw, in order, with consecutive tiles of one band grouped so they share a
 * bento grid (a feed band and a summary band never mix).
 */
export type HqRenderItem = { kind: "section"; id: HqSectionId } | { kind: "tiles"; band: "feed" | "summary"; ids: HqTileId[] };

export function groupForRender(blocks: readonly HqBlockId[]): HqRenderItem[] {
  const out: HqRenderItem[] = [];
  for (const id of blocks) {
    if ((HQ_SECTION_IDS as readonly string[]).includes(id)) {
      out.push({ kind: "section", id: id as HqSectionId });
      continue;
    }
    const tile = id as HqTileId;
    const band = HQ_TILES[tile].band;
    const last = out[out.length - 1];
    if (last && last.kind === "tiles" && last.band === band) last.ids.push(tile);
    else out.push({ kind: "tiles", band, ids: [tile] });
  }
  return out;
}

/** The tabs a tabbed layout shows, in the order their first block appears. */
export function tabsOf(blocks: readonly HqBlockId[]): Exclude<HqTabId, "top">[] {
  const tabs: Exclude<HqTabId, "top">[] = [];
  for (const b of blocks) {
    const t = HQ_BLOCKS[b].tab;
    if (t !== "top" && !tabs.includes(t)) tabs.push(t);
  }
  return tabs;
}
