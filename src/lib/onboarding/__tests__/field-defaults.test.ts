import { describe, expect, it } from "vitest";
import type { OnboardingFormStructure } from "@/types/onboarding";
import { withFieldDefaults } from "../structure";

const form = {
  welcome: {},
  steps: [
    {
      id: "s1",
      title: "Company",
      fields: [
        { id: "country", type: "short_text", label: "Country", config: { default: "United Kingdom" } },
        { id: "billingDiffers", type: "checkbox", label: "Different billing address" },
        {
          id: "billingCountry", type: "short_text", label: "Billing country",
          config: { default: "United Kingdom" }, showIf: { fieldId: "billingDiffers", equals: true },
        },
        { id: "city", type: "short_text", label: "City" },
      ],
    },
  ],
} as unknown as OnboardingFormStructure;

describe("withFieldDefaults", () => {
  it("counts a default the client can see as their answer", () => {
    expect(withFieldDefaults(form, { country: null })).toEqual({ country: "United Kingdom" });
  });

  it("leaves what they gave, and what they cleared", () => {
    expect(withFieldDefaults(form, { country: "France" }).country).toBe("France");
    expect(withFieldDefaults(form, { country: "" }).country).toBe("");
  });

  it("answers a hidden question only once it shows", () => {
    expect(withFieldDefaults(form, { billingDiffers: false }).billingCountry).toBeUndefined();
    expect(withFieldDefaults(form, { billingDiffers: true }).billingCountry).toBe("United Kingdom");
  });
});
