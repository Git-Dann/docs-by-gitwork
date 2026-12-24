import { describe, expect, it } from "vitest";
import { csvCell, issuesCsv, issuesSarif } from "@/lib/pulse-export";
import type { IssueCheck } from "@/lib/pulse-issues";

const c = (checkKey: string, status: string, detail: string): IssueCheck => ({ checkKey, label: checkKey, category: "Security", status, detail, evidence: null }) as IssueCheck;
const accepted = (checkKey: string) => ({ checkKey, decision: "ACCEPTED_RISK" as const, note: "secret reason", taskId: null, decidedByName: "Someone", decidedAt: null });
const scan = { url: "https://f.test/app/pulse/x", commit: "abc", repo: "o/r" };

describe("CSV", () => {
  it("quotes what needs quoting and stops a cell running as a formula", () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell(null)).toBe("");
  });
  it("has a row for each problem and none for what passed", () => {
    const csv = issuesCsv([c("one", "FAIL", "in src/a.ts:3"), c("two", "PASS", "fine"), c("three", "WARN", "x")], [accepted("three")]);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(csv).toContain("src/a.ts:3");
    expect(csv).toContain("Risk accepted");
    expect(csv).not.toContain("secret reason");
  });
});

describe("SARIF", () => {
  it("places findings in files, and marks an accepted risk as suppressed", () => {
    const s = issuesSarif([c("one", "FAIL", "in app/[id]/page.tsx:3"), c("two", "WARN", "in src/b.ts"), c("three", "WARN", "no file here")], [accepted("two")], scan) as {
      runs: { tool: { driver: { rules: { id: string }[] } }; results: { ruleId: string; suppressions?: unknown[]; locations: { physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number } } }[] }[] }[];
    };
    const run = s.runs[0]!;
    expect(run.results.map((r) => r.ruleId).sort()).toEqual(["one", "two"]);
    expect(run.tool.driver.rules).toHaveLength(2);
    const one = run.results.find((r) => r.ruleId === "one")!;
    expect(one.locations[0]!.physicalLocation).toMatchObject({ artifactLocation: { uri: "app/%5Bid%5D/page.tsx" }, region: { startLine: 3 } });
    expect(one.suppressions).toBeUndefined();
    expect(run.results.find((r) => r.ruleId === "two")!.suppressions).toHaveLength(1);
  });
  it("is nothing, not an empty file, when no finding points at code", () => {
    expect(issuesSarif([c("one", "FAIL", "no HSTS header")], [], scan)).toBeNull();
  });
});
