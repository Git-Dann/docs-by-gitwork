/**
 * A dashboard's layout (§381): which of HQ's blocks it shows, in what order, and whether the
 * blocks below the figures are grouped into tabs. Pure, shared by HQ, the editor on
 * Settings → Roles and the server that stores it.
 *
 * A layout never grants anything: HQ drops a block its viewer can't see, and the server
 * refuses the data anyway. Each role's layout is the business's choice
 * (`Workspace.roleDashboards`); a role without one gets Foundry's default for the kind of
 * dashboard it is (`defaultLayout`, picked by `hqPresetFor`).
 *
 * Each person can then make it their own (§382, `WorkspaceMember.dashboardLayout`): take
 * anything off, add anything they can see, reorder. A block the role's layout locks stays on
 * whatever they do (`resolveLayout`).
 */

import { HQ_TILES, HQ_TILE_IDS, hqPresetFor, type HqPreset, type HqTileId } from "@/lib/hq-tiles";
import { isAtLeast } from "@/types/auth";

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
  /**
   * Role layouts only (§382): blocks a Super Admin locked on, which nobody holding the role can
   * take off their own dashboard. Always a subset of `blocks`; left out when there are none.
   */
  locked?: HqBlockId[];
}

/** One person's own dashboard (§382). */
export interface HqPersonalLayout {
  blocks: HqBlockId[];
  tabs: boolean;
  /**
   * The role's blocks this person had already seen when they last saved. A block their role
   * gains afterwards isn't in it, so HQ can offer it to them rather than force it on.
   */
  seen: HqBlockId[];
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
  const blocks = cleanBlocks(r.blocks);
  if (blocks.length === 0) return null;
  const locked = cleanBlocks((r as { locked?: unknown }).locked).filter((b) => blocks.includes(b));
  return locked.length ? { blocks, tabs: r.tabs === true, locked } : { blocks, tabs: r.tabs === true };
}

function cleanBlocks(raw: unknown): HqBlockId[] {
  const out: HqBlockId[] = [];
  if (Array.isArray(raw)) for (const b of raw) if (isHqBlockId(b) && !out.includes(b)) out.push(b);
  return out;
}

/** `WorkspaceMember.dashboardLayout`, cleaned. Null when unusable, so the role's layout applies. */
export function normalizePersonalLayout(raw: unknown): HqPersonalLayout | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as { blocks?: unknown; tabs?: unknown; seen?: unknown };
  if (!Array.isArray(r.blocks)) return null;
  const blocks = cleanBlocks(r.blocks);
  if (blocks.length === 0) return null;
  return { blocks, tabs: r.tabs === true, seen: cleanBlocks(r.seen) };
}

/** The dashboard a person actually gets (§382), from their role's layout and their own. */
export interface ResolvedLayout {
  layout: HqLayout;
  /** True when it's their own arrangement rather than their role's. */
  own: boolean;
  /** Blocks their role has gained since they made it their own: offered, never forced. */
  fresh: HqBlockId[];
}

/**
 * Their own layout if they have one, with every block the role locks put back where the role
 * has it (after the nearest block before it that they kept). Today's figures stay first.
 */
export function resolveLayout(role: HqLayout, personal: HqPersonalLayout | null): ResolvedLayout {
  if (!personal) return { layout: { blocks: [...role.blocks], tabs: role.tabs }, own: false, fresh: [] };
  // Today's figures first before anything is put back, so a block the role has after them
  // lands after them, not wherever Today happened to sit in the stored list.
  const blocks = personal.blocks.includes("today")
    ? ["today" as HqBlockId, ...personal.blocks.filter((b) => b !== "today")]
    : [...personal.blocks];
  for (const lockedBlock of role.locked ?? []) {
    if (blocks.includes(lockedBlock)) continue;
    const at = role.blocks.indexOf(lockedBlock);
    let insertAt = 0;
    for (let i = at - 1; i >= 0; i--) {
      const j = blocks.indexOf(role.blocks[i]);
      if (j >= 0) {
        insertAt = j + 1;
        break;
      }
    }
    blocks.splice(insertAt, 0, lockedBlock);
  }
  const ordered = blocks.includes("today") ? ["today" as HqBlockId, ...blocks.filter((b) => b !== "today")] : blocks;
  const fresh = role.blocks.filter((b) => !ordered.includes(b) && !personal.seen.includes(b));
  return { layout: { blocks: ordered, tabs: personal.tabs }, own: true, fresh };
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
  const same = (x: readonly HqBlockId[], y: readonly HqBlockId[]) => x.length === y.length && x.every((v, i) => v === y[i]);
  return a.tabs === b.tabs && same(a.blocks, b.blocks) && same(a.locked ?? [], b.locked ?? []);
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

/**
 * The dashboard a person gets, ready to draw: their role's layout (or Foundry's default for their
 * kind of role), their own arrangement on top, and only the blocks their permissions reach.
 *
 * For a client that draws HQ itself, the iOS app through `/api/me`, so the layout rules live here
 * once rather than being re-implemented on the phone. The web's HQ applies finer checks to some
 * sections after this (it knows what each tile actually loaded); the server refuses the data
 * behind any block regardless, so this decides what's offered, never what's allowed.
 */
export function resolvedHomeLayout(input: {
  role: string;
  permissions: readonly string[];
  isExternal: boolean;
  roleLayout: HqLayout | null;
  personal: HqPersonalLayout | null;
}): { preset: HqPreset; blocks: HqBlockId[]; tabs: boolean; own: boolean } {
  const preset = hqPresetFor({ role: input.role, permissions: input.permissions, isExternal: input.isExternal });
  const resolved = resolveLayout(input.roleLayout ?? defaultLayout(preset), input.personal);
  const isAdmin = isAtLeast(input.role, "ADMIN");
  return {
    preset,
    blocks: resolved.layout.blocks.filter((b) => roleCanSeeBlock(b, input.permissions, isAdmin)),
    tabs: resolved.layout.tabs,
    own: resolved.own,
  };
}
