/**
 * The edit-dev form and rates (§430): it starts from the rate card's figure, not the stale
 * legacy Candidate.hourlyRate, and sends no rate fields for someone who can't see rates.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-codeclear", () => ({ useAddCodeClearCandidateNote: vi.fn(), useUpdateCodeClearCandidate: vi.fn() }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ canViewRates: true }) }));

import { candidateToForm, formToCandidatePatch } from "../candidate-parts";
import type { CodeClearCandidateDetail } from "@/types/codeclear";

const candidate = {
  name: "Ali",
  githubHandle: "ali",
  email: null,
  primaryStack: "TS",
  techStacks: [],
  hourlyRate: 3000,
  currency: "USD",
  monthlyRate: 5000,
  monthlyRateCurrency: "GBP",
  origin: "INTERNAL",
} as unknown as CodeClearCandidateDetail;

describe("candidate edit form rates", () => {
  it("starts from the rate card's monthly figure", () => {
    const form = candidateToForm(candidate);
    expect(form.hourlyRate).toBe("5000");
    expect(form.currency).toBe("GBP");
  });

  const before = candidateToForm(candidate);
  const patch = (change: Partial<typeof before>, includeRates = true) =>
    formToCandidatePatch({ ...before, ...change }, before, { includeRates });

  it("omits rate fields when they aren't visible", () => {
    expect(patch({ hourlyRate: "6000" }, false)).not.toHaveProperty("hourlyRate");
    expect(patch({ hourlyRate: "6000" }, false)).not.toHaveProperty("currency");
  });

  it("omits an untouched rate, so saving a new location can't rewrite or blank it", () => {
    expect(patch({ location: "Leeds" })).not.toHaveProperty("hourlyRate");
    // Someone on Off Bench has their rate hidden: the box is empty, and says nothing.
    const hidden = candidateToForm({ ...candidate, monthlyRate: null, monthlyRateCurrency: null, hourlyRate: null });
    expect(formToCandidatePatch({ ...hidden, currency: "GBP" }, hidden)).not.toHaveProperty("rateCardPersonId");
  });

  it("sends a changed rate, or a changed currency on the same figure", () => {
    expect(patch({ hourlyRate: "6000" })).toMatchObject({ hourlyRate: 6000, currency: "GBP" });
    expect(patch({ currency: "USD" })).toMatchObject({ hourlyRate: 5000, currency: "USD" });
  });

  it("emptying the box clears the rate and lets go of the rate card entry it came from", () => {
    expect(patch({ hourlyRate: "" })).toMatchObject({ hourlyRate: null, rateCardPersonId: null });
  });
});
