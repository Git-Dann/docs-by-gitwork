import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CARE_UI_VISIBLE } from "@/lib/care-links";
import { tourModulesFor } from "@/lib/welcome";

/**
 * Care's screens are hidden while the product is rethought (Dan, 10 Dec 2026, §277): "remove all
 * care front end right now… keep the connections it has etc just don't need it visible".
 * One switch, `CARE_UI_VISIBLE`, hides every way in; the backend is not touched.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("Care is hidden", () => {
  it("the switch is off", () => {
    expect(CARE_UI_VISIBLE).toBe(false);
  });

  it("/app/care sends you to HQ, report view included", () => {
    const layout = read("src/app/(app)/app/care/layout.tsx");
    expect(layout).toMatch(/if \(!CARE_UI_VISIBLE\) redirect\("\/app"\)/);
  });

  it("the member tour doesn't offer it", () => {
    const tour = tourModulesFor({ role: "ADMIN", permissions: [], workspaceModules: null });
    expect(tour.map((m) => m.id)).not.toContain("support");
    expect(tour.length).toBeGreaterThan(0);
  });

  it("every UI way in is behind the switch", () => {
    for (const file of [
      "src/components/app-shell.tsx",
      "src/components/app-overview.tsx",
      "src/components/clients/client-management.tsx",
      "src/components/clients/client-detail.tsx",
      "src/server/global-search.ts",
      "src/server/needs-you.ts",
    ]) {
      expect(read(file), file).toContain("CARE_UI_VISIBLE");
    }
  });

  it("Labs doesn't list it", () => {
    expect(read("src/components/settings/labs-panel.tsx")).not.toContain("/app/care");
  });

  it("the backend stays: API routes and server module are untouched", () => {
    expect(read("src/server/support.ts").length).toBeGreaterThan(0);
    expect(read("src/server/auth/module-gate.ts")).toContain("/app/care");
  });
});
