/**
 * What a client's report lists, given what the team has decided. PURE.
 *
 * A finding marked "not a real issue" is Pulse's mistake, so it is not in the report. An accepted
 * risk is real, so it stays, named under its own heading: leaving it out would tell the client the
 * problem was not found. A finding with a task on the board is still a problem until it passes.
 */
import type { FindingState } from "./pulse-findings";
import { buildIssues, openIssues, type IssueCheck, type PulseIssue } from "./pulse-issues";

/** Check keys only, already settled on the server (a decision that no longer holds is left out). */
export interface ReportDecisions {
  accepted: string[];
  notReal: string[];
}

const state = (checkKey: string, decision: FindingState["decision"]): FindingState => ({
  checkKey, decision, note: null, taskId: null, decidedByName: null, decidedAt: null,
});

export function reportIssues<C extends IssueCheck>(checks: C[], decided?: ReportDecisions): { open: PulseIssue<C>[]; accepted: PulseIssue<C>[] } {
  const issues = buildIssues(checks, [
    ...(decided?.accepted ?? []).map((k) => state(k, "ACCEPTED_RISK")),
    ...(decided?.notReal ?? []).map((k) => state(k, "FALSE_POSITIVE")),
  ]);
  return { open: openIssues(issues), accepted: issues.filter((i) => i.view === "dismissed" && i.lead.stage === "accepted") };
}
