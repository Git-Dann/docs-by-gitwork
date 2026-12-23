import { describe, expect, it } from "vitest";
import { hqPlaces } from "../hq-header";

describe("HQ's cards keep the old strip's permissions (§282), with Starters for everyone (§289)", () => {
  it("everyone inside gets Dashboard, My work, Social and Starters", () => {
    expect(hqPlaces({ role: "DEVELOPER", permissions: ["clients"] })).toEqual(["dashboard", "my-work", "social", "starters"]);
    expect(hqPlaces({ role: "STAFF", permissions: [] })).toEqual(["dashboard", "my-work", "social", "starters"]);
  });

  it("a guest gets no Social or Starters", () => {
    expect(hqPlaces({ role: "GUEST", permissions: [] })).toEqual(["dashboard", "my-work"]);
  });

  it("a Super Admin gets Money, Analytics and Starters when the business has them", () => {
    expect(hqPlaces({ role: "SUPER_ADMIN", permissions: [], workspaceModules: null })).toEqual([
      "dashboard",
      "my-work",
      "social",
      "money",
      "analytics",
      "starters",
    ]);
    expect(hqPlaces({ role: "SUPER_ADMIN", permissions: [], workspaceModules: ["clients"] })).toEqual(["dashboard", "my-work", "money"]);
  });

  it("Money also goes to whoever holds clients.viewFinancials, never Analytics", () => {
    expect(hqPlaces({ role: "STAFF", permissions: ["clients.viewFinancials"] })).toEqual(["dashboard", "my-work", "social", "money", "starters"]);
    expect(hqPlaces({ role: "ADMIN", permissions: [] })).toEqual(["dashboard", "my-work", "social", "starters"]);
  });

  it("Social goes with Labs, so a business without Labs doesn't get it (§444)", () => {
    expect(hqPlaces({ role: "STAFF", permissions: [], workspaceModules: ["clients", "labs"] })).toEqual(["dashboard", "my-work", "social"]);
    expect(hqPlaces({ role: "ADMIN", permissions: [], workspaceModules: ["clients"] })).toEqual(["dashboard", "my-work"]);
  });
});
