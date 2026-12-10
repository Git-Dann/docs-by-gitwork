import { describe, expect, it } from "vitest";
import { PERMISSION_CATALOG } from "@/types/auth";
import {
  PERMISSION_PARENT,
  START_FROM_PRESETS,
  isSubRow,
  needsParent,
  parentLabel,
} from "@/components/settings/team/permission-groups";

const groupOf = (id: string) => PERMISSION_CATALOG.find((g) => g.permissions.some((p) => p.id === id));

describe("permission parents (presentation only)", () => {
  it("every child and parent is a real permission in the same product", () => {
    for (const [child, parent] of Object.entries(PERMISSION_PARENT)) {
      const g = groupOf(child);
      expect(g, child).toBeDefined();
      expect(g!.permissions.some((p) => p.id === parent), `${child} → ${parent}`).toBe(true);
    }
  });

  it("rows with their own way in are never greyed out with the module", () => {
    // Each of these gates its own route or surface (module-gate.ts, Money, digests).
    for (const id of ["provenance", "study", "devsignal", "seeAllClients", "clients.viewFinancials", "hr.manage"]) {
      expect(PERMISSION_PARENT[id], id).toBeUndefined();
    }
  });

  it("blocks ticking a child while its parent is off, but never blocks unticking", () => {
    expect(needsParent("pulse.manage", [], false)).toBe(true);
    expect(needsParent("pulse.manage", ["pulse"], false)).toBe(false);
    expect(needsParent("pulse.manage", [], true)).toBe(false);
    expect(needsParent("seeAllClients", new Set<string>(), false)).toBe(false);
    expect(parentLabel("pulse.manage")).toBe("Pulse");
  });

  it("indents rows under a module, and not in groups without one", () => {
    const pulse = PERMISSION_CATALOG.find((g) => g.product === "Pulse")!;
    expect(isSubRow(pulse.permissions.find((p) => p.id === "pulse")!, pulse)).toBe(false);
    expect(isSubRow(pulse.permissions.find((p) => p.id === "pulse.manage")!, pulse)).toBe(true);
    const platform = PERMISSION_CATALOG.find((g) => g.product === "Platform")!;
    expect(platform.permissions.some((p) => isSubRow(p, platform))).toBe(false);
  });
});

describe("Start from presets", () => {
  it("offers only presets that are more than a role's own defaults", () => {
    expect(START_FROM_PRESETS.map((p) => p.id).sort()).toEqual(["people-ops", "pulse-guest"]);
  });
});
