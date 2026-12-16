import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HQ_TILES, HQ_TILE_IDS, hqPresetFor, orderTiles } from "@/lib/hq-tiles";
import { DEFAULT_ROLE_PERMISSIONS, PEOPLE_OPS_PERMISSIONS } from "@/types/auth";

const preset = (role: string, permissions: readonly string[], extra: Partial<Parameters<typeof hqPresetFor>[0]> = {}) =>
  hqPresetFor({ role, permissions, isExternal: false, ...extra });

describe("which dashboard someone gets (§380)", () => {
  it("gives HR (people, not clients) the HR dashboard, whatever the role is called", () => {
    expect(preset("STAFF", PEOPLE_OPS_PERMISSIONS)).toBe("hr");
    // Any one people permission is enough.
    expect(preset("STAFF", ["backstage", "backstage.approve"])).toBe("hr");
    expect(preset("STAFF", ["backstage.expenses"])).toBe("hr");
    expect(preset("STAFF", ["hr.manage"])).toBe("hr");
  });

  it("keeps someone who also works on clients on the agency or developer view", () => {
    expect(preset("STAFF", [...PEOPLE_OPS_PERMISSIONS, "clients", "seeAllClients"])).toBe("agency");
    expect(preset("STAFF", [...PEOPLE_OPS_PERMISSIONS, "clients"])).toBe("team");
  });

  it("never gives an Admin, a developer or a guest the HR dashboard", () => {
    expect(preset("ADMIN", PEOPLE_OPS_PERMISSIONS)).toBe("agency");
    expect(preset("SUPER_ADMIN", [])).toBe("agency");
    expect(preset("DEVELOPER", PEOPLE_OPS_PERMISSIONS)).toBe("team");
    expect(preset("GUEST", PEOPLE_OPS_PERMISSIONS, { isExternal: true })).toBe("guest");
    expect(preset("GUEST", ["clients"], { isExternal: true })).toBe("guest");
  });

  it("matches the old developer rule, and keeps View as Staff on the agency grid", () => {
    expect(preset("DEVELOPER", [])).toBe("team");
    // A developer's default permissions: some clients, not all.
    expect(preset("STAFF", DEFAULT_ROLE_PERMISSIONS.DEVELOPER ?? [])).toBe("team");
    expect(preset("STAFF", ["clients"], { previewingStaffPreset: true })).toBe("agency");
    expect(preset("STAFF", ["clients", "seeAllClients", "pulse"])).toBe("agency");
  });

  it("someone with nothing people-shaped and no clients stays on the agency dashboard", () => {
    expect(preset("STAFF", ["pulse", "proposals"])).toBe("agency");
  });
});

describe("the tile catalogue", () => {
  it("has one entry per id, each needing a permission", () => {
    for (const id of HQ_TILE_IDS) {
      expect(HQ_TILES[id].id).toBe(id);
      expect(HQ_TILES[id].module, id).toBeTruthy();
    }
  });

  it("keeps client-work feeds behind Portal and people tiles behind their permissions", () => {
    expect(HQ_TILES.mail.module).toBe("clients");
    expect(HQ_TILES.calendar.module).toBe("clients");
    expect(HQ_TILES["team-leave"].module).toBe("backstage.approve");
    expect(HQ_TILES.expenses.module).toBe("backstage.expenses");
    expect(HQ_TILES.hr.module).toBe("hr.manage");
  });

  it("puts HR's own tiles first on the HR dashboard, and only reorders", () => {
    const tiles = (["docs", "expenses", "pulse", "hr", "team-leave"] as const).map((id) => ({ id }));
    expect(orderTiles(tiles, "hr").map((t) => t.id)).toEqual(["hr", "team-leave", "expenses", "pulse", "docs"]);
    expect(orderTiles(tiles, "agency").map((t) => t.id)).toEqual(["pulse", "docs", "team-leave", "expenses", "hr"]);
    expect(orderTiles(tiles, "hr")).toHaveLength(tiles.length);
  });

  it("HQ draws every tile from the catalogue, and filters by permission before any preset", () => {
    const src = readFileSync(join(process.cwd(), "src/components/app-overview.tsx"), "utf8");
    expect(src).toMatch(/const GRID: GridEntry\[\] = HQ_TILE_IDS\.filter/);
    expect(src).toMatch(/!g\.module \|\| resolvedPermissions\.includes\(g\.module\)/);
    expect(src).toMatch(/tiles=\{orderTiles\(widgets, "hr"\)\}/);
    // The preset is chosen for the role being drawn (the previewed one), not the previewer's.
    expect(src).toMatch(/hqPresetFor\(\{\s+role: viewRole,\s+permissions: resolvedPermissions/);
  });
});
