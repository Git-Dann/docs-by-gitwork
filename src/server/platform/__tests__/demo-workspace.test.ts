import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_CLIENTS, DEMO_COMMITMENTS, DEMO_LEADS, DEMO_MEETINGS } from "@/lib/demo-workspace-data";

/**
 * Demo Co (§366). Demo data goes into the demo business and nowhere else, can't reach a real
 * person, and only the demo can be reset. The real-database run is in the history entry; these
 * keep the rules from drifting.
 */
const root = join(__dirname, "../../../..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("Demo Co", () => {
  it("every demo seed route writes into Demo Co, never the base (Gitwork) workspace", () => {
    const dir = join(root, "src/app/api/dev");
    // seed-starters-demo is the exception: it re-seeds the built-in Starters catalogue, which is
    // real product content every business gets on boot, not invented demo data.
    const demoRoutes = readdirSync(dir).filter((d) => /^seed-.*demo$|^seed-block-gallery$/.test(d) && d !== "seed-starters-demo");
    expect(demoRoutes.sort()).toEqual([
      "seed-block-gallery",
      "seed-demo",
      "seed-devsignal-demo",
      "seed-provenance-demo",
      "seed-study-demo",
    ]);
    for (const d of demoRoutes) {
      const src = read(`src/app/api/dev/${d}/route.ts`);
      expect(src, d).toContain("ensureDemoWorkspace(");
      expect(src, d).not.toContain("ensureBaseRecords");
      expect(src, d).not.toMatch(/slug: "gitwork"/);
    }
  });

  it("the seed bodies take the workspace they're given", () => {
    for (const p of ["src/server/demo-seeds/pulse.ts", "src/server/demo-seeds/study.ts"]) {
      const src = read(p);
      expect(src, p).not.toContain("ensureBaseRecords");
      expect(src, p).not.toMatch(/slug: "gitwork"/);
    }
  });

  it("reset deletes only the workspace marked as the demo", () => {
    const src = read("src/server/platform/demo-workspace.ts");
    const deletes = src.match(/(?:prisma|tx)\.workspace\.delete\w*\([^)]*\)/g) ?? [];
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toContain("isDemo: true");
    expect(deletes[0]).toContain("slug: DEMO_WORKSPACE_SLUG");
  });

  it("nothing seeded can reach a real person or site", () => {
    const addresses = [
      ...DEMO_CLIENTS.map((c) => c.website),
      ...DEMO_LEADS.map((c) => c.website),
      ...DEMO_MEETINGS.flatMap((m) => m.attendees),
    ];
    for (const a of addresses) expect(a, a).toMatch(/\.example$/);
    expect(JSON.stringify({ DEMO_CLIENTS, DEMO_LEADS, DEMO_MEETINGS, DEMO_COMMITMENTS })).not.toMatch(/@(?![a-z0-9-]+\.example\b)/);
  });

  it("a seed button knows when the caller is in another business", async () => {
    const { demoSeedTarget } = await import("../demo-workspace");
    expect(demoSeedTarget("demo", { workspaceId: "gitwork" })).toEqual({ workspaceId: "demo", elsewhere: true });
    expect(demoSeedTarget("demo", { workspaceId: "demo" })).toEqual({ workspaceId: "demo", elsewhere: false });
    expect(demoSeedTarget("demo", null)).toEqual({ workspaceId: "demo", elsewhere: false });
  });
});
