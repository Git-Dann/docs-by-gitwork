import { describe, expect, it } from "vitest";
import { codeFacts } from "@/lib/pulse-code-facts";
import type { CodeAgentInsights } from "@/types/pulse";

const empty = {
  vulnerabilities: [], branchProtected: false, requiresReviews: false, prReviewRate: null,
  commitVelocity: null, uniqueContributors: null, homepageUrl: null, exposedSecrets: [],
} as unknown as CodeAgentInsights;
const check = (checkKey: string, status: string) => ({ checkKey, status });

describe("codeFacts", () => {
  it("never calls something clean that GitHub would not answer", () => {
    const f = codeFacts([check("dependency_vulnerabilities", "INCONCLUSIVE")], empty);
    expect(f.vulnerabilities.text).toBe("Couldn't check");
    expect(f.branchProtection.text).toBe("Couldn't check");
    expect(f.secrets.text).toBe("Couldn't check");
  });
  it("says clean when a check looked and found nothing", () => {
    const f = codeFacts([check("dependency_osv_vulnerabilities", "PASS"), check("branch_protection", "FAIL"), check("repo_secret_keys", "PASS")], empty);
    expect(f.vulnerabilities).toEqual({ text: "None known", tone: "good" });
    expect(f.branchProtection).toEqual({ text: "Off", tone: "bad" });
    expect(f.secrets).toEqual({ text: "None found", tone: "good" });
  });
  it("counts what was found", () => {
    const f = codeFacts([], { ...empty, vulnerabilities: [{ severity: "CRITICAL", packageName: "x", description: "" }], branchProtected: true });
    expect(f.vulnerabilities).toEqual({ text: "1 critical, 0 high", tone: "bad" });
    expect(f.branchProtection.text).toBe("On");
  });
});
