import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolvedHomeLayout,
  HQ_BLOCKS,
  HQ_BLOCK_IDS,
  defaultLayout,
  groupForRender,
  normalizeLayout,
  normalizePersonalLayout,
  normalizeRoleDashboards,
  resolveLayout,
  roleCanSeeBlock,
  sameLayout,
  tabsOf,
  type HqLayout,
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
    expect(src).toMatch(/const baseLayout = roleLayout \?\? defaultLayout\(preset\)/);
    expect(src).toMatch(/normalizeLayout\(account\.data\?\.dashboard\)/);
    expect(src).toMatch(/dashboards\[previewRoleKey\]/);
  });

  it("drops a block the viewer can't see before drawing anything", () => {
    expect(src).toMatch(/const canSee = \(b: HqBlockId\) => \(isHqSection\(b\) \? sectionOk\[b\] : tileById\.has\(b\)\)/);
    expect(src).toMatch(/const blocks = layout\.blocks\.filter\(canSee\)/);
    // What a person may add to their own dashboard is limited the same way (§382).
    expect(src).toMatch(/const offered = HQ_BLOCK_IDS\.filter\(canSee\)/);
    // Tiles come from `widgets`, which is filtered by permission.
    expect(src).toMatch(/const tileById = new Map\(widgets\.map/);
  });

  it("keeps guests on their own view, outside any layout", () => {
    const guest = src.indexOf("return <GuestOverview");
    expect(guest).toBeGreaterThan(-1);
    expect(guest).toBeLessThan(src.indexOf("const baseLayout = roleLayout"));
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
    // Built once in the shared profile (/api/account and the app's /api/me both spread it).
    expect(read("src/server/account-profile.ts")).toMatch(/dashboard: dashboardForRole\(/);
    expect(read("src/app/api/account/route.ts")).toMatch(/\.\.\.profileFields/);
  });

  it("is an additive column", () => {
    expect(read("prisma/schema.prisma")).toMatch(/roleDashboards\s+Json\?/);
  });
});

describe("each person's own dashboard (§382)", () => {
  const role: HqLayout = { blocks: ["today", "needs-you", "desk", "hr", "team-leave", "expenses"], tabs: false, locked: ["needs-you", "hr"] };

  it("keeps a role's locks, only on blocks it shows", () => {
    expect(normalizeLayout({ blocks: ["today", "hr"], tabs: false, locked: ["hr", "pulse", "nope", "hr"] })).toEqual({
      blocks: ["today", "hr"],
      tabs: false,
      locked: ["hr"],
    });
    expect(normalizeLayout({ blocks: ["today"], tabs: false, locked: [] })).toEqual({ blocks: ["today"], tabs: false });
    expect(sameLayout({ blocks: ["today"], tabs: false }, { blocks: ["today"], tabs: false, locked: ["today"] })).toBe(false);
  });

  it("cleans a stored personal layout, and drops one with nothing on it", () => {
    expect(normalizePersonalLayout({ blocks: ["hr", "x", "hr"], tabs: true, seen: ["desk", "y"] })).toEqual({
      blocks: ["hr"],
      tabs: true,
      seen: ["desk"],
    });
    expect(normalizePersonalLayout({ blocks: [], tabs: false, seen: [] })).toBeNull();
    expect(normalizePersonalLayout(["hr"])).toBeNull();
    expect(normalizePersonalLayout(null)).toBeNull();
  });

  it("uses the role's layout until the person makes it their own", () => {
    const r = resolveLayout(role, null);
    expect(r).toEqual({ layout: { blocks: role.blocks, tabs: false }, own: false, fresh: [] });
    // A copy: HQ can't change the role's layout by changing what it draws.
    expect(r.layout.blocks).not.toBe(role.blocks);
  });

  it("draws their own order and choices, putting a locked block back where the role has it", () => {
    const mine = { blocks: ["expenses", "desk", "today"] as HqLayout["blocks"], tabs: true, seen: role.blocks };
    const r = resolveLayout(role, mine);
    expect(r.own).toBe(true);
    expect(r.layout.tabs).toBe(true);
    // Today first; Needs you (locked) after nothing they kept, so at the start; HR (locked)
    // after Desk, the nearest block before it in the role's layout that they kept.
    expect(r.layout.blocks).toEqual(["today", "needs-you", "expenses", "desk", "hr"]);
    expect(r.fresh).toEqual([]);
  });

  it("offers a block the role gained after they saved, and never one they'd already seen", () => {
    const mine = { blocks: ["today", "desk"] as HqLayout["blocks"], tabs: false, seen: ["today", "desk", "hr", "expenses"] as HqLayout["blocks"] };
    const r = resolveLayout({ blocks: ["today", "desk", "hr", "expenses", "pulse"], tabs: false }, mine);
    expect(r.fresh).toEqual(["pulse"]);
    expect(r.layout.blocks).toEqual(["today", "desk"]);
  });
});

