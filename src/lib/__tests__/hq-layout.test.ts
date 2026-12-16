import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HQ_BLOCKS,
  HQ_BLOCK_IDS,
  defaultLayout,
  groupForRender,
  normalizeLayout,
  normalizeRoleDashboards,
  roleCanSeeBlock,
  tabsOf,
} from "@/lib/hq-layout";

const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");

describe("Foundry's default dashboards (§381)", () => {
  it("keeps the agency dashboard as it was: figures, Needs you, then five tabs in order", () => {
    const l = defaultLayout("agency");
    expect(l.tabs).toBe(true);
    expect(l.blocks.slice(0, 2)).toEqual(["today", "needs-you"]);
    expect(tabsOf(l.blocks)).toEqual(["desk", "standups", "clients", "inbox", "workspace"]);
  });

  it("keeps the developer view: figures, then their day, tasks and clients", () => {
    expect(defaultLayout("team")).toEqual({ blocks: ["today", "my-day"], tabs: false });
  });

  it("puts HR's own work first on one page, with everything else after", () => {
    const l = defaultLayout("hr");
    expect(l.tabs).toBe(false);
    expect(l.blocks.slice(0, 6)).toEqual(["today", "needs-you", "desk", "hr", "team-leave", "expenses"]);
    expect(l.blocks).toContain("docs");
  });
});

describe("a stored layout", () => {
  it("drops unknown and repeated blocks, and falls back when nothing's left", () => {
    expect(normalizeLayout({ blocks: ["today", "nope", "today", "hr"], tabs: "yes" })).toEqual({ blocks: ["today", "hr"], tabs: false });
    expect(normalizeLayout({ blocks: ["nope"], tabs: true })).toBeNull();
    expect(normalizeLayout(null)).toBeNull();
    expect(normalizeLayout({ blocks: "today" })).toBeNull();
  });

  it("cleans a business's role dashboards, keeping only usable ones", () => {
    expect(
      normalizeRoleDashboards({ STAFF: { blocks: ["hr"], tabs: false }, ADMIN: { blocks: [] }, "custom-x": "junk" }),
    ).toEqual({ STAFF: { blocks: ["hr"], tabs: false } });
    expect(normalizeRoleDashboards([])).toEqual({});
  });
});

describe("drawing a layout", () => {
  it("groups neighbouring tiles of one band, and never mixes feeds with figures", () => {
    expect(groupForRender(["today", "hr", "team-leave", "clients", "mail", "pulse", "desk"])).toEqual([
      { kind: "section", id: "today" },
      { kind: "tiles", band: "summary", ids: ["hr", "team-leave"] },
      { kind: "tiles", band: "feed", ids: ["clients", "mail"] },
      { kind: "tiles", band: "summary", ids: ["pulse"] },
      { kind: "section", id: "desk" },
    ]);
  });

  it("orders tabs by where their first block sits", () => {
    expect(tabsOf(["today", "pulse", "desk", "clients"])).toEqual(["workspace", "desk", "clients"]);
  });

  it("knows which blocks a role can see, for the editor's hint", () => {
    expect(roleCanSeeBlock("hr", ["hr.manage"], false)).toBe(true);
    expect(roleCanSeeBlock("hr", ["clients"], false)).toBe(false);
    expect(roleCanSeeBlock("needs-you", [], false)).toBe(true);
    expect(roleCanSeeBlock("standups", [], true)).toBe(true);
  });

  it("describes every block", () => {
    for (const id of HQ_BLOCK_IDS) {
      expect(HQ_BLOCKS[id].label, id).toBeTruthy();
      expect(HQ_BLOCKS[id].description, id).toBeTruthy();
    }
  });
});

describe("HQ follows the layout without widening anyone's access", () => {
  const src = read("src/components/app-overview.tsx");

  it("draws the role's layout, or Foundry's default, and the previewed role's in a preview", () => {
    expect(src).toMatch(/const layout = roleLayout \?\? defaultLayout\(preset\)/);
    expect(src).toMatch(/normalizeLayout\(account\.data\?\.dashboard\)/);
    expect(src).toMatch(/dashboards\[previewRoleKey\]/);
  });

  it("drops a block the viewer can't see before drawing anything", () => {
    expect(src).toMatch(/const blocks = layout\.blocks\.filter\(\(b\) => \(isHqSection\(b\) \? sectionOk\[b\] : tileById\.has\(b\)\)\)/);
    // Tiles come from `widgets`, which is filtered by permission.
    expect(src).toMatch(/const tileById = new Map\(widgets\.map/);
  });

  it("keeps guests on their own view, outside any layout", () => {
    const guest = src.indexOf("return <GuestOverview");
    expect(guest).toBeGreaterThan(-1);
    expect(guest).toBeLessThan(src.indexOf("const layout = roleLayout"));
  });
});

describe("role dashboards are set by Super Admins only", () => {
  it("PUT /api/roles/[key]/dashboard is Super Admin, audit-logged, and refuses guests and strangers", () => {
    const route = read("src/app/api/roles/[key]/dashboard/route.ts");
    expect(route).toMatch(/assertSuperAdmin\(actor\)/);
    expect(route).toMatch(/action: "roles\.dashboard\.updated"/);
    const server = read("src/server/role-dashboards.ts");
    expect(server).toMatch(/roleKey !== "GUEST"/);
    expect(server).toMatch(/status = 404/);
  });

  it("hands the layouts to Admins only, and each person their own role's", () => {
    expect(read("src/app/api/roles/route.ts")).toMatch(/const dashboards = admin \? await getRoleDashboards/);
    expect(read("src/app/api/account/route.ts")).toMatch(/dashboard: dashboardForRole\(/);
  });

  it("is an additive column", () => {
    expect(read("prisma/schema.prisma")).toMatch(/roleDashboards\s+Json\?/);
  });
});
