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

  it("omits rate fields when they aren't visible", () => {
    const patch = formToCandidatePatch(candidateToForm(candidate), { includeRates: false });
    expect(patch).not.toHaveProperty("hourlyRate");
    expect(patch).not.toHaveProperty("currency");
    expect(formToCandidatePatch(candidateToForm(candidate))).toMatchObject({ hourlyRate: 5000, currency: "GBP" });
  });
});