describe("a person's own dashboard is theirs alone (§382)", () => {
  it("PUT /api/account/dashboard writes the caller's own membership, never in a preview", () => {
    const route = read("src/app/api/account/dashboard/route.ts");
    expect(route).toMatch(/if \(user\.previewedBy\) return apiError/);
    expect(route).toMatch(/setMemberDashboard\(user\.membershipId, /);
    // No member id is read from the request.
    expect(route).not.toMatch(/memberId|membershipId:/);
  });

  it("is an additive column, read by /api/account", () => {
    expect(read("prisma/schema.prisma")).toMatch(/dashboardLayout\s+Json\?/);
    expect(read("src/server/account-profile.ts")).toMatch(/myDashboard: normalizePersonalLayout\(/);
    expect(read("src/app/api/account/route.ts")).toContain("accountProfile(");
  });

  it("HQ shows the previewed role's dashboard in a preview, not the Admin's own", () => {
    const src = read("src/components/app-overview.tsx");
    expect(src).toMatch(/const resolved = live\s*\? resolveLayout\(baseLayout, account\.data\?\.myDashboard \?\? null\)/);
    expect(src).toMatch(/const editFooter = live \?/);
  });
});

describe("resolvedHomeLayout (the dashboard /api/me sends the iOS app)", () => {
  it("gives a developer with no role layout Foundry's team default", () => {
    const home = resolvedHomeLayout({ role: "DEVELOPER", permissions: ["clients"], isExternal: false, roleLayout: null, personal: null });
    expect(home.preset).toBe("team");
    expect(home.blocks).toEqual(["today", "my-day"]);
    expect(home.own).toBe(false);
  });

  it("drops a block the person's permissions don't reach, and keeps the order", () => {
    const home = resolvedHomeLayout({
      role: "STAFF",
      permissions: ["clients"],
      isExternal: false,
      roleLayout: { blocks: ["today", "pulse", "clients", "hr"], tabs: true },
      personal: null,
    });
    expect(home.blocks).toEqual(["today", "clients"]);
    expect(home.tabs).toBe(true);
  });

  it("an Admin sees every block of their layout", () => {
    const home = resolvedHomeLayout({
      role: "ADMIN",
      permissions: [],
      isExternal: false,
      roleLayout: { blocks: ["today", "pulse", "hr"], tabs: false },
      personal: null,
    });
    expect(home.blocks).toEqual(["today", "pulse", "hr"]);
  });

  it("uses the person's own arrangement, with a locked block put back", () => {
    const home = resolvedHomeLayout({
      role: "ADMIN",
      permissions: [],
      isExternal: false,
      roleLayout: { blocks: ["today", "needs-you", "clients"], tabs: false, locked: ["needs-you"] },
      personal: { blocks: ["clients", "today"], tabs: false, seen: ["today", "needs-you", "clients"] },
    });
    expect(home.own).toBe(true);
    expect(home.blocks[0]).toBe("today");
    expect(home.blocks).toContain("needs-you");
    expect(home.blocks).toContain("clients");
  });
});
