import { describe, expect, it } from "vitest";
import { hqPlaces } from "../hq-header";

describe("HQ's cards keep the old strip's permissions (§282)", () => {
  it("everyone inside gets Dashboard and My work", () => {
    expect(hqPlaces({ role: "DEVELOPER", permissions: ["clients"] })).toEqual(["dashboard", "my-work"]);
    expect(hqPlaces({ role: "STAFF", permissions: [] })).toEqual(["dashboard", "my-work"]);
  });

  it("a Super Admin gets Money, Analytics and Starters when the business has them", () => {
    expect(hqPlaces({ role: "SUPER_ADMIN", permissions: [], workspaceModules: null })).toEqual([
      "dashboard",
      "my-work",
      "money",
      "analytics",
      "starters",
    ]);
    expect(hqPlaces({ role: "SUPER_ADMIN", permissions: [], workspaceModules: ["clients"] })).toEqual(["dashboard", "my-work", "money"]);
  });

  it("Money also goes to whoever holds clients.viewFinancials, never Analytics or Starters", () => {
    expect(hqPlaces({ role: "STAFF", permissions: ["clients.viewFinancials"] })).toEqual(["dashboard", "my-work", "money"]);
    expect(hqPlaces({ role: "ADMIN", permissions: [] })).toEqual(["dashboard", "my-work"]);
  });
});
