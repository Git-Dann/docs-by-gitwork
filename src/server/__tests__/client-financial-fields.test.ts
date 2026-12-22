import { describe, expect, it } from "vitest";
import { blankClientFinancials, withoutClientFinancials } from "@/server/client-financial-fields";

describe("client financial fields", () => {
  it("blanks the retainer and lead value on a read", () => {
    const out = blankClientFinancials({ name: "Acme", retainerDays: 10, retainerDaysUsed: 4, leadValue: 5000 });
    expect(out).toEqual({ name: "Acme", retainerDays: null, retainerDaysUsed: null, leadValue: null });
  });

  it("does not add fields the record never had", () => {
    expect(blankClientFinancials({ name: "Acme" })).toEqual({ name: "Acme" });
  });

  it("drops them from a write, so a blanked form cannot clear them", () => {
    expect(withoutClientFinancials({ name: "Acme", retainerDays: null, leadValue: null })).toEqual({ name: "Acme" });
  });
});
