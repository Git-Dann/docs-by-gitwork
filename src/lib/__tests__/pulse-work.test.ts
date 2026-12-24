import { describe, expect, it } from "vitest";
import { buildIssues, type IssueCheck } from "@/lib/pulse-issues";
import type { PulseProject } from "@/lib/pulse-projects";
import { filterWork, projectWork, sortWork, type WorkItem } from "@/lib/pulse-work";

const project = (name: string, over: Partial<PulseProject> = {}): PulseProject => ({
  key: name, slug: name.toLowerCase(), name, target: name, inputType: "URL", clientId: "c1", clientName: "Client", latestScanId: `s-${name}`, latestStatus: "COMPLETED",
  latestScore: 70, latestCompletedScanId: `s-${name}`, openFindings: null, urgentFindings: null, lastScannedAt: "2026-12-23", history: [], change: null, scanCount: 1, running: false, attention: [], rank: 0, ...over,
});
const check = (checkKey: string, status: string, effort: "S" | "M" | "L" = "M"): IssueCheck => ({
  checkKey, status, label: checkKey, category: "Security", detail: null, evidence: null, confidence: "HIGH", trustBucket: null,
  guidance: { problem: `Problem ${checkKey}`, why: "w", fix: "f", effort } as IssueCheck["guidance"],
});
const issues = (...checks: IssueCheck[]) => buildIssues(checks);

describe("what to work on", () => {
  it("lists serious open issues only, never one that passes or is only nice to have", () => {
    const all = issues(check("ssl_valid", "FAIL"), check("csp", "PASS"));
    const items = projectWork(project("Acme"), all);
    expect(items.map((i) => i.checkKey)).toEqual(all.filter((i) => i.tier !== "P3" && i.view === "open").map((i) => i.lead.check.checkKey));
    expect(items).not.toContainEqual(expect.objectContaining({ checkKey: "csp" }));
    const minor = all.map((i) => ({ ...i, tier: "P3" as const }));
    expect(projectWork(project("Acme"), minor)).toEqual([]);
  });
  it("leaves out a dismissed issue and a project that has never finished a scan", () => {
    const dismissed = buildIssues([check("ssl_valid", "FAIL")], [{ checkKey: "ssl_valid", decision: "FALSE_POSITIVE", note: null, taskId: null, decidedByName: null, decidedAt: null } as never]);
    expect(projectWork(project("Acme"), dismissed)).toEqual([]);
    expect(projectWork(project("Acme", { latestCompletedScanId: null }), issues(check("ssl_valid", "FAIL")))).toEqual([]);
  });
  const item = (over: Partial<WorkItem>): WorkItem => ({ scanId: "s", checkKey: "k", project: "A", projectSlug: "a", clientId: null, clientName: null, title: "T", tier: "P2", effort: "M", owner: "Your developer", task: null, mine: false, ...over });
  it("puts serious before next, and quick before slow", () => {
    expect(sortWork([item({ title: "slow", effort: "L" }), item({ title: "quick", effort: "S" }), item({ title: "worst", tier: "P1", effort: "L" })]).map((i) => i.title)).toEqual(["worst", "quick", "slow"]);
  });
  it("filters by who has it", () => {
    const task = { id: "t", status: "TODO", title: "x", assigneeName: "Sam", clientSlug: "c" };
    const list = [item({ title: "sam", task }), item({ title: "me", task, mine: true }), item({ title: "free" }), item({ title: "board only", task: { ...task, assigneeName: null } })];
    const who = (w: "all" | "mine" | "nobody") => filterWork(list, { who: w, project: "all", query: "" }).map((i) => i.title);
    expect([who("all").length, who("mine"), who("nobody")]).toEqual([4, ["me"], ["free", "board only"]]);
    expect(filterWork(list, { who: "all", project: "b", query: "" })).toEqual([]);
  });
});
