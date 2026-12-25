import type { JurisdictionScorecardEntry } from "@/types/pulse";

/**
 * A market's result in words. It used to be a percentage, and "United Kingdom 100%" on a site
 * where five checks applied read as "this site complies with UK law", which nobody checked.
 */
export function marketResult(entry: Pick<JurisdictionScorecardEntry, "passing" | "requiredChecks">): string {
  return `${entry.passing} of ${entry.requiredChecks} ${entry.requiredChecks === 1 ? "check" : "checks"} passed`;
}

/** Said wherever markets are listed in full. */
export const MARKET_CAVEAT = "These are the points Pulse can check from outside, not every legal duty. They are a guide, not legal advice.";

export function marketTone(entry: Pick<JurisdictionScorecardEntry, "passing" | "requiredChecks">): "good" | "fair" | "poor" {
  const share = entry.requiredChecks === 0 ? 1 : entry.passing / entry.requiredChecks;
  return share === 1 ? "good" : share >= 0.5 ? "fair" : "poor";
}
