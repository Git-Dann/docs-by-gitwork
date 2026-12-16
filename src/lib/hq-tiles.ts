/**
 * Foundry HQ's tiles and which dashboard a person gets (§380). Pure: no React, no fetching,
 * so the choice is tested on its own and the same catalogue can drive role defaults and
 * personal layouts later.
 *
 * A tile's `module` is the permission it needs; HQ never draws a tile its viewer can't see,
 * and the server refuses the data anyway. `presets` only decides ORDER and where a tile
 * sits, never whether someone may see it.
 */

import { isAtLeast } from "@/types/auth";

/** Which dashboard someone gets. */
export type HqPreset = "guest" | "team" | "hr" | "agency";

/** The tabs of the agency dashboard a tile lives under (§275). */
export type HqTileTab = "clients" | "inbox" | "workspace";

export interface HqTileDef {
  id: HqTileId;
  /** What the tile is, for the person choosing it (later: Edit dashboard). */
  label: string;
  /** "feed" tiles are tall lists; "summary" tiles are short figures. */
  band: "feed" | "summary";
  /** The permission needed to see it; undefined = everyone. */
  module?: string;
  /** Shown only when the business uses the feature, or the viewer has Google. */
  requires?: "launchpad" | "google";
  /** Where it sits on the agency dashboard. */
  tab: HqTileTab;
}

export const HQ_TILE_IDS = [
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
] as const;
export type HqTileId = (typeof HQ_TILE_IDS)[number];

export const HQ_TILES: Record<HqTileId, HqTileDef> = {
  clients: { id: "clients", label: "Clients", band: "feed", module: "clients", tab: "clients" },
  // Gmail and Calendar are client-work feeds, so they come with Portal. Someone who runs the
  // team rather than client work (HR) doesn't get them (Nov 2026).
  mail: { id: "mail", label: "Mail", band: "feed", module: "clients", requires: "google", tab: "inbox" },
  calendar: { id: "calendar", label: "Calendar", band: "feed", module: "clients", requires: "google", tab: "inbox" },
  pulse: { id: "pulse", label: "Pulse", band: "summary", module: "pulse", tab: "workspace" },
  care: { id: "care", label: "Care", band: "summary", module: "support", tab: "workspace" },
  docs: { id: "docs", label: "Docs", band: "summary", module: "proposals", tab: "workspace" },
  launchpad: { id: "launchpad", label: "Launchpad", band: "summary", module: "clients", requires: "launchpad", tab: "workspace" },
  // For leave approvers and HR. The server scopes both to the people the viewer looks after.
  "team-leave": { id: "team-leave", label: "Team leave", band: "summary", module: "backstage.approve", tab: "workspace" },
  expenses: { id: "expenses", label: "Expenses", band: "summary", module: "backstage.expenses", tab: "workspace" },
  hr: { id: "hr", label: "HR", band: "summary", module: "hr.manage", tab: "workspace" },
};

/** The order each dashboard puts its tiles in. A tile not listed comes after, in catalogue order. */
export const HQ_PRESET_ORDER: Record<Exclude<HqPreset, "team">, readonly HqTileId[]> = {
  agency: HQ_TILE_IDS,
  guest: HQ_TILE_IDS,
  // HR's own work first: what's coming up, leave, expenses. Anything else they were given
  // (Docs, Pulse) follows.
  hr: ["hr", "team-leave", "expenses"],
};

/** The permissions that make someone's day about people rather than clients. */
export const HR_PERMISSIONS = ["hr.manage", "backstage.approve", "backstage.expenses"] as const;

/**
 * Which dashboard this person gets, from what they can do (not from what their role is
 * called, which each business names for itself):
 *
 * - **guest**: someone outside the business.
 * - **team**: works on some clients, not all of them: the developer view.
 * - **hr**: looks after people (HR, leave or expenses) and doesn't work on clients.
 * - **agency**: everyone else, Admins and Super Admins included.
 *
 * `role` is the role HQ is drawn for (the previewed one in a preview), so a preview never
 * keeps the previewer's Admin view.
 */
export function hqPresetFor(input: {
  role: string;
  permissions: readonly string[];
  isExternal: boolean;
  /** "View as Staff" keeps the agency grid it has always shown (see app-overview.tsx). */
  previewingStaffPreset?: boolean;
}): HqPreset {
  const { role, permissions, isExternal, previewingStaffPreset = false } = input;
  if (isExternal) return "guest";
  if (isAtLeast(role, "ADMIN")) return "agency";
  if (role === "DEVELOPER") return "team";
  const clients = permissions.includes("clients");
  if (!previewingStaffPreset && clients && !permissions.includes("seeAllClients")) return "team";
  if (!clients && HR_PERMISSIONS.some((p) => permissions.includes(p))) return "hr";
  return "agency";
}

/** Tile ids in the order a dashboard shows them. Only reorders: the caller filters by access. */
export function orderTiles<T extends { id: HqTileId }>(tiles: readonly T[], preset: HqPreset): T[] {
  const order = preset === "team" ? HQ_TILE_IDS : HQ_PRESET_ORDER[preset];
  const rank = (id: HqTileId) => {
    const i = order.indexOf(id);
    return i === -1 ? order.length + HQ_TILE_IDS.indexOf(id) : i;
  };
  return [...tiles].sort((a, b) => rank(a.id) - rank(b.id));
}
