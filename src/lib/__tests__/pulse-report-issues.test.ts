import { describe, expect, it } from "vitest";
import { reportIssues } from "@/lib/pulse-report-issues";

const c = (checkKey: string) => ({ checkKey, label: checkKey, category: "Security", status: "FAIL", detail: "seen", evidence: null });

describe("reportIssues", () => {
  const checks = [c("alpha_check"), c("beta_check"), c("gamma_check")];
  it("lists everything when nobody has decided anything", () => {
    expect(reportIssues(checks).open).toHaveLength(3);
    expect(reportIssues(checks).accepted).toHaveLength(0);
  });
  it("drops a finding the team marked not real, and names an accepted risk apart from the work", () => {
    const r = reportIssues(checks, { accepted: ["alpha_check"], notReal: ["beta_check"] });
    expect(r.open.map((i) => i.checkKeys)).toEqual([["gamma_check"]]);
    expect(r.accepted.map((i) => i.checkKeys)).toEqual([["alpha_check"]]);
  });
});
