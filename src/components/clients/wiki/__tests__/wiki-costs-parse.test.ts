/**
 * §430: the cost editor keeps typed numbers as text and parses them only on save.
 * Round-tripping each keystroke through Number() lost the "." of "49." (so 49.99 saved
 * as 4999), blanked "1,200" and "£20", and refilled a cleared band price with 0.
 */
import { describe, expect, it } from "vitest";
import { draftToInput, parseAmount } from "../wiki-costs-editor";

describe("parseAmount", () => {
  it("keeps a half-typed decimal readable", () => {
    expect(parseAmount("49.")).toEqual({ ok: true, value: 49 });
    expect(parseAmount("49.99")).toEqual({ ok: true, value: 49.99 });
    expect(parseAmount(".5")).toEqual({ ok: true, value: 0.5 });
  });
  it("tolerates thousands commas and a leading currency symbol", () => {
    expect(parseAmount("1,200")).toEqual({ ok: true, value: 1200 });
    expect(parseAmount("£20")).toEqual({ ok: true, value: 20 });
    expect(parseAmount(" £1,200.50 ")).toEqual({ ok: true, value: 1200.5 });
    expect(parseAmount("$ 9")).toEqual({ ok: true, value: 9 });
  });
  it("treats an empty field as null, not 0", () => {
    expect(parseAmount("")).toEqual({ ok: true, value: null });
    expect(parseAmount("   ")).toEqual({ ok: true, value: null });
  });
  it("reports anything else as invalid", () => {
    expect(parseAmount("abc").ok).toBe(false);
    expect(parseAmount("12abc").ok).toBe(false);
    expect(parseAmount("1e3").ok).toBe(false);
    expect(parseAmount("Infinity").ok).toBe(false);
  });
});

const base = {
  name: "Hosting",
  vendor: "",
  kind: "STEPPED" as const,
  amountMonthly: "£1,200",
  amountAnnual: "",
  unitLabel: "",
  includedUnits: "",
  unitPrice: "",
  unitsPerUser: "",
  notes: "",
  included: true,
  tiers: [{ upToUsers: "10", amountMonthly: "49.99", label: "Team" }],
};

describe("draftToInput", () => {
  it("produces the same payload shape, with numbers", () => {
    const r = draftToInput(base);
    expect(r).toEqual({
      ok: true,
      input: {
        ...base,
        amountMonthly: 1200,
        amountAnnual: null,
        includedUnits: null,
        unitPrice: null,
        unitsPerUser: null,
        tiers: [{ upToUsers: 10, amountMonthly: 49.99, label: "Team" }],
      },
    });
  });
  it("refuses an unreadable figure instead of saving a null", () => {
    const r = draftToInput({ ...base, amountAnnual: "twelve" });
    expect(r.ok).toBe(false);
  });
  it("refuses a band with its price cleared instead of saving 0", () => {
    const r = draftToInput({ ...base, tiers: [{ upToUsers: "", amountMonthly: "", label: "" }] });
    expect(r).toEqual({ ok: false, error: expect.stringContaining("Band 1") });
  });
});
